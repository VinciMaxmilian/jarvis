import type { CSSProperties, ReactNode } from 'react'

/* Componentes base de apresentação. Só markup + classes de `styles/theme.css`:
 * nenhum estado, nenhum fetch. */

export function PageHeader({ title, subtitle, actions }: {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <h1 className="page-title">{title}</h1>
        {subtitle && <span className="page-subtitle">{subtitle}</span>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

export function EmptyState({ icon, title, text, children }: {
  icon?: ReactNode
  title: string
  text?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <p className="empty-title">{title}</p>
      {text && <p className="empty-text">{text}</p>}
      {children}
    </div>
  )
}

export function Skeleton({ w = '100%', h = 12, r, style }: {
  w?: number | string
  h?: number | string
  r?: number | string
  style?: CSSProperties
}) {
  return <span className="skeleton" style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden />
}

/** Bloco de cards-esqueleto para listas carregando. */
export function SkeletonList({ rows = 3, height = 72 }: { rows?: number; height?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true" aria-label="Carregando">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="card card-pad" style={{ height, display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'center' }}>
          <Skeleton w={`${45 - i * 7}%`} h={11} />
          <Skeleton w={`${80 - i * 9}%`} h={9} />
        </div>
      ))}
    </div>
  )
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export function Badge({ tone = 'neutral', dot, live, children, title }: {
  tone?: Tone
  dot?: boolean
  live?: boolean
  children: ReactNode
  title?: string
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {dot && <span className={`dot ${live ? 'dot-live' : ''}`} />}
      {children}
    </span>
  )
}

/** Status de goal/task do backend → tom + rótulo em português. */
const STATUS: Record<string, [Tone, string]> = {
  draft: ['neutral', 'Rascunho'],
  active: ['accent', 'Ativa'],
  blocked: ['warning', 'Bloqueada'],
  done: ['success', 'Concluída'],
  failed: ['danger', 'Falhou'],
  cancelled: ['neutral', 'Cancelada'],
  pending: ['neutral', 'Pendente'],
  running: ['accent', 'Executando'],
  waiting_approval: ['warning', 'Aguardando aprovação'],
}

export function StatusBadge({ status }: { status: string }) {
  const [tone, label] = STATUS[status] ?? ['neutral', status]
  return <Badge tone={tone} dot live={status === 'running'}>{label}</Badge>
}
