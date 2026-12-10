import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useDesktopIntegration } from '../hooks/useDesktopIntegration';
import { useVoiceCall } from '../hooks/useVoiceCall';
import { useWakeWord } from '../hooks/useWakeWord';
import { Ear, EarOff, ImagePlus, Mic, PhoneOff, ScanFace, Video, VideoOff } from 'lucide-react';
import { VisionOverlay } from './VisionOverlay';
import { JarvisOrb } from './JarvisOrb';

export const VoiceButton: React.FC = () => {
  const {
    voiceState, startCall, endCall, cameraStream, toggleCamera,
    registerOwner, visionItems, visionAnalyzing,
    ownerPhotos, ownerRejected, uploadOwnerPhotos,
  } = useVoiceCall();
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Prévia da webcam: o mesmo stream que alimenta a captura, espelhado para
  // o dono se ver como num espelho (a imagem enviada ao Jarvis NÃO é espelhada).
  useEffect(() => {
    if (previewRef.current) previewRef.current.srcObject = cameraStream;
  }, [cameraStream]);
  const [showModal, setShowModal] = useState(false);
  
  const toggleCall = useCallback(() => {
    if (voiceState === 'idle') {
      startCall();
    } else {
      endCall();
    }
  }, [voiceState, startCall, endCall]);
  
  useDesktopIntegration(toggleCall);

  const handleWakeWord = useCallback(() => {
    if (voiceState === 'idle') {
      startCall();
    }
  }, [voiceState, startCall]);

  const { isActive: wakeWordActive, toggleWakeWord } = useWakeWord(handleWakeWord);

  useEffect(() => {
    if (voiceState !== 'idle') {
      setShowModal(true);
    } else {
      setShowModal(false);
    }
  }, [voiceState]);

  return (
    <>
      {/* Controles de voz flutuando no canto inferior direito. */}
      <div className="voice-fab">
        <button
          onClick={toggleWakeWord}
          className={`voice-btn voice-btn-sm ${wakeWordActive ? 'is-on' : ''}`}
          aria-pressed={wakeWordActive}
          aria-label={wakeWordActive ? 'Desativar palavra de ativação' : 'Ativar palavra de ativação'}
          title={wakeWordActive ? "Ouvindo por 'Jarvis' — clique para desativar" : "Ativar palavra de ativação ('Jarvis')"}
        >
          {wakeWordActive ? <Ear /> : <EarOff />}
        </button>

        <button
          onClick={() => voiceState === 'idle' ? startCall() : endCall()}
          className={`voice-btn voice-btn-lg ${voiceState !== 'idle' ? 'is-live' : ''}`}
          aria-label={voiceState === 'idle' ? 'Iniciar chamada de voz' : 'Encerrar chamada de voz'}
          title={voiceState === 'idle' ? 'Falar com o Jarvis' : 'Encerrar chamada'}
        >
          {voiceState === 'idle' ? <Mic /> : <PhoneOff />}
        </button>
      </div>

      {showModal && (
        // ANCORADO NA COLUNA LATERAL, não em tela cheia: durante a chamada o
        // chat continua visível para acompanhar o que a conversa produz. O
        // posicionamento mora em `.voice-dock` (styles/theme.css) porque muda
        // com o breakpoint (coluna da sidebar no desktop, faixa no mobile).
        <div className="voice-dock">
          <div className="voice-panel floating">
            <div className="voice-state" aria-live="polite">
              {voiceState === 'connecting'
                ? <span className="spinner" style={{ color: 'var(--text-3)' }} />
                : <span className="dot dot-live" style={{ color: voiceState === 'speaking' ? 'var(--accent)' : 'var(--success)' }} />}
              {voiceState === 'connecting' && 'Conectando…'}
              {voiceState === 'listening' && 'Ouvindo…'}
              {voiceState === 'speaking' && 'Jarvis falando'}
            </div>

            {/* O MESMO HUD nos três estados, mudando só o ritmo: um objeto que
                acelera e desacelera lê como máquina ligada; dois que se
                substituem leem como glitch. */}
            <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <JarvisOrb falando={voiceState === 'speaking'} />
            </div>

            {cameraStream && (
              <div className="voice-camera">
                <video
                  ref={previewRef}
                  className="voice-camera-preview"
                  autoPlay
                  muted
                  playsInline
                  aria-label="Sua câmera, vista pelo Jarvis"
                />
                <VisionOverlay itens={visionItems} analisando={visionAnalyzing} />
              </div>
            )}
            {cameraStream && (
              <div className="voice-actions">
                <button
                  onClick={registerOwner}
                  className="btn btn-sm"
                  title="Guarda o quadro atual como foto de referência sua"
                >
                  <ScanFace /> Sou eu
                </button>
                <button
                  onClick={() => fileRef.current?.click()}
                  className="btn btn-sm"
                  title="Envie fotos suas (várias de uma vez) para o Jarvis te reconhecer"
                >
                  <ImagePlus /> Fotos
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={e => {
                    if (e.target.files?.length) void uploadOwnerPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>
            )}
            {cameraStream && (ownerPhotos > 0 || ownerRejected > 0) && (
              <div className="voice-owner-status">
                {ownerPhotos > 0 && ` foto(s) de referência`}
                {ownerRejected > 0 && ` ·  sem rosto, ignorada(s)`}
              </div>
            )}

            <div className="voice-actions">
              <button
                onClick={toggleCamera}
                disabled={voiceState === 'connecting'}
                className={`btn btn-sm ${cameraStream ? 'btn-primary' : ''}`}
                aria-pressed={!!cameraStream}
                title={cameraStream ? 'Desligar a câmera' : 'Ligar a câmera para o Jarvis ver'}
              >
                {cameraStream ? <VideoOff /> : <Video />} Câmera
              </button>
              <button onClick={endCall} className="btn btn-sm btn-danger">
                <PhoneOff /> Encerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
