import { useEffect } from 'react'
import { NeuralMark } from './NeuralMark'
import { NAV_ITEMS } from './nav'
import type { PageId } from './Layout'
import { ThemeToggle } from './ThemeToggle'

interface SidebarProps {
  currentPage: PageId
  onNavigate: (page: PageId) => void
}

export default function Sidebar({ currentPage, onNavigate }: SidebarProps) {
  /* Alt+1..6 troca de página. Só atalho de teclado: nenhum estado novo. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < NAV_ITEMS.length) {
        e.preventDefault()
        onNavigate(NAV_ITEMS[i].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNavigate])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '14px 12px' }}>
      <div className="brand" style={{ marginBottom: 18 }}>
        <NeuralMark />
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
          <span className="brand-name">Jarvis</span>
          <span className="brand-sub">Assistente pessoal</span>
        </div>
      </div>

      <div className="eyebrow" style={{ padding: '0 10px 6px' }}>Espaço</div>
      <nav style={{ display: 'flex', flexDirection: 'column', gap: 2 }} aria-label="Navegação principal">
        {NAV_ITEMS.map(({ id, Icon, label }, i) => (
          <button
            key={id}
            onClick={() => onNavigate(id)}
            className={`nav-item ${currentPage === id ? 'active' : ''}`}
            aria-current={currentPage === id ? 'page' : undefined}
            title={`${label} (Alt+${i + 1})`}
          >
            <Icon />
            <span>{label}</span>
            <span className="kbd nav-kbd">Alt {i + 1}</span>
          </button>
        ))}
      </nav>

      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <ThemeToggle />
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 4px' }}>
          <span className="muted" style={{ fontSize: 11 }}>Cognitive OS</span>
          <span className="mono muted" style={{ fontSize: 10.5 }}>v1</span>
        </div>
      </div>
    </div>
  )
}
