import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react'
import { getApiBase } from '../config'
import Markdown from '../components/Markdown'
import { useImageStore } from '../stores/useImageStore'
import { Paperclip, X, ArrowUp, SquarePen, Sparkles, WifiOff, AlertTriangle, FileText, Image as ImageIcon } from 'lucide-react'
import { NeuralMark } from '../components/NeuralMark'
import { toolColorClass } from '../components/toolColor'
import { PageHeader, EmptyState, Badge } from '../components/ui'

interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: Date
  isStreaming?: boolean
}

interface WsChunk {
  type: 'text' | 'tool_call' | 'done' | 'error' | 'image_analysis_started'
  text?: string
  tool_call?: { name: string; arguments: Record<string, unknown> }
  error?: string
  conversation_id?: string
  image_url?: string
}

/** Escreve o texto recebido na bolha certa — e, se não houver, cria uma.
 *
 * A versão anterior procurava "a última mensagem, se `isStreaming`" e fazia
 * `return prev` quando não achava: texto descartado em silêncio, bolha vazia na
 * tela e nenhum rastro de erro. O backend gravava a resposta no Postgres e ela
 * simplesmente não aparecia.
 *
 * Três tentativas, nesta ordem, e a última não pode falhar:
 *   1. a bolha de id conhecido (caso normal);
 *   2. a última bolha do assistente ainda em streaming — cobre o ref perdido por
 *      HMR do Vite, que troca o módulo mas mantém o socket antigo vivo;
 *   3. uma bolha nova. Melhor mensagem fora de lugar que mensagem sumida.
 */
function aplicarTexto(
  prev: ChatMessage[],
  texto: string,
  alvoId: string | null
): ChatMessage[] {
  if (alvoId && prev.some(m => m.id === alvoId)) {
    return prev.map(m => (m.id === alvoId ? { ...m, content: texto } : m))
  }

  for (let i = prev.length - 1; i >= 0; i--) {
    if (prev[i].role === 'assistant' && prev[i].isStreaming) {
      const copia = [...prev]
      copia[i] = { ...copia[i], content: texto }
      return copia
    }
  }

  return [
    ...prev,
    {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: texto,
      timestamp: new Date(),
      isStreaming: true,
    },
  ]
}

// Tool nativa → arquivo que a implementa, para o grafo de fundo acender o
// código que está de fato executando. Os caminhos batem com `source_file` dos
// nós do graphify (o Engine casa por substring nos dois sentidos, então o
// caminho relativo do repositório é o formato certo aqui).
//
// Só as NATIVAS entram: as de MCP nascem em runtime, com nomes que ninguém
// escreveu aqui, e caem no default `mcp/` — que acende a pasta inteira. Melhor
// acender o bairro certo do que exigir uma lista que envelhece a cada servidor
// novo que o próprio agente cria com `criar_servidor_mcp`.
const ARQUIVO_POR_TOOL: Record<string, string> = {
  web_search: 'packages/agents/tools/executor.py',
  search_memory: 'packages/agents/tools/executor.py',
  knowledge_save: 'packages/agents/tools/executor.py',
  knowledge_forget: 'packages/agents/tools/executor.py',
  analyze_image: 'packages/agents/tools/executor.py',
  save_modified_image: 'packages/agents/tools/executor.py',
  criar_servidor_mcp: 'packages/agents/tools/executor.py',
}

