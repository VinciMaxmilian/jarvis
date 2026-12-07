import { useId } from 'react'

/* --------------------------------------------------------------------------
 * Marca do Jarvis: uma constelação miniatura do mapa neural — nós coloridos
 * com a mesma paleta do Engine (PAL_DARK), arestas finas e brilho difuso.
 * O "azulejo" é sempre escuro (como o canvas do mapa) para o brilho funcionar
 * nos dois temas.
 *
 * `live` faz o nó central pulsar (ex.: Jarvis respondendo).
 * -------------------------------------------------------------------------- */

type No = { x: number; y: number; r: number; c: string }

const NOS: No[] = [
  { x: 12,   y: 12,   r: 2.3, c: '#00e5ff' }, // 0 núcleo
  { x: 12.5, y: 4,    r: 1.5, c: '#b06bff' }, // 1 topo
  { x: 4.5,  y: 15.5, r: 1.5, c: '#00ffc8' }, // 2 esquerda
  { x: 19.5, y: 17,   r: 1.5, c: '#ffb020' }, // 3 direita
  { x: 19,   y: 8.5,  r: 1.1, c: '#ff5c8a' }, // 4
  { x: 5.5,  y: 7.5,  r: 1.0, c: '#7dff6f' }, // 5
  { x: 9.5,  y: 19.8, r: 0.9, c: '#4d9dff' }, // 6
]

const ARESTAS: [number, number][] = [
  [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6],
  [1, 4], [1, 5], [2, 6], [3, 4], [2, 5], [3, 6],
]

export function NeuralGlyph({ live = false }: { live?: boolean }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 24 24" className={`neural-glyph${live ? ' is-live' : ''}`} aria-hidden>
      <defs>
        <filter id={`g${id}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.3" />
        </filter>
        <radialGradient id={`h${id}`}>
          <stop offset="0%" stopColor="#00e5ff" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#00e5ff" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="12" cy="12" r="10" fill={`url(#h${id})`} className="nm-halo" />

      <g stroke="#8fb4ff" strokeOpacity="0.38" strokeWidth="0.55" strokeLinecap="round">
        {ARESTAS.map(([a, b]) => (
          <line key={`${a}-${b}`} x1={NOS[a].x} y1={NOS[a].y} x2={NOS[b].x} y2={NOS[b].y} />
        ))}
      </g>

      <g filter={`url(#g${id})`} opacity="0.9">
        {NOS.map((n, i) => <circle key={i} cx={n.x} cy={n.y} r={n.r * 1.5} fill={n.c} />)}
      </g>

      {NOS.map((n, i) => (
        <circle key={i} cx={n.x} cy={n.y} r={n.r} fill={n.c} className={i === 0 ? 'nm-core' : undefined} />
      ))}
      <circle cx="12" cy="12" r="0.9" fill="#eafcff" className="nm-core" />
    </svg>
  )
}

/** Azulejo escuro com o glifo — usado na marca, avatar do chat e topo mobile. */
export function NeuralMark({ size = 28, live = false, className = '' }: { size?: number; live?: boolean; className?: string }) {
  return (
    <span className={`neural-mark ${className}`} style={{ width: size, height: size }}>
      <NeuralGlyph live={live} />
    </span>
  )
}
