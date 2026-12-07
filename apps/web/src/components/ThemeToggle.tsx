import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../contexts/ThemeContext'

/** Alternância claro/escuro. `compact` = botão-ícone (barra mobile). */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme, toggleTheme } = useTheme()

  if (compact) {
    return (
      <button
        className="btn btn-ghost btn-icon"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}
        title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
      >
        {theme === 'dark' ? <Sun /> : <Moon />}
      </button>
    )
  }

  return (
    <div className="seg" role="tablist" aria-label="Tema" style={{ width: '100%' }}>
      {([['light', 'Claro', Sun], ['dark', 'Escuro', Moon]] as const).map(([id, label, Icon]) => (
        <button
          key={id}
          role="tab"
          aria-selected={theme === id}
          className="seg-opt"
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => setTheme(id)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </div>
  )
}
