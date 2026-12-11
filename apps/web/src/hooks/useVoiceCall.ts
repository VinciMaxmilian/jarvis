import { useState, useRef, useCallback } from 'react';
import { getApiBase } from '../config';

type VoiceState = 'idle' | 'connecting' | 'listening' | 'speaking';

/** Intervalo entre quadros da webcam enviados ao servidor. */
const FRAME_MS = 2000;
/** Largura máxima do quadro enviado. */
const FRAME_WIDTH = 640;
/** Quadros de rastreamento (caixas): pequenos e frequentes. */
const TRACK_MS = 200;
const TRACK_WIDTH = 320;

export type VisionItem = {
  rotulo: string;
  /** [ymin, xmin, ymax, xmax] de 0 a 1, no quadro NÃO espelhado. */
  box: [number, number, number, number];
  pessoa: boolean;
  e_dono: boolean;
};

export function useVoiceCall() {
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioQueueRef = useRef<string[]>([]);
  const isPlayingRef = useRef(false);

  // Câmera: stream da webcam, elemento <video> fora da tela que alimenta o
  // canvas de captura, e o intervalo que manda um quadro a cada FRAME_MS.
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  // Visão: caixas do último quadro analisado (coords 0..1) e se está analisando.
  const [visionItems, setVisionItems] = useState<VisionItem[]>([]);
  // Imagens que o Jarvis achou (web_search) para mostrar na tela.
  const [shownImages, setShownImages] = useState<{ urls: string[]; titulo: string } | null>(null);
  // Site que o Jarvis pediu para abrir e o navegador barrou (pop-up sem clique).
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  // O WebSocket é montado antes de startCamera existir: ref evita closure velha.
  const cameraCtlRef = useRef<{ start: () => void; stop: () => void }>({ start: () => {}, stop: () => {} });
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const frameTimerRef = useRef<number | null>(null);
  const trackTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    if (trackTimerRef.current !== null) {
      window.clearInterval(trackTimerRef.current);
      trackTimerRef.current = null;
    }
    setCameraStream(prev => {
      prev?.getTracks().forEach(t => t.stop());
      return null;
    });
    cameraVideoRef.current = null;
    setVisionItems([]);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Avisa o servidor para esquecer o último quadro na hora.
      ws.send(JSON.stringify({ type: 'video_off' }));
    }
  }, []);

  const startCamera = useCallback(async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (cameraVideoRef.current) return; // já ligada (o Jarvis pode pedir de novo)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      cameraVideoRef.current = video;
      setCameraStream(stream);

      const canvas = document.createElement('canvas');
      const enviarQuadro = () => {
        const v = cameraVideoRef.current;
        const sock = wsRef.current;
        if (!v || !sock || sock.readyState !== WebSocket.OPEN || !v.videoWidth) return;
        // 640 px de largura bastam para o modelo reconhecer objetos e ler texto
        // grande, e mantêm o quadro em ~60 KB.
        const escala = Math.min(1, FRAME_WIDTH / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * escala);
        canvas.height = Math.round(v.videoHeight * escala);
        canvas.getContext('2d')?.drawImage(v, 0, 0, canvas.width, canvas.height);
        sock.send(JSON.stringify({ type: 'video_frame', data: canvas.toDataURL('image/jpeg', 0.7) }));
      };
      enviarQuadro();
      frameTimerRef.current = window.setInterval(enviarQuadro, FRAME_MS);

      // Quadros pequenos e frequentes só para as caixas acompanharem o
      // movimento: o servidor acha os rostos e segue os objetos neles.
      const canvasRapido = document.createElement('canvas');
      const enviarRapido = () => {
        const v = cameraVideoRef.current;
        const sock = wsRef.current;
        if (!v || !sock || sock.readyState !== WebSocket.OPEN || !v.videoWidth) return;
        // Fila do socket cheia (rede lenta): pula o quadro em vez de acumular.
        if (sock.bufferedAmount > 64 * 1024) return;
        const escala = Math.min(1, TRACK_WIDTH / v.videoWidth);
        canvasRapido.width = Math.round(v.videoWidth * escala);
        canvasRapido.height = Math.round(v.videoHeight * escala);
        canvasRapido.getContext('2d')?.drawImage(v, 0, 0, canvasRapido.width, canvasRapido.height);
        sock.send(JSON.stringify({ type: 'track_frame', data: canvasRapido.toDataURL('image/jpeg', 0.6) }));
      };
      trackTimerRef.current = window.setInterval(enviarRapido, TRACK_MS);

      // Se o dono revogar a permissão ou desconectar a câmera, desligar limpo.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopCamera());
    } catch (e: any) {
      console.error('Falha ao ligar a câmera', e);
      alert(`Não foi possível ligar a câmera: ${e?.message || e}`);
    }
  }, [stopCamera]);

  cameraCtlRef.current = { start: () => { void startCamera(); }, stop: stopCamera };

  const toggleCamera = useCallback(() => {
    if (cameraStream) stopCamera();
    else void startCamera();
  }, [cameraStream, startCamera, stopCamera]);

  const playNextAudio = async () => {
    if (isPlayingRef.current || audioQueueRef.current.length === 0) return;
    
    isPlayingRef.current = true;
    setVoiceState('speaking');
    
    const base64Audio = audioQueueRef.current.shift();
    if (base64Audio) {
      try {
        const audioData = atob(base64Audio);
        const arrayBuffer = new ArrayBuffer(audioData.length);
        const view = new Uint8Array(arrayBuffer);
        for (let i = 0; i < audioData.length; i++) {
          view[i] = audioData.charCodeAt(i);
        }
        
        if (!audioContextRef.current) {
          audioContextRef.current = new AudioContext({ sampleRate: 24000 });
        }
        
        // Convert raw 16-bit PCM to Float32
        const int16Array = new Int16Array(arrayBuffer);
        const audioBuffer = audioContextRef.current.createBuffer(1, int16Array.length, 24000);
        const channelData = audioBuffer.getChannelData(0);
        for (let i = 0; i < int16Array.length; i++) {
          channelData[i] = int16Array[i] / 32768.0;
        }
        
        const source = audioContextRef.current.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContextRef.current.destination);
        
        source.onended = () => {
          isPlayingRef.current = false;
          if (audioQueueRef.current.length > 0) {
            playNextAudio();
          } else {
            setVoiceState('listening');
          }
        };
        
        source.start();
      } catch (e) {
        console.error("Error playing audio chunk", e);
        isPlayingRef.current = false;
        setVoiceState('listening');
      }
    }
  };

  const startCall = useCallback(async () => {
    if (voiceState !== 'idle') return;
    
    setVoiceState('connecting');
    
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Seu navegador não suporta acesso ao microfone, ou você não está em um ambiente seguro (HTTPS/localhost).");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      
      const apiBase = getApiBase();
      let wsUrl = '';
      if (apiBase) {
        const wsBase = apiBase.replace(/^http/, 'ws');
        wsUrl = `${wsBase}/api/voice/call`;
      } else {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsUrl = `${protocol}//${window.location.host}/api/voice/call`;
      }
      
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      
      ws.onopen = () => {
        setVoiceState('listening');
        
        try {
          const audioCtx = new AudioContext({ sampleRate: 16000 });
          const source = audioCtx.createMediaStreamSource(stream);
          const processor = audioCtx.createScriptProcessor(4096, 1, 1);
          
          source.connect(processor);
          processor.connect(audioCtx.destination);
          
          if (audioCtx.state === 'suspended') {
            audioCtx.resume();
          }
          
          processor.onaudioprocess = (e) => {
            if (ws.readyState !== WebSocket.OPEN) return;
            const inputData = e.inputBuffer.getChannelData(0);
            const pcm16 = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
              pcm16[i] = Math.max(-32768, Math.min(32767, inputData[i] * 32768));
            }
            const buffer = new Uint8Array(pcm16.buffer);
            let binary = '';
            for (let i = 0; i < buffer.length; i++) {
              binary += String.fromCharCode(buffer[i]);
            }
            const base64data = btoa(binary);
            
            ws.send(JSON.stringify({
              type: 'realtime_input',
              media_chunks: [{
                mime_type: 'audio/pcm;rate=16000',
                data: base64data
              }]
            }));
          };
          
          // Save a reference so we can stop it later
          (ws as any)._audioCtx = audioCtx;
          (ws as any)._stream = stream;
        } catch (err) {
          console.error("Audio capture error:", err);
        }
      };
      
      ws.onmessage = (event) => {
        const payload = JSON.parse(event.data);
        if (payload.type === 'audio' && payload.data) {
          audioQueueRef.current.push(payload.data);
          playNextAudio();
        } else if (payload.type === 'vision') {
          setVisionItems(Array.isArray(payload.itens) ? payload.itens : []);
        } else if (payload.type === 'images' && Array.isArray(payload.urls)) {
          // Lista vazia = o Jarvis fechou as imagens (ferramenta fechar_imagens).
          if (payload.urls.length === 0) {
            setShownImages(null);
            setPendingLink(null);
          } else {
            setShownImages({ urls: payload.urls, titulo: String(payload.titulo || '') });
          }
        } else if (payload.type === 'open_url' && typeof payload.url === 'string'
                   && /^https?:\/\//.test(payload.url)) {
          // Aba nova sem clique do usuário costuma ser barrada como pop-up:
          // nesse caso o link aparece no palco para um clique.
          const aba = window.open(payload.url, '_blank', 'noopener,noreferrer');
          if (!aba) setPendingLink(payload.url);
        } else if (payload.type === 'camera') {
          // O próprio Jarvis pediu (ferramenta abrir_camera / fechar_camera).
          if (payload.on) cameraCtlRef.current.start();
          else cameraCtlRef.current.stop();
        } else if (payload.type === 'call_ended_by_agent') {
          endCall();
        }
      };
      
      ws.onerror = (err) => {
        console.error("WebSocket error:", err);
        alert("Erro na conexão com o servidor de voz.");
        endCall();
      };
      
      ws.onclose = () => {
        endCall();
      };
      
    } catch (e: any) {
      console.error("Failed to start voice call", e);
      alert(`Falha ao iniciar chamada: ${e.message || e}`);
      setVoiceState('idle');
    }
  }, [voiceState]);

  const endCall = useCallback(() => {
    stopCamera();
    if (wsRef.current) {
      const ws = wsRef.current as any;
      if (ws._stream) {
        ws._stream.getTracks().forEach((t: any) => t.stop());
      }
      if (ws._audioCtx) {
        try { ws._audioCtx.close(); } catch(e) {}
      }
      try { ws.close(); } catch(e) {}
      wsRef.current = null;
    }
    
    if (audioContextRef.current) {
      try { audioContextRef.current.close(); } catch(e) {}
      audioContextRef.current = null;
    }
    
    audioQueueRef.current = [];
    isPlayingRef.current = false;
    setVoiceState('idle');
  }, [stopCamera]);

  return {
    voiceState,
    startCall,
    endCall,
    cameraStream,
    toggleCamera,
    visionItems,
    shownImages,
    closeImages: () => setShownImages(null),
    pendingLink,
    closeLink: () => setPendingLink(null),
  };
}
