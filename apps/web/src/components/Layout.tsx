import { type ReactNode } from 'react'
import { NeuralMark } from './NeuralMark'
import Sidebar from './Sidebar'
import { NAV_ITEMS } from './nav'
import { ThemeToggle } from './ThemeToggle'

export type PageId = 'chat' | 'brain' | 'memory' | 'tools' | 'history' | 'rules'

interface LayoutProps {
  currentPage: PageId
  onNavigate: (page: PageId) => void
  children: ReactNode
}

export default function Layout({ currentPage, onNavigate, children }: LayoutProps) {
  return (
    <div className="app-shell">
      <aside className="app-sidebar desktop-sidebar">
        <Sidebar currentPage={currentPage} onNavigate={onNavigate} />
      </aside>

      <main className="app-main">
        <header className="mobile-topbar">
          <div className="brand" style={{ padding: 0 }}>
            <NeuralMark />
            <span className="brand-name">Jarvis</span>
          </div>
          <ThemeToggle compact />
        </header>

        <div className="app-content">{children}</div>

        <nav className="mobile-tabbar" aria-label="Navegação">
          {NAV_ITEMS.map(({ id, Icon, short }) => (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              className={`tabbar-item ${currentPage === id ? 'active' : ''}`}
              aria-current={currentPage === id ? 'page' : undefined}
            >
              <Icon />
              <span>{short}</span>
            </button>
          ))}
        </nav>
      </main>
    </div>
  )
}
