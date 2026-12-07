import React, { useEffect, useState, useCallback } from 'react';
import { useDesktopIntegration } from '../hooks/useDesktopIntegration';
import { useVoiceCall } from '../hooks/useVoiceCall';
import { useWakeWord } from '../hooks/useWakeWord';
import { Ear, EarOff, Mic, PhoneOff } from 'lucide-react';

/**
 * HUD circular no estilo do painel do J.A.R.V.I.S.: anéis concêntricos,
 * marcações radiais e arcos segmentados girando em sentidos opostos.
 *
 * Em SVG e não em imagem: o desenho precisa REAGIR ao estado da chamada — os
 * arcos aceleram quando o agente fala e desaceleram quando ele ouve —, e um
 * PNG só saberia ficar parado. Também sai de graça em qualquer resolução e não
 * soma um byte ao precache do PWA.
 *
 * Uma peça de vidro só (`ritmo`) controla toda a animação: com `prefers-reduced-motion`
 * o navegador congela as rotações via CSS, e o componente continua legível
 * porque a informação está na FORMA, não no movimento.
 */
const JarvisHUD = ({ falando }: { falando: boolean }) => {
  const C = 120; // centro do viewBox 240x240

  // Marcações radiais do anel externo. 72 traços = um a cada 5 graus, dividido
  // em grupos de 6 para criar os blocos com respiro que o painel original tem.
  const ticks = Array.from({ length: 72 }, (_, i) => {
    const a = (i * 5 * Math.PI) / 180;
    const longo = i % 6 === 0;
    const r1 = longo ? 100 : 106;
    const r2 = 112;
    return (
      <line
        key={i}
        x1={C + Math.cos(a) * r1} y1={C + Math.sin(a) * r1}
        x2={C + Math.cos(a) * r2} y2={C + Math.sin(a) * r2}
        stroke="currentColor"
        strokeWidth={longo ? 2 : 1}
        opacity={longo ? 0.9 : 0.35}
      />
    );
  });

  // Arco por ângulo — os segmentos grossos que giram.
  const arco = (r: number, de: number, ate: number) => {
    const p = (g: number) => [
      C + r * Math.cos((g * Math.PI) / 180),
      C + r * Math.sin((g * Math.PI) / 180),
    ];
    const [x1, y1] = p(de);
    const [x2, y2] = p(ate);
    const grande = ate - de > 180 ? 1 : 0;
    return `M ${x1} ${y1} A ${r} ${r} 0 ${grande} 1 ${x2} ${y2}`;
  };

  const rapido = falando ? 1 : 2.4; // multiplicador de duração: falando = mais rápido

  return (
    // Largura fluida com teto: o painel agora vive numa coluna de 224px, e um
    // HUD de 200px fixos estouraria o padding. `aspectRatio` mantém o círculo
    // redondo em qualquer largura.
    <div style={{
      position: 'relative', width: '100%', maxWidth: 168, aspectRatio: '1',
      color: 'var(--accent)',
    }}>
      <style>{`
        @keyframes jhud-cw  { to { transform: rotate(360deg) } }
        @keyframes jhud-ccw { to { transform: rotate(-360deg) } }
        @keyframes jhud-pulso {
          0%,100% { opacity: .45; transform: scale(.94) }
          50%     { opacity: 1;   transform: scale(1.06) }
        }
        .jhud-gira { transform-origin: 120px 120px; }
        @media (prefers-reduced-motion: reduce) {
          .jhud-gira, .jhud-nucleo { animation: none !important }
        }
      `}</style>

      <svg viewBox="0 0 240 240" width="100%" height="100%"
           style={{ display: 'block', filter: 'drop-shadow(0 0 5px color-mix(in srgb, currentColor 35%, transparent))' }}>
        <defs>
          <radialGradient id="jhud-core">
            <stop offset="0%"   stopColor="currentColor" stopOpacity=".95" />
            <stop offset="55%"  stopColor="currentColor" stopOpacity=".55" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* anel externo com as marcações — gira devagar, sempre */}
        <g className="jhud-gira" style={{ animation: `jhud-cw ${60 * rapido}s linear infinite` }}>
          {ticks}
        </g>
        <circle cx={C} cy={C} r="114" fill="none" stroke="currentColor" strokeWidth="1" opacity=".3" />

        {/* arcos grossos, horário */}
        <g className="jhud-gira" style={{ animation: `jhud-cw ${8 * rapido}s linear infinite` }}>
          <path d={arco(92, -80, 20)} fill="none" stroke="currentColor" strokeWidth="5" opacity=".85" strokeLinecap="round" />
          <path d={arco(92, 110, 170)} fill="none" stroke="currentColor" strokeWidth="5" opacity=".55" strokeLinecap="round" />
          <path d={arco(92, 200, 230)} fill="none" stroke="currentColor" strokeWidth="2" opacity=".9" strokeLinecap="round" />
        </g>

        {/* anel tracejado, anti-horário */}
        <g className="jhud-gira" style={{ animation: `jhud-ccw ${14 * rapido}s linear infinite` }}>
          <circle cx={C} cy={C} r="78" fill="none" stroke="currentColor" strokeWidth="1.5"
                  strokeDasharray="3 7" opacity=".7" />
        </g>

        {/* anel interno segmentado, horário mais rápido */}
        <g className="jhud-gira" style={{ animation: `jhud-cw ${5 * rapido}s linear infinite` }}>
          <path d={arco(62, -40, 60)} fill="none" stroke="currentColor" strokeWidth="8" opacity=".35" />
          <path d={arco(62, 100, 210)} fill="none" stroke="currentColor" strokeWidth="8" opacity=".22" />
        </g>

        {/* raios internos, anti-horário */}
        <g className="jhud-gira" style={{ animation: `jhud-ccw ${20 * rapido}s linear infinite` }}>
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * 45 * Math.PI) / 180;
            return (
              <line key={i}
                x1={C + Math.cos(a) * 34} y1={C + Math.sin(a) * 34}
                x2={C + Math.cos(a) * 46} y2={C + Math.sin(a) * 46}
                stroke="currentColor" strokeWidth="1.5" opacity=".55" />
            );
          })}
        </g>

        <circle cx={C} cy={C} r="46" fill="none" stroke="currentColor" strokeWidth="1" opacity=".45" />

        {/* núcleo: é ele que marca "está falando" */}
        <circle className="jhud-nucleo" cx={C} cy={C} r="30" fill="url(#jhud-core)"
                style={{
                  transformOrigin: '120px 120px',
                  animation: `jhud-pulso ${falando ? 1.1 : 2.6}s ease-in-out infinite`,
                }} />
        <circle cx={C} cy={C} r="16" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".8" />
      </svg>
    </div>
  );
};

export const VoiceButton: React.FC = () => {
  const { voiceState, startCall, endCall } = useVoiceCall();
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
              <JarvisHUD falando={voiceState === 'speaking'} />
            </div>

            <button onClick={endCall} className="btn btn-sm btn-danger btn-block">
              <PhoneOff /> Encerrar
            </button>
          </div>
        </div>
      )}
    </>
  );
};
