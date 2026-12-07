import { useEffect, useState } from 'react'
import { getApiBase } from '../config'
import { ChevronRight, CloudOff } from 'lucide-react'
import { Badge, EmptyState, Skeleton } from './ui'

/* ------------------------------------------------------------------------- *
 * Painel dos cinco níveis de memória (`plan.md` §10), ao lado do grafo.
 *
 * Por que existe. A aba Memory desenhava só o grafo de vetores — ou seja,
 * `knowledge` e `long` misturados num mesmo desenho, e nada de `short`,
 * `working` ou `experience`. Quem abria a tela concluía que a memória do Jarvis
 * era um RAG. Os outros três níveis gravavam em disco e alimentavam o
 * planejamento sem nenhuma superfície de leitura.
 *
 * Um card genérico para os cinco de propósito: o backend já entrega os itens no
 * mesmo formato (`id`/`title`/`detail`/`at`/`badge`), então somar um nível é
 * somar uma entrada no payload, não um componente aqui.
 * ------------------------------------------------------------------------- */

type Item = {
  id: string
  title: string
  detail: string
  at: string | null
  badge?: string | null
  promoted?: boolean
}

type Level = {
  id: string
  name: string
  subtitle: string
  lifetime: string
  count: number
  items: Item[]
  backend?: string
  empty_hint?: string
  error?: string
}

/* Uma cor por nível, e sempre a mesma: o dono aprende a achar `experience` pela
 * cor antes de ler o rótulo. Só tokens do tema — hex solto aqui quebraria no
 * tema claro, onde a rampa inteira muda de luminosidade. `amber` no `working`
 * não é escolha estética: no DS ele já significa "em andamento". */
const COR: Record<string, string> = {
  short: 'hsl(var(--neon-cyan))',
  working: 'hsl(var(--neon-amber))',
  long: 'hsl(var(--neon-blue))',
  knowledge: 'hsl(var(--neon-green))',
  experience: 'hsl(var(--neon-purple))',
}

const cor = (id: string) => COR[id] ?? 'hsl(var(--neon-cyan))'

/** `2026-08-06T12:33:00Z` → `06/08 12:33`. Data completa não cabe no card. */
function quando(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function MemoryLevels({ intervaloMs = 4000 }: { intervaloMs?: number }) {
  const apiBase = getApiBase()
  const [levels, setLevels] = useState<Level[]>([])
  const [aberto, setAberto] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  /* Mesmo polling do grafo, e pela mesma razão: `working` e `experience` mudam
   * quando o orchestrator executa uma task — fora de qualquer requisição desta
   * aba —, então não há evento de UI para escutar. Pausa fora de foco: painel
   * que ninguém está vendo não vale um round-trip a cada 4s. */
  useEffect(() => {
    let vivo = true

    const carregar = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch(`${apiBase}/api/memory/levels`)
        if (!vivo) return
        if (!res.ok) { setErro(`API respondeu ${res.status}`); return }
        const data = await res.json()
        setLevels(data.levels ?? [])
        setErro(null)
      } catch {
        /* API reiniciando: o próximo tique tenta de novo. A lista anterior fica
         * na tela — apagá-la a cada falha de rede piscaria o painel inteiro. */
        if (vivo) setErro('sem contato com a API')
      }
    }

    carregar()
    const id = window.setInterval(carregar, intervaloMs)
    document.addEventListener('visibilitychange', carregar)
    return () => {
      vivo = false
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', carregar)
    }
  }, [apiBase, intervaloMs])

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto',
      borderLeft: '1px solid var(--border)', background: 'var(--bg)',
    }}>
      <div style={{
        position: 'sticky', top: 0, zIndex: 1,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '14px 16px', borderBottom: '1px solid var(--border)',
        background: 'color-mix(in srgb, var(--bg) 90%, transparent)', backdropFilter: 'blur(8px)',
      }}>
        <div>
          <div className="section-title">Níveis de memória</div>
          <div className="section-desc">Do mais efêmero ao mais durável</div>
        </div>
        {erro
          ? <Badge tone="danger" dot title={erro}>Offline</Badge>
          : <Badge tone="success" dot live>Ao vivo</Badge>}
      </div>

      <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {levels.map(level => {
          const expandido = aberto === level.id
          const vazio = level.items.length === 0
          return (
            <div key={level.id} className="card" style={{ overflow: 'hidden' }}>
              <button
                onClick={() => setAberto(expandido ? null : level.id)}
                aria-expanded={expandido}
                className="level-toggle"
                style={{
                  border: 0, background: 'transparent', padding: '11px 12px',
                  display: 'flex', flexDirection: 'column', gap: 3, color: 'inherit',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                  <span className="dot" style={{ color: cor(level.id), width: 8, height: 8 }} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{level.name}</span>
                  <span className="badge badge-neutral tnum" style={{ height: 18, padding: '0 6px' }}>{level.count}</span>
                  <ChevronRight size={14} style={{
                    marginLeft: 'auto', color: 'var(--text-3)',
                    transform: expandido ? 'rotate(90deg)' : 'none',
                    transition: 'transform var(--dur-1) var(--ease)',
                  }} />
                </span>
                <span style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.45, paddingLeft: 16 }}>
                  {level.subtitle}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-3)', paddingLeft: 16 }}>
                  Vida útil: {level.lifetime}
                  {level.backend ? ` · ${level.backend}` : ''}
                </span>
              </button>

              {expandido && (
                <div className="animate-fade-in" style={{
                  padding: '4px 12px 12px 28px', display: 'flex', flexDirection: 'column', gap: 10,
                }}>
                  {level.error && (
                    <div className="alert alert-danger" style={{ padding: '8px 10px', fontSize: 12 }}>
                      Erro ao ler o nível: {level.error}
                    </div>
                  )}
                  {vazio && !level.error && (
                    <span style={{ color: 'var(--text-3)', fontSize: 12, lineHeight: 1.5 }}>
                      {level.empty_hint ?? 'Nada por aqui ainda.'}
                    </span>
                  )}
                  {level.items.map(item => (
                    <div key={item.id} style={{
                      borderLeft: `2px solid color-mix(in srgb, ${cor(level.id)} 45%, transparent)`,
                      paddingLeft: 10, display: 'flex', flexDirection: 'column', gap: 2,
                    }}>
                      <span style={{ display: 'flex', gap: 6, alignItems: 'baseline', minWidth: 0 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text)' }}>{item.title}</span>
                        {item.badge && <span style={{ color: 'var(--text-3)', fontSize: 11 }}>{item.badge}</span>}
                        {item.promoted && (
                          <span className="badge badge-accent" style={{ height: 17, fontSize: 10 }}
                            title="Já passou do limiar: é padrão, e entra no contexto de planejamento.">
                            padrão
                          </span>
                        )}
                        <span className="mono" style={{ marginLeft: 'auto', color: 'var(--text-3)', fontSize: 10.5, whiteSpace: 'nowrap' }}>
                          {quando(item.at)}
                        </span>
                      </span>
                      <span style={{ color: 'var(--text-2)', fontSize: 12, lineHeight: 1.5 }}>{item.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}

        {levels.length === 0 && !erro && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} aria-busy="true" aria-label="Carregando níveis">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="card" style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Skeleton w="40%" h={11} />
                <Skeleton w="85%" h={9} />
              </div>
            ))}
          </div>
        )}

        {levels.length === 0 && erro && (
          <EmptyState icon={<CloudOff />} title="Sem contato com a API"
            text="Os níveis aparecem aqui assim que o backend responder. Nova tentativa a cada 4s." />
        )}
      </div>
    </div>
  )
}
