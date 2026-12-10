import type { VisionItem } from '../hooks/useVoiceCall';

/**
 * Caixas de detecção por cima da prévia da câmera, no estilo HUD.
 *
 * - Pessoa ainda não reconhecida (ou análise em curso): azul, cantos animados.
 * - Pessoa reconhecida como o dono: verde, com o rótulo "você".
 * - Objeto: azul-claro fino, com o rótulo em português.
 *
 * A prévia é ESPELHADA (como espelho), mas as caixas vêm do quadro original;
 * por isso o X é invertido aqui (`1 - xmax`). As caixas deslizam entre
 * posições (transition em left/top/width/height) para não "pular" a cada 2 s.
 */
export function VisionOverlay({
  itens,
  analisando,
}: {
  itens: VisionItem[];
  analisando: boolean;
}) {
  return (
    <div className="vision-overlay" aria-hidden="true">
      {itens.map((it, i) => {
        const [ymin, xmin, ymax, xmax] = it.box;
        const tipo = it.pessoa ? (it.e_dono ? 'dono' : 'pessoa') : 'objeto';
        const rotulo = it.e_dono ? 'você' : it.rotulo;
        return (
          <div
            // chave por tipo+ordem: mantém o mesmo nó entre quadros e a
            // transição de posição funciona.
            key={`${tipo}-${i}`}
            className={`vision-box vision-${tipo}${analisando && tipo !== 'dono' ? ' is-scanning' : ''}`}
            style={{
              left: `${(1 - xmax) * 100}%`,
              top: `${ymin * 100}%`,
              width: `${(xmax - xmin) * 100}%`,
              height: `${(ymax - ymin) * 100}%`,
            }}
          >
            <i className="vb-c vb-tl" />
            <i className="vb-c vb-tr" />
            <i className="vb-c vb-bl" />
            <i className="vb-c vb-br" />
            <span className="vision-label">
              {tipo === 'dono' ? '✓ ' : ''}
              {rotulo}
            </span>
          </div>
        );
      })}
      {analisando && <div className="vision-scanline" />}
    </div>
  );
}
