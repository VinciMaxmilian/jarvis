import { useState, useEffect } from 'react'
import { getApiBase } from '../config'
import { Target, MessageSquare, BarChart3, ChevronRight, CloudOff } from 'lucide-react'
import { PageHeader, EmptyState, SkeletonList, StatusBadge } from '../components/ui'
import { toolColorClass } from '../components/toolColor'

interface GoalSummary {
  id: string
  title: string
  description: string
  status: string
  priority: number
  created_at: string
}

interface TaskSummary {
  id: string
  title: string
  status: string
  tool: string | null
  attempts: number
  created_at: string
  finished_at: string | null
}

interface ChatPreview {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
  preview_text: string
}

interface ModelStats {
  model: string
  input_tokens: number
  output_tokens: number
}

interface ToolUsage {
  tool: string
  count: number
}

interface StatsResponse {
  models: ModelStats[]
  tools: ToolUsage[]
}


export default function HistoryPage({ onSelectChat }: { onSelectChat?: (id: string) => void }) {
  const [activeTab, setActiveTab] = useState<'goals' | 'chats' | 'stats'>('goals')

  // Goals State
  const [goals, setGoals] = useState<GoalSummary[]>([])
  const [expandedGoal, setExpandedGoal] = useState<string | null>(null)
  const [tasks, setTasks] = useState<Record<string, TaskSummary[]>>({})

  // Chats State
  const [chats, setChats] = useState<ChatPreview[]>([])

  // Stats State
  const [stats, setStats] = useState<StatsResponse | null>(null)

  // Só apresentação: qual aba está buscando (skeleton) e qual falhou (estado offline).
  const [carregando, setCarregando] = useState<string | null>(null)
  const [falhou, setFalhou] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true;

    const apiBase = getApiBase();
    const inicio = (tab: string) => { setCarregando(tab); setFalhou(null) }
    const fim = () => setCarregando(null)
    const erro = (tab: string) => () => { setCarregando(null); setFalhou(tab) }

    if (activeTab === 'goals' && goals.length === 0) {
      inicio('goals')
      fetch(`${apiBase}/api/goals/`)
        .then(r => r.ok ? r.json() : [])
        .then(data => { if (mounted) setGoals(data); fim() })
        .catch(erro('goals'))
    } else if (activeTab === 'chats' && chats.length === 0) {
      inicio('chats')
      fetch(`${apiBase}/api/history/chats`)
        .then(r => r.ok ? r.json() : [])
        .then(data => { if (mounted) setChats(data); fim() })
        .catch(erro('chats'))
    } else if (activeTab === 'stats' && stats === null) {
      inicio('stats')
      fetch(`${apiBase}/api/history/stats`)
        .then(r => r.ok ? r.json() : null)
        .then(data => { if (mounted) setStats(data); fim() })
        .catch(erro('stats'))
    }

    return () => { mounted = false; };
  }, [activeTab, goals.length, chats.length, stats])

  const loadTasks = async (goalId: string) => {
    if (tasks[goalId]) {
      setExpandedGoal(expandedGoal === goalId ? null : goalId)
      return
    }
    try {
      const apiBase = getApiBase();
      const r = await fetch(`${apiBase}/api/goals/${goalId}/tasks`)
      if (r.ok) {
        const t = await r.json()
        setTasks(prev => ({ ...prev, [goalId]: t }))
      }
    } catch {}
    setExpandedGoal(expandedGoal === goalId ? null : goalId)
  }

  const TABS = [
    { id: 'goals', label: 'Missões', Icon: Target },
    { id: 'chats', label: 'Conversas', Icon: MessageSquare },
    { id: 'stats', label: 'Uso', Icon: BarChart3 },
  ] as const

  const carregandoAqui = carregando === activeTab
  const falhouAqui = falhou === activeTab
  const offline = (
    <EmptyState icon={<CloudOff />} title="Sem conexão com a API"
      text="Não foi possível carregar o histórico. Verifique se o backend está rodando e volte a esta aba." />
  )

  return (
    <div className="page">
      <PageHeader
        title="Histórico"
        subtitle="Missões, conversas e consumo"
        actions={
          <div className="seg" role="tablist" aria-label="Seções do histórico">
            {TABS.map(({ id, label, Icon }) => (
              <button key={id} role="tab" aria-selected={activeTab === id} className="seg-opt" onClick={() => setActiveTab(id)}>
                <Icon />{label}
              </button>
            ))}
          </div>
        }
      />

      <div className="page-body">
        <div className="page-container" style={{ gap: 10, minHeight: '100%' }}>
          {carregandoAqui && <SkeletonList rows={4} />}

          {/* MISSÕES */}
          {activeTab === 'goals' && !carregandoAqui && (
            <>
              {goals.length === 0 && (falhouAqui ? offline : (
                <EmptyState icon={<Target />} title="Nenhuma missão ainda"
                  text="Quando o Jarvis planejar um objetivo com tarefas, ele aparece aqui com o progresso de cada etapa." />
              ))}
              {goals.map((goal, i) => {
                const aberto = expandedGoal === goal.id
                return (
                  <div key={goal.id} className="animate-fade-in" style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}>
                    <button
                      onClick={() => loadTasks(goal.id)}
                      className={`card card-pad card-interactive ${aberto ? 'is-active' : ''}`}
                      aria-expanded={aberto}
                      style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%' }}>
                        <ChevronRight size={15} style={{
                          color: 'var(--text-3)', flexShrink: 0,
                          transform: aberto ? 'rotate(90deg)' : 'none', transition: 'transform var(--dur-1) var(--ease)',
                        }} />
                        <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', flex: 1, minWidth: 0 }}>
                          {goal.title}
                        </span>
                        <StatusBadge status={goal.status} />
                      </div>
                      {goal.description && (
                        <p style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.55, paddingLeft: 25 }}>
                          {goal.description}
                        </p>
                      )}
                      <span className="tnum" style={{ fontSize: 11, color: 'var(--text-3)', paddingLeft: 25 }}>
                        {new Date(goal.created_at).toLocaleString('pt-BR')}
                      </span>
                    </button>

                    {aberto && tasks[goal.id] && (
                      <div style={{
                        marginLeft: 26, paddingLeft: 16, marginTop: 8, paddingBottom: 4,
                        borderLeft: '1px solid var(--border-strong)',
                        display: 'flex', flexDirection: 'column', gap: 6,
                      }}>
                        {tasks[goal.id].length === 0 && (
                          <span style={{ fontSize: 12, color: 'var(--text-3)', padding: '6px 0' }}>Sem tarefas registradas.</span>
                        )}
                        {tasks[goal.id].map((task, j) => (
                          <div key={task.id} className="card animate-slide-in"
                            style={{ padding: '10px 14px', animationDelay: `${j * 30}ms` }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                              <span style={{ fontSize: 13, color: 'var(--text)' }}>{task.title}</span>
                              <StatusBadge status={task.status} />
                            </div>
                            {task.tool && (
                              <span className={`tool-chip ${toolColorClass(task.tool)}`} style={{ marginTop: 6 }}>
                                <span className="tool-dot" />{task.tool}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </>
          )}

          {/* CONVERSAS */}
          {activeTab === 'chats' && !carregandoAqui && (
            <>
              {chats.length === 0 && (falhouAqui ? offline : (
                <EmptyState icon={<MessageSquare />} title="Nenhuma conversa salva"
                  text="As conversas com o Jarvis ficam aqui. Clique em uma para retomá-la." />
              ))}
              {chats.map((chat, i) => (
                <button
                  key={chat.id}
                  className="card card-pad card-interactive animate-fade-in"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, animationDelay: `${Math.min(i, 10) * 25}ms` }}
                  onClick={() => onSelectChat?.(chat.id)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, width: '100%' }}>
                    <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {chat.title}
                    </span>
                    <span className="tnum" style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                      {new Date(chat.updated_at).toLocaleString('pt-BR')}
                    </span>
                  </div>
                  <p style={{
                    fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.5, width: '100%',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>
                    {chat.preview_text}
                  </p>
                  <span style={{ fontSize: 11, color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <MessageSquare size={11} /> {chat.message_count} {chat.message_count === 1 ? 'mensagem' : 'mensagens'}
                  </span>
                </button>
              ))}
            </>
          )}

          {/* USO */}
          {activeTab === 'stats' && !carregandoAqui && !stats && (falhouAqui ? offline : (
            <EmptyState icon={<BarChart3 />} title="Sem estatísticas" text="Ainda não há consumo registrado." />
          ))}
          {activeTab === 'stats' && !carregandoAqui && stats && (
            <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <section className="section">
                <div>
                  <h2 className="section-title">Tokens por modelo</h2>
                  <p className="section-desc">Entrada e saída acumuladas.</p>
                </div>
                {stats.models.length === 0 ? (
                  <div className="card card-pad muted" style={{ fontSize: 12.5 }}>Sem dados ainda.</div>
                ) : (
                  <div className="card rows">
                    {stats.models.map(m => {
                      const total = m.input_tokens + m.output_tokens || 1
                      return (
                        <div key={m.model} className="row" style={{ flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontSize: 12.5, color: 'var(--text)' }}>{m.model}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                            <div style={{ width: 120, height: 4, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', display: 'flex' }}
                              title="Proporção entrada/saída">
                              <span style={{ width: `${(m.input_tokens / total) * 100}%`, background: 'var(--accent)' }} />
                              <span style={{ flex: 1, background: 'var(--color-accent-300)' }} />
                            </div>
                            <Metric label="Entrada" value={m.input_tokens} />
                            <Metric label="Saída" value={m.output_tokens} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              <section className="section">
                <div>
                  <h2 className="section-title">Chamadas de ferramentas</h2>
                  <p className="section-desc">Total desde o início.</p>
                </div>
                {stats.tools.length === 0 ? (
                  <div className="card card-pad muted" style={{ fontSize: 12.5 }}>Nenhuma ferramenta usada ainda.</div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {stats.tools.map(t => (
                      <span key={t.tool} className="badge" style={{ height: 28, paddingLeft: 10, gap: 8 }}>
                        <span className="mono" style={{ color: 'var(--text)' }}>{t.tool}</span>
                        <span className="badge badge-accent tnum" style={{ height: 18 }}>{t.count}×</span>
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', minWidth: 64 }}>
      <span style={{ fontSize: 10.5, color: 'var(--text-3)' }}>{label}</span>
      <span className="mono" style={{ fontSize: 12.5, color: 'var(--text)' }}>{value.toLocaleString('pt-BR')}</span>
    </div>
  )
}