function useChat(initialConversationId?: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isConnected, setIsConnected] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [conversationId, setConversationId] = useState(initialConversationId || crypto.randomUUID())
  const wsRef = useRef<WebSocket | null>(null)
  const streamBufferRef = useRef('')
  // Id da bolha que está recebendo esta resposta.
  //
  // Antes, cada chunk procurava "a última mensagem da lista, se isStreaming".
  // Isso descarta o texto EM SILÊNCIO (`return prev`) sempre que a lista muda
  // entre o envio e a chegada da resposta — e o `done` seguinte fecha a bolha
  // vazia, que é o sintoma observado: o backend gravou 4 respostas no Postgres e
  // só a primeira apareceu na tela. Endereçar por id não depende da posição nem
  // do que mais aconteceu com a lista no meio do caminho.
  const streamingIdRef = useRef<string | null>(null)
  const [activeNodes, setActiveNodes] = useState<string[]>([])

  useEffect(() => {
    if (initialConversationId && initialConversationId !== conversationId) {
      setConversationId(initialConversationId)
      setMessages([])
    }
  }, [initialConversationId])

  useEffect(() => {
    if (!initialConversationId) return
    let mounted = true
    const apiBase = getApiBase();
    fetch(`${apiBase}/api/history/chats/${initialConversationId}/messages`)
      .then(res => res.ok ? res.json() : [])
      .then(data => {
        if (!mounted) return
        const formatted = data.map((msg: any) => ({
          id: msg.id,
          role: msg.role === 'user' ? 'user' : 'assistant',
          content: msg.content,
          timestamp: new Date(msg.created_at)
        }))
        setMessages(formatted)
      })
      .catch(() => {})
    return () => { mounted = false }
  }, [initialConversationId])

  useEffect(() => {
    let timeoutId: number;
    let ws: WebSocket | null = null;
    let mounted = true;

    const connect = () => {
      if (!mounted) return;
      // Já existe socket vivo? Não abra outro. Em desenvolvimento o StrictMode
      // monta o efeito duas vezes e os logs da API mostravam DOIS
      // `WebSocket /api/chat/ws [accepted]` por carregamento, sem nenhum
      // `connection closed` — dois sockets, e `send` falando com apenas um.
      const atual = wsRef.current;
      if (
        atual &&
        (atual.readyState === WebSocket.OPEN ||
          atual.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      const apiBase = getApiBase();
      let wsUrl = '';
      if (apiBase) {
        const wsBase = apiBase.replace(/^http/, 'ws');
        wsUrl = `${wsBase}/api/chat/ws`;
      } else {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsUrl = `${protocol}//${window.location.host}/api/chat/ws`;
      }
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (mounted) setIsConnected(true);
      };
      
      ws.onclose = () => {
        if (mounted) {
          setIsConnected(false);
          timeoutId = window.setTimeout(connect, 3000);
        }
      };
      
      ws.onerror = () => ws?.close();

      ws.onmessage = (event) => {
        if (!mounted) return;
        const chunk: WsChunk = JSON.parse(event.data);

        if (chunk.type === 'text' && chunk.text) {
          streamBufferRef.current += chunk.text;
          const currentText = streamBufferRef.current;
          const currentId = streamingIdRef.current;
          setMessages(prev =>
            aplicarTexto(prev, currentText, currentId)
          );
        } else if (chunk.type === 'tool_call' && chunk.tool_call) {
          let args = chunk.tool_call.arguments || {};
          if (typeof args === 'string') {
            try { args = JSON.parse(args); } catch(e) {}
          }
          // Quais arquivos do grafo acender.
          //
          // Este bloco procurava por `TargetFile`, `AbsolutePath`, `SearchPath`,
          // `DirectoryPath` e `Target` — nomes de argumento de OUTRO agente,
          // que nenhuma tool deste projeto usa. `targetPath` ficava sempre
          // vazio e nada acendia nunca. Somado a isso, o backend não emitia
          // `tool_call` (ver o yield em packages/agents/chief.py), então o
          // bloco inteiro era inalcançável: dois motivos independentes para o
          // mesmo sintoma, e consertar só um deles não teria mostrado nada.
          //
          // Agora o alvo é o CÓDIGO QUE ESTÁ RODANDO: usar `web_search` acende
          // o arquivo que a implementa. É o que faz o grafo de fundo contar o
          // que o agente está fazendo, em vez de decorar a tela.
          const alvos = new Set<string>();

          // Tool que carrega um caminho de verdade (as de sistema de arquivos,
          // via MCP) acende o próprio arquivo citado.
          for (const chave of ['path', 'file_path', 'filepath', 'arquivo', 'caminho']) {
            const v = (args as Record<string, unknown>)[chave];
            if (typeof v === 'string' && v.trim()) alvos.add(v);
          }

          // As tools nativas moram todas no executor; as de MCP, na pasta mcp/.
          // `ARQUIVO_POR_TOOL` cobre as nativas pelo nome; o resto é MCP por
          // eliminação, porque o catálogo de MCP nasce em runtime e nunca vai
          // caber numa lista escrita aqui.
          alvos.add(ARQUIVO_POR_TOOL[chunk.tool_call.name] ?? 'mcp/');

          setActiveNodes(prev => Array.from(new Set([...prev, ...alvos])));

          // Bloco próprio, com linha em branco dos DOIS lados.
          //
          // Era `\n⚡ nome`: um \n só não fecha parágrafo em markdown, então o
          // rótulo grudava na frase seguinte e saía "⚡ analyze_imageA imagem
          // que o Senhor me enviou..." — foi assim que apareceu na tela.
          //
          // `<span class="tool-chip">` em vez de texto puro para o rótulo poder
          // ser estilizado como etiqueta (ver styles/theme.css). O `rehype-raw` do
          // MarkdownRenderer já permite HTML inline, então não precisa de
          // componente novo.
          const rotulo = `<span class="tool-chip ${toolColorClass(chunk.tool_call.name)}"><span class="tool-dot"></span>${chunk.tool_call.name}</span>`;
          const sep = streamBufferRef.current.trim() ? '\n\n' : '';
          streamBufferRef.current += `${sep}${rotulo}\n\n`;
          const currentText = streamBufferRef.current;
          const currentId = streamingIdRef.current;
          setMessages(prev =>
            aplicarTexto(prev, currentText, currentId)
          );
        } else if (chunk.type === 'image_analysis_started' && chunk.image_url) {
          useImageStore.getState().openModal(chunk.image_url);
        } else if (chunk.type === 'done') {
          // Fecha TUDO que estiver em streaming, não só o id conhecido: bolha
          // que ficasse aberta mostraria os três pontinhos para sempre.
          setMessages(prev =>
            prev.map(m => (m.isStreaming ? { ...m, isStreaming: false } : m))
          );
          streamingIdRef.current = null;
          setIsStreaming(false);
          streamBufferRef.current = '';
          
          // Clear active nodes after 15 seconds to simulate cooldown
          setTimeout(() => {
            if (mounted) setActiveNodes([]);
          }, 15000);
          
        } else if (chunk.type === 'error') {
          setMessages(prev => [
            ...prev,
            { id: crypto.randomUUID(), role: 'system', content: `⚠ ${chunk.error}`, timestamp: new Date() },
          ]);
          streamingIdRef.current = null;
          setIsStreaming(false);
          streamBufferRef.current = '';
          setActiveNodes([]);
        }
      };
    };

    connect();

    return () => {
      mounted = false;
      window.clearTimeout(timeoutId);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      wsRef.current = null;
    };
  }, []);

  const send = useCallback((text: string, images?: string[], files?: {name: string, content: string}[]) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return

    let displayContent = text;
    if (images && images.length > 0) {
      displayContent += '\n\n' + images.map((img, i) => `![Anexo ${i+1}](${img})`).join('\n');
    }
    if (files && files.length > 0) {
      displayContent += '\n\n' + files.map(f => `📄 **Anexo:** ${f.name}`).join('\n');
    }

    setMessages(prev => [
      ...prev,
      { id: crypto.randomUUID(), role: 'user', content: displayContent, timestamp: new Date() },
    ])

    streamBufferRef.current = ''
    setActiveNodes([])
    // O id é gerado ANTES do append e guardado no ref: é ele que os chunks vão
    // procurar. Gerá-lo dentro do updater tornaria o alvo desconhecido para quem
    // recebe a resposta.
    const respostaId = crypto.randomUUID()
    streamingIdRef.current = respostaId
    setMessages(prev => [
      ...prev,
      { id: respostaId, role: 'assistant', content: '', timestamp: new Date(), isStreaming: true },
    ])
    setIsStreaming(true)

    wsRef.current.send(JSON.stringify({ 
      message: text, 
      conversation_id: conversationId,
      images: images || [],
      files: files || []
    }))
  }, [conversationId])

  return { messages, send, isConnected, isStreaming, activeNodes }
}

