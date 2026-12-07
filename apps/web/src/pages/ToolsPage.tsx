import { useState, useEffect } from 'react'
import { getApiBase } from '../config'
import { Wrench } from 'lucide-react'
import { PageHeader, Badge } from '../components/ui'

interface ToolInfo {
  name: string
  description: string
  idempotent: boolean
  requires_approval: boolean
}

export default function ToolsPage() {
  const [tools, setTools] = useState<ToolInfo[]>([])

  useEffect(() => {
    const apiBase = getApiBase();
    fetch(`${apiBase}/api/tools`)
      .then(r => r.ok ? r.json() : [])
      .then(setTools)
      .catch(() => setTools([]))
  }, [])

  // Hardcoded v0 tools as fallback
  const displayTools = tools.length > 0 ? tools : [
    {
      name: 'web_search',
      description: 'Busca informações na web usando Tavily. Retorna resultados relevantes com título, URL e conteúdo resumido.',
      idempotent: true,
      requires_approval: false,
    },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Ferramentas"
        subtitle="O que o agente pode executar"
        actions={<Badge tone="accent" dot>{displayTools.length} {displayTools.length === 1 ? 'ativa' : 'ativas'}</Badge>}
      />

      <div className="page-body">
        <div style={{
          maxWidth: 1080, margin: '0 auto',
          display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12,
        }}>
          {displayTools.map((tool, i) => (
            <article key={tool.name} className="card card-pad animate-fade-in"
              style={{ display: 'flex', flexDirection: 'column', gap: 10, animationDelay: `${Math.min(i, 12) * 25}ms` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="empty-icon" style={{ width: 30, height: 30, margin: 0, borderRadius: 8, boxShadow: 'none' }}>
                  <Wrench size={14} />
                </span>
                <span className="mono" style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {tool.name}
                </span>
              </div>
              <p style={{ color: 'var(--text-2)', fontSize: 12.5, lineHeight: 1.6 }}>{tool.description}</p>
              <div style={{ display: 'flex', gap: 6, marginTop: 'auto', flexWrap: 'wrap' }}>
                {tool.idempotent && <Badge tone="success">Idempotente</Badge>}
                {tool.requires_approval && <Badge tone="warning">Requer aprovação</Badge>}
                {!tool.idempotent && !tool.requires_approval && <Badge>Efeito colateral</Badge>}
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
