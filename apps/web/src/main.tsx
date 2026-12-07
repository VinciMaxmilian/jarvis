import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Corpo e títulos usam a fonte do sistema (sem rede: o PWA abre offline e a
// CSP do desk fecha em `font-src 'self'`). Só a mono é self-hosted, para a
// leitura numérica não "pular" de largura.
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-ext-400.css'
import '@fontsource/jetbrains-mono/latin-ext-500.css'
import './index.css'
import App from './App'
import { ThemeProvider } from './contexts/ThemeContext'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
)
