import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import type { Root, Element, ElementContent, RootContent } from 'hast'
import type { Processor } from 'unified'

/* --------------------------------------------------------------------------
 * O agente às vezes responde com HTML indentado (ex.: `<ul>` com `<li>` em 4
 * espaços). Em CommonMark, linha com 4+ espaços depois de linha em branco é
 * "bloco de código indentado" — o HTML aparecia cru dentro de um <pre>.
 *
 * LLM praticamente só usa código cercado (```), então desligamos o código
 * indentado no parser. Com ele desligado o micromark também aceita HTML com
 * qualquer indentação, e o bloco vira HTML de verdade.
 * -------------------------------------------------------------------------- */
function remarkNoIndentedCode(this: Processor) {
  const data = this.data() as { micromarkExtensions?: unknown[] }
  const ext = (data.micromarkExtensions ??= [])
  ext.push({ disable: { null: ['codeIndented'] } })
}

/* --------------------------------------------------------------------------
 * HTML do agente vem com `style` inline de cor fixa (#e74c3c, fundo #f9f9f9,
 * borda colorida…), feito para fundo branco: no tema escuro fica ilegível e no
 * claro destoa da paleta. Mantemos só propriedades de layout neutras; cor,
 * fundo, borda, fonte e espaçamento passam a vir do tema (`.markdown-body`).
 * -------------------------------------------------------------------------- */
const ESTILO_PERMITIDO = new Set([
  'text-align', 'vertical-align', 'white-space',
  'width', 'max-width', 'min-width', 'height', 'max-height',
  'font-weight', 'font-style', 'text-decoration',
])

function filtrarEstilo(style: string): string {
  return style
    .split(';')
    .map(d => d.trim())
    .filter(d => {
      const prop = d.slice(0, d.indexOf(':')).trim().toLowerCase()
      return prop && ESTILO_PERMITIDO.has(prop)
    })
    .join('; ')
}

function domarEstilos() {
  const visitar = (no: Root | RootContent | ElementContent) => {
    if (no.type === 'element') {
      const el = no as Element
      const props = el.properties
      if (props) {
        if (typeof props.style === 'string') {
          const limpo = filtrarEstilo(props.style)
          if (limpo) props.style = limpo
          else delete props.style
        }
        // Atributos de cor legados (<font color>, bgcolor) — mesmo motivo.
        delete props.color
        delete props.bgColor
      }
    }
    if ('children' in no) for (const filho of no.children) visitar(filho)
  }
  return (tree: Root) => { visitar(tree) }
}

// Isolado num módulo próprio para virar um chunk separado: react-markdown +
// katex somam a maior parte do bundle e não são necessários no primeiro paint.
const REMARK = [remarkGfm, remarkMath, remarkNoIndentedCode]
// domarEstilos roda ANTES do KaTeX: o HTML do KaTeX depende de style inline.
const REHYPE = [rehypeRaw, domarEstilos, rehypeKatex]

export default function MarkdownRenderer({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE}>
      {children}
    </ReactMarkdown>
  )
}
