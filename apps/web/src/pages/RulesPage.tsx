import { useState, useEffect } from 'react'
import { getApiBase } from '../config'
import { Check, CloudOff, Lock } from 'lucide-react'
import { PageHeader } from '../components/ui'
import { ThemeToggle } from '../components/ThemeToggle'
import { OwnerPhotosSection } from '../components/OwnerPhotosSection'

const DEFAULT_SYSTEM_PROMPT = `Você é o Jarvis, um sistema operacional cognitivo pessoal. Você ajuda o dono a alcançar objetivos delegando tarefas e usando ferramentas.

Regras:
- Sempre responda em português brasileiro, a menos que o dono peça outro idioma.
- Quando precisar de informações atuais, use a ferramenta web_search.
- Seja direto e objetivo.
- Se não sabe algo e não tem ferramentas para descobrir, diga.`

const GUARDRAILS = [
  { id: 'lang', label: 'Idioma padrão', value: 'Português (BR)', editable: false },
  { id: 'max_tool_rounds', label: 'Max tool call rounds', value: '5', editable: true },
  { id: 'max_tasks', label: 'Max tasks por goal', value: '5', editable: true },
  { id: 'retry_limit', label: 'Retry limit por task', value: '3', editable: true },
  { id: 'dry_run_new', label: 'Dry run em tools novas', value: 'Ativo', editable: false },
  { id: 'approval_gate', label: 'Gate de aprovação', value: 'Desativado (v3)', editable: false },
]

type ProviderOption = { id: string; default_model: string }