const NeuralMap = lazy(() =>
  import('../components/NeuralMap/NeuralMap').then(m => ({ default: m.NeuralMap }))
)

export default function ChatPage({ conversationId, onNewChat }: { conversationId?: string, onNewChat?: () => void }) {
  const { messages, send, isConnected, isStreaming, activeNodes } = useChat(conversationId)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const [showBackdrop, setShowBackdrop] = useState(false)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // O mapa de fundo é decoração: puxar 1.5 MB de grafo e montar o canvas antes
  // do chat estar utilizável só atrasa o primeiro paint.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 800))
    const id = idle(() => setShowBackdrop(true))
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(id as number)
      else window.clearTimeout(id as number)
    }
  }, [])

  useEffect(() => {
    const handleSaveImage = (e: Event) => {
      const customEvent = e as CustomEvent;
      const filters = customEvent.detail?.filters;
      if (filters) {
        send(`Please save the currently analyzed image with these filters applied: brightness ${filters.brightness}%, contrast ${filters.contrast}%, saturation ${filters.saturation}%. Use the save_modified_image tool.`);
      }
    };
    window.addEventListener('jarvis:save_image', handleSaveImage);
    return () => window.removeEventListener('jarvis:save_image', handleSaveImage);
  }, [send])


  const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="page" style={{ position: 'relative' }}>
      {/* Mapa neural de fundo: decoração que acende o código em execução. */}
      {showBackdrop && (
        <div className={`chat-backdrop${isStreaming ? ' is-thinking' : ''}`} aria-hidden>
          <Suspense fallback={null}>
            <NeuralMap backgroundMode={true} activeNodes={activeNodes} thinking={isStreaming} />
          </Suspense>
        </div>
      )}

      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
        <PageHeader
          title="Conversa"
          subtitle={isStreaming ? 'Jarvis está respondendo…' : 'Canal direto com o Jarvis'}
          actions={
            <>
              <Badge tone={isConnected ? 'success' : 'danger'} dot live={isConnected}
                title={isConnected ? 'WebSocket conectado' : 'Sem conexão — tentando de novo a cada 3s'}>
                {isConnected ? 'Conectado' : 'Offline'}
              </Badge>
              {onNewChat && (
                <button className="btn btn-sm" onClick={onNewChat} title="Nova conversa">
                  <SquarePen />
                  <span>Nova</span>
                </button>
              )}
            </>
          }
        />

        <div className="chat-scroll">
          <div className="chat-thread">
            {!isConnected && (
              <div className="alert alert-warning animate-fade-in" role="status">
                <WifiOff />
                <span>Sem conexão com a API. Tentando reconectar automaticamente…</span>
              </div>
            )}

            {messages.length === 0 && (
              <EmptyState
                icon={<Sparkles />}
                title="Como posso ajudar?"
                text="Peça uma pesquisa, salve algo na memória ou envie uma imagem para análise. Anexe arquivos pelo clipe."
              />
            )}

            {messages.map(msg => (
              <div key={msg.id} className={`msg msg-${msg.role}`}>
                {msg.role === 'assistant' && <NeuralMark className="msg-avatar" live={!!msg.isStreaming} />}
                <div className="msg-body">
                  {msg.role === 'system' ? (
                    <div className="alert alert-danger">
                      <AlertTriangle />
                      <span>{msg.content.replace(/^⚠\s*/, '')}</span>
                    </div>
                  ) : (
                    <div className="msg-bubble">
                      <Markdown>{msg.content}</Markdown>
                      {msg.isStreaming && !msg.content && (
                        <div style={{ display: 'flex', gap: 4, padding: '8px 0' }} aria-label="Digitando">
                          <span className="typing-dot" />
                          <span className="typing-dot" />
                          <span className="typing-dot" />
                        </div>
                      )}
                    </div>
                  )}
                  {!msg.isStreaming && msg.role !== 'system' && (
                    <span className="msg-meta">{msg.role === 'user' ? 'Você' : 'Jarvis'} · {hora(msg.timestamp)}</span>
                  )}
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        </div>

        <ChatInput isConnected={isConnected} isStreaming={isStreaming} onSend={send} />
      </div>
    </div>
  )
}

interface Attachment {
  file: File;
  name: string;
  type: string;
  content: string;
}

function ChatInput({ isConnected, isStreaming, onSend }: { isConnected: boolean, isStreaming: boolean, onSend: (text: string, images?: string[], files?: {name: string, content: string}[]) => void }) {
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  // Altura acompanha o texto (até o max-height do CSS).
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [input])

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const newAttachments: Attachment[] = [];
    for (const file of Array.from(e.target.files)) {
      if (file.size > 5 * 1024 * 1024) {
         alert(`Arquivo ${file.name} muito grande (max 5MB)`);
         continue;
      }

      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (ev) => resolve(ev.target?.result as string);
        reader.onerror = reject;
        if (file.type.startsWith('image/')) {
          reader.readAsDataURL(file);
        } else {
          reader.readAsText(file);
        }
      });

      newAttachments.push({
        file,
        name: file.name,
        type: file.type,
        content
      });
    }
    setAttachments(prev => [...prev, ...newAttachments]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const removeAttachment = (index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  }

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if ((!input.trim() && attachments.length === 0) || isStreaming || !isConnected) return

    const images = attachments.filter(a => a.type.startsWith('image/')).map(a => a.content);
    const files = attachments.filter(a => !a.type.startsWith('image/')).map(a => ({ name: a.name, content: a.content }));

    onSend(input.trim(), images, files)
    setInput('')
    setAttachments([])
  }

  const disabled = !isConnected || isStreaming
  const canSend = !disabled && (input.trim().length > 0 || attachments.length > 0)

  return (
    <div className="composer-wrap">
      <form className="composer" onSubmit={handleSubmit}>
        {attachments.length > 0 && (
          <div className="composer-attachments">
            {attachments.map((att, i) => (
              <span key={i} className="attachment" title={att.name}>
                {att.type.startsWith('image/') ? <ImageIcon size={13} /> : <FileText size={13} />}
                <span>{att.name}</span>
                <button type="button" onClick={() => removeAttachment(i)} aria-label={`Remover ${att.name}`}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={textRef}
          className="composer-input"
          rows={1}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              handleSubmit()
            }
          }}
          placeholder={isConnected ? 'Envie uma mensagem para o Jarvis…' : 'Reconectando…'}
          disabled={disabled}
          aria-label="Mensagem"
        />
        <div className="composer-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              title="Anexar arquivo (imagem, texto, CSV, JSON, MD — até 5 MB)"
              aria-label="Anexar arquivo"
            >
              <Paperclip />
            </button>
            <span className="composer-hint">
              <span className="kbd">Enter</span> enviar · <span className="kbd">Shift</span>+<span className="kbd">Enter</span> nova linha
            </span>
          </div>
          <input
            type="file"
            multiple
            ref={fileInputRef}
            style={{ display: 'none' }}
            onChange={handleFileChange}
            accept="image/*,text/*,.csv,.json,.md"
          />
          <button className="btn btn-primary btn-icon btn-sm" type="submit" disabled={!canSend} aria-label="Enviar" title="Enviar">
            {isStreaming ? <span className="spinner" /> : <ArrowUp />}
          </button>
        </div>
      </form>
    </div>
  )
}
