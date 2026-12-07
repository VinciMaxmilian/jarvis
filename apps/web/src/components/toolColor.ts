/** Classe de cor estável por nome de ferramenta (paleta do mapa neural, 8 tons). */
export function toolColorClass(nome: string): string {
  let h = 0
  for (let i = 0; i < nome.length; i++) h = (h * 31 + nome.charCodeAt(i)) >>> 0
  return `tool-c${h % 8}`
}