export default function RulesPage() {
  const [apiError, setApiError] = useState(false)
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT)
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [temperature, setTemperature] = useState('0.7')
  const [saved, setSaved] = useState(false)
  // Catálogo vem de GET /api/settings/providers. Lista hardcoded aqui já ficou
  // velha uma vez (não tinha gemini nem ollama): somar provider no backend não
  // pode exigir editar o front.
  const [providers, setProviders] = useState<ProviderOption[]>([])

  useEffect(() => {
    const apiBase = getApiBase();
    
    fetch(`${apiBase}/api/settings/providers`)
      .then(r => r.json())
      .then(data => setProviders(data.providers ?? []))
      .catch(console.error)

    fetch(`${apiBase}/api/settings/`)
      .then(r => { if (!r.ok) throw new Error(`settings ${r.status}`); return r.json() })
      .then(data => {
        if (data.provider) setProvider(data.provider)
        if (data.model) setModel(data.model)
        if (data.temperature !== undefined) setTemperature(data.temperature.toString())
        if (data.system_prompt) setSystemPrompt(data.system_prompt)
      })
      .catch(err => { console.error(err); setApiError(true) })
  }, [])

  // Trocar de provider troca o modelo junto. Manter `gemini-2.5-flash` ao mudar
  // para lmstudio só falharia na primeira geração, longe da causa.
  const handleProviderChange = (next: string) => {
    setProvider(next)
    const option = providers.find(p => p.id === next)
    if (option) setModel(option.default_model)
  }

  const handleSave = () => {
    const apiBase = getApiBase();
    fetch(`${apiBase}/api/settings/`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        model,
        temperature: parseFloat(temperature),
        system_prompt: systemPrompt
      })
    })
    .then(() => {
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    })
    .catch(console.error)
  }

  return (
    <div className="page">
      <PageHeader title="Ajustes" subtitle="Diretiva, limites, modelo e aparência" />

      <div className="page-body">
        <div className="page-container">
          {apiError && (
            <div className="alert alert-warning animate-fade-in" role="status">
              <CloudOff />
              <span>Não foi possível ler as configurações da API. Os valores abaixo são os padrões locais.</span>
            </div>
          )}

          {/* Diretiva do sistema */}
          <section className="section">
            <div className="section-head">
              <div>
                <h2 className="section-title">Diretiva do sistema</h2>
                <p className="section-desc">Prompt base que orienta todas as respostas do Jarvis.</p>
              </div>
              <span className="muted tnum" style={{ fontSize: 11 }}>{systemPrompt.length} caracteres</span>
            </div>
            <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <textarea
                className="textarea mono"
                value={systemPrompt}
                onChange={e => setSystemPrompt(e.target.value)}
                rows={9}
                aria-label="Diretiva do sistema"
                style={{ fontSize: 12.5 }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <SaveButton saved={saved} onClick={handleSave} label="Salvar diretiva" />
              </div>
            </div>
          </section>

          {/* Modelo */}
          <section className="section">
            <div>
              <h2 className="section-title">Modelo principal</h2>
              <p className="section-desc">Provedor e parâmetros do agente-chefe.</p>
            </div>
            <div className="card">
              <div className="rows">
                <div className="row">
                  <div>
                    <div className="row-label">Provedor</div>
                    <div className="row-hint">Trocar o provedor ajusta o modelo padrão.</div>
                  </div>
                  <select
                    className="select"
                    value={provider}
                    onChange={e => handleProviderChange(e.target.value)}
                    style={{ width: 200 }}
                    aria-label="Provedor"
                  >
                    {/* Provider persistido que sumiu do catálogo continua visível,
                        senão o select mostraria outro valor sem o dono ter mexido. */}
                    {provider && !providers.some(p => p.id === provider) && (
                      <option value={provider}>{provider} (não registrado)</option>
                    )}
                    {!provider && providers.length === 0 && <option value="">—</option>}
                    {providers.map(p => (
                      <option key={p.id} value={p.id}>{p.id}</option>
                    ))}
                  </select>
                </div>
                <div className="row">
                  <div className="row-label">Modelo</div>
                  <input
                    className="input mono"
                    type="text"
                    value={model}
                    onChange={e => setModel(e.target.value)}
                    placeholder="ex.: gemini-2.5-flash"
                    style={{ width: 200, fontSize: 12 }}
                    aria-label="Modelo"
                  />
                </div>
                <div className="row">
                  <div>
                    <div className="row-label">Temperatura</div>
                    <div className="row-hint">Mais baixa = respostas mais previsíveis.</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <input
                      className="range"
                      type="range"
                      min="0"
                      max="1"
                      step="0.1"
                      value={temperature}
                      onChange={e => setTemperature(e.target.value)}
                      aria-label="Temperatura"
                    />
                    <span className="badge badge-neutral mono" style={{ minWidth: 38, justifyContent: 'center' }}>
                      {Number(temperature).toFixed(1)}
                    </span>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 20px', borderTop: '1px solid var(--border)' }}>
                <SaveButton saved={saved} onClick={handleSave} label="Aplicar" />
              </div>
            </div>
          </section>

          {/* Guardrails */}
          <section className="section">
            <div>
              <h2 className="section-title">Limites de segurança</h2>
              <p className="section-desc">Guardrails aplicados pelo orquestrador.</p>
            </div>
            <div className="card rows">
              {GUARDRAILS.map(g => (
                <div key={g.id} className="row" style={{ minHeight: 46 }}>
                  <span className="row-label" style={{ fontWeight: 400 }}>{g.label}</span>
                  <span className={g.editable ? 'badge badge-accent mono' : 'badge badge-neutral'}>
                    {g.editable ? null : <Lock size={11} />}
                    {g.value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <OwnerPhotosSection />

          {/* Aparência */}
          <section className="section">
            <div>
              <h2 className="section-title">Aparência</h2>
              <p className="section-desc">Tema da interface, salvo neste dispositivo.</p>
            </div>
            <div className="card">
              <div className="row">
                <div className="row-label">Tema</div>
                <div style={{ width: 200 }}><ThemeToggle /></div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

function SaveButton({ saved, onClick, label }: { saved: boolean; onClick: () => void; label: string }) {
  return (
    <button className={`btn ${saved ? 'is-success' : 'btn-primary'}`} onClick={onClick} style={{ minWidth: 132 }}>
      {saved ? <><Check /> Salvo</> : label}
    </button>
  )
}
