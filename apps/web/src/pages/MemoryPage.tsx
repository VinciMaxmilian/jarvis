import { useEffect, useRef, useState } from 'react'
import { NeuralMap } from '../components/NeuralMap/NeuralMap'
import { MemoryLevels } from '../components/MemoryLevels'
import { getApiBase } from '../config'
import { RefreshCw, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { PageHeader } from '../components/ui'

/* De quanto em quanto tempo perguntar se a memória mudou. 4s é rápido o
 * bastante para o grafo acompanhar uma conversa (um `knowledge_save` aparece
 * antes de o dono terminar de ler a resposta) e devagar o bastante para não
 * pesar: a resposta são dois campos, e o handler não monta o grafo. */
const INTERVALO_MS = 4000

export default function MemoryPage() {
  const apiBase = getApiBase()
  const [updating, setUpdating] = useState(false)
  /* Painel dos cinco níveis. Aberto por padrão: era a ausência dele que fazia a
   * aba parecer "só um RAG". Fechável porque o grafo ganha 360px quando o dono
   * quer olhar a topologia inteira. */
  const [niveisAbertos, setNiveisAbertos] = useState(true)
  /* loadGraph() memoiza por URL, e o NeuralMap só recria o Engine quando a URL
   * muda — o contador é o que força um refetch depois de reindexar. */
  const [versao, setVersao] = useState(0)

  /* --------------------------------------------------------------------- *
   * Recarrega sozinho quando o agente grava ou vetoriza algo.
   *
   * Antes, o grafo só mudava se o dono clicasse em atualizar: gravar um fato
   * pelo chat não movia nada aqui, e a aba mostrava um retrato antigo sem
   * dizer que era antigo. Agora um endpoint barato (/api/memory/version)
   * devolve contagem + updated_at mais recente, e só quando essa assinatura
   * muda é que o `versao` sobe e o NeuralMap refaz o grafo caro.
   *
   * Pausa com a aba em segundo plano: o dono não está vendo, e um polling que
   * roda com a janela minimizada é bateria e CPU gastas para ninguém.
   * --------------------------------------------------------------------- */
  const assinaturaRef = useRef<string | null>(null)

  useEffect(() => {
    let vivo = true

    const checar = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch(`${apiBase}/api/memory/version`)
        if (!res.ok || !vivo) return
        const { count, hash } = await res.json()
        const assinatura = `${count}:${hash}`
        /* A primeira leitura só registra a linha de base — subir `versao` aqui
         * refaria o grafo que acabou de ser montado, à toa. */
        if (assinaturaRef.current === null) {
          assinaturaRef.current = assinatura
          return
        }
        if (assinaturaRef.current !== assinatura) {
          assinaturaRef.current = assinatura
          setVersao(v => v + 1)
        }
      } catch {
        /* Rede caiu ou API reiniciando: o próximo tique tenta de novo. Sem
         * ruído no console — isto roda a cada 4s e um erro por tique viraria
         * spam que esconde erro de verdade. */
      }
    }

    checar()
    const id = window.setInterval(checar, INTERVALO_MS)
    document.addEventListener('visibilitychange', checar)
    return () => {
      vivo = false
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', checar)
    }
  }, [apiBase])

  const handleUpdate = async () => {
    setUpdating(true)
    try {
      // Só faz sentido com MEMORY_VECTOR_BACKEND=graphify; nos outros backends
      // o 400 é esperado e o refetch abaixo já traz o estado atual do store.
      const res = await fetch(`${apiBase}/api/memory/graphify/update`, { method: 'POST' })
      const espera = res.ok ? 8000 : 0
      window.setTimeout(() => {
        setVersao(v => v + 1)
        setUpdating(false)
      }, espera)
    } catch (e) {
      console.error(e)
      setVersao(v => v + 1)
      setUpdating(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Memória"
        subtitle="Grafo de conhecimento · atualiza sozinho a cada 4s"
        actions={
          <>
            <button className="btn btn-sm" onClick={handleUpdate} disabled={updating}
              title="Reindexa o grafo (backend graphify)">
              {updating ? <span className="spinner" /> : <RefreshCw />}
              <span>{updating ? 'Atualizando…' : 'Atualizar grafo'}</span>
            </button>
            <button
              className={`btn btn-sm ${niveisAbertos ? '' : 'btn-ghost'}`}
              onClick={() => setNiveisAbertos(v => !v)}
              aria-pressed={niveisAbertos}
              title={niveisAbertos ? 'Ocultar painel dos níveis' : 'Mostrar os 5 níveis de memória'}
            >
              {niveisAbertos ? <PanelRightClose /> : <PanelRightOpen />}
              <span>Níveis</span>
            </button>
          </>
        }
      />

      {/* Grafo à esquerda, os cinco níveis à direita.
       *
       * O grafo cobre `knowledge` e `long` (é o que tem vetor); `short`,
       * `working` e `experience` não têm embedding e nunca apareceriam nele.
       * Daí o painel ao lado, em vez de tentar empurrar os cinco para dentro do
       * mesmo desenho. */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
          <NeuralMap url={`${apiBase}/api/memory/graph.json?v=${versao}`} />
        </div>
        {niveisAbertos && (
          <div className="animate-slide-in" style={{ width: 340, flexShrink: 0, minHeight: 0 }}>
            <MemoryLevels />
          </div>
        )}
      </div>
    </div>
  )
}
