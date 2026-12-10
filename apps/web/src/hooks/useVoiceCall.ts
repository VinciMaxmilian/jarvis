import { useState, useRef, useCallback } from 'react';
import { getApiBase } from '../config';

type VoiceState = 'idle' | 'connecting' | 'listening' | 'speaking';

/** Intervalo entre quadros da webcam enviados ao servidor. */
const FRAME_MS = 2000;
/** Largura máxima do quadro enviado. */
const FRAME_WIDTH = 640;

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
  const [visionAnalyzing, setVisionAnalyzing] = useState(false);
  const [ownerRegistered, setOwnerRegistered] = useState(false);
  const [ownerPhotos, setOwnerPhotos] = useState(0);
  const [ownerRejected, setOwnerRejected] = useState(0);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const frameTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    setCameraStream(prev => {
      prev?.getTracks().forEach(t => t.stop());
      return null;
    });
    cameraVideoRef.current = null;
    setVisionItems([]);
    setVisionAnalyzing(false);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Avisa o servidor para esquecer o último quadro na hora.
      ws.send(JSON.stringify({ type: 'video_off' }));
    }
  }, []);

  const startCamera = useCallback(async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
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

      // Se o dono revogar a permissão ou desconectar a câmera, desligar limpo.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopCamera());
    } catch (e: any) {
      console.error('Falha ao ligar a câmera', e);
      alert(`Não foi possível ligar a câmera: ${e?.message || e}`);
    }
  }, [stopCamera]);

  /** "Sou eu": manda o quadro atual, em resolução maior, como foto de referência. */
  const registerOwner = useCallback(() => {
    const v = cameraVideoRef.current;
    const ws = wsRef.current;
    if (!v || !ws || ws.readyState !== WebSocket.OPEN || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    ws.send(JSON.stringify({ type: 'owner_photo', data: c.toDataURL('image/jpeg', 0.9) }));
  }, []);

  /**
   * Envia fotos do dono (arquivos) como referência. Reduz cada uma para no
   * máximo 1280 px: foto de celular tem 4000 px e passaria do teto do servidor.
   */
  const uploadOwnerPhotos = useCallback(async (files: FileList | File[]) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setOwnerRejected(0);
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const bmp = await createImageBitmap(file);
        const escala = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * escala);
        c.height = Math.round(bmp.height * escala);
        c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
        bmp.close();
        ws.send(JSON.stringify({ type: 'owner_photo', data: c.toDataURL('image/jpeg', 0.9) }));
      } catch (e) {
        console.error('Foto inválida', file.name, e);
        setOwnerRejected(n => n + 1);
      }
    }
  }, []);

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
          if (payload.fase === 'analisando') setVisionAnalyzing(true);
          else {
            setVisionAnalyzing(false);
            setVisionItems(Array.isArray(payload.itens) ? payload.itens : []);
            setOwnerRegistered(!!payload.dono_cadastrado);
          }
        } else if (payload.type === 'owner_photo_result') {
          if (typeof payload.total === 'number') setOwnerPhotos(payload.total);
          setOwnerRegistered(prev => prev || !!payload.ok);
          if (!payload.ok) setOwnerRejected(n => n + 1);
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
    registerOwner,
    visionItems,
    visionAnalyzing,
    ownerRegistered,
    ownerPhotos,
    ownerRejected,
    uploadOwnerPhotos,
  };
}
