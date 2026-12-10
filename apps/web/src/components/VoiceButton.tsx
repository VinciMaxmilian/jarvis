import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useDesktopIntegration } from '../hooks/useDesktopIntegration';
import { useVoiceCall } from '../hooks/useVoiceCall';
import { useWakeWord } from '../hooks/useWakeWord';
import { Ear, EarOff, ExternalLink, Mic, PhoneOff, Video, VideoOff, X } from 'lucide-react';
import { VisionOverlay } from './VisionOverlay';
import { JarvisOrb } from './JarvisOrb';

export const VoiceButton: React.FC = () => {
  const {
    voiceState, startCall, endCall, cameraStream, toggleCamera,
    visionItems, shownImages, closeImages, pendingLink, closeLink,
  } = useVoiceCall();
  const previewRef = useRef<HTMLVideoElement | null>(null);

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
      {/* Palco: modal grande para o que o Jarvis vê (câmera) e mostra
          (imagens da busca). Fora do painel lateral, que é estreito demais
          para ver alguma coisa. O orbe continua no painel. */}
      {voiceState !== 'idle' && (cameraStream || shownImages || pendingLink) && (
        <div className="voice-stage" role="dialog" aria-label="Câmera e imagens do Jarvis">
          <div className={`voice-stage-body${cameraStream && shownImages ? ' is-split' : ''}`}>
            {cameraStream && (
              <div className="voice-stage-pane">
                <div className="voice-stage-head">
                  <span>Câmera · o Jarvis está vendo</span>
                  <button className="btn btn-sm" onClick={toggleCamera} title="Desligar a câmera">
                    <VideoOff /> Desligar
                  </button>
                </div>
                <div className="voice-camera">
                  <video
                    ref={previewRef}
                    className="voice-camera-preview"
                    autoPlay
                    muted
                    playsInline
                    aria-label="Sua câmera, vista pelo Jarvis"
                  />
                  <VisionOverlay itens={visionItems} />
                </div>
              </div>
            )}
            {pendingLink && (
              <div className="voice-stage-pane">
                <div className="voice-stage-head">
                  <span>O Jarvis quer abrir um site — o navegador pediu um clique seu</span>
                  <button className="btn btn-sm" onClick={closeLink} title="Fechar">
                    <X /> Fechar
                  </button>
                </div>
                <a className="btn btn-primary" href={pendingLink} target="_blank"
                   rel="noreferrer noopener" onClick={closeLink}>
                  <ExternalLink /> Abrir {(() => { try { return new URL(pendingLink).hostname; } catch { return pendingLink; } })()}
                </a>
              </div>
            )}
            {shownImages && (
              <div className="voice-stage-pane">
                <div className="voice-stage-head">
                  <span>{shownImages.titulo || 'Imagens'}</span>
                  <button className="btn btn-sm" onClick={closeImages} title="Fechar imagens">
                    <X /> Fechar
                  </button>
                </div>
                <div className="voice-gallery">
                  {shownImages.urls.map(u => (
                    <a key={u} href={u} target="_blank" rel="noreferrer noopener">
                      <img src={u} alt="" loading="lazy" referrerPolicy="no-referrer"
                           onError={e => { (e.currentTarget.parentElement as HTMLElement).style.display = 'none'; }} />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
