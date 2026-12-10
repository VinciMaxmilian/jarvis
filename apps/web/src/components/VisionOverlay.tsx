import type { VisionItem } from '../hooks/useVoiceCall';

/**
 * Caixas de detecção por cima da prévia da câmera, no estilo HUD.
 *
 * - Pessoa não reconhecida: azul.
 * - Pessoa reconhecida como o dono: verde, com o rótulo "você".
 * - Objeto: azul-claro fino, com o rótulo em português.
 *
 * O servidor manda posições ~5 vezes por segundo (rostos detectados e objetos
 * rastreados a cada quadro); a transição curta e linear em left/top/width/
 * height preenche o intervalo, então a caixa DESLIZA junto com a pessoa em vez
 * de saltar. Sem animação de "identificando": a caixa só aparece já com o
 * resultado.
 *
 * A prévia é ESPELHADA (como espelho), mas as caixas vêm do quadro original;
 * por isso o X é invertido aqui (`1 - xmax`).
 */
export function VisionOverlay({ itens }: { itens: VisionItem[] }) {
  // Chave estável por tipo + ordem dentro do tipo (rostos da esquerda para a
  // direita): o mesmo nó é reaproveitado entre quadros e a transição funciona.
  const contagem: Record<string, number> = {};
  const ordenados = [...itens].sort((a, b) => a.box[1] - b.box[1]);

  return (
    <div className="vision-overlay" aria-hidden="true">
      {ordenados.map(it => {
        const [ymin, xmin, ymax, xmax] = it.box;
        const tipo = it.pessoa ? (it.e_dono ? 'dono' : 'pessoa') : 'objeto';
        const grupo = it.pessoa ? 'pessoa' : `obj-${it.rotulo}`;
        const n = (contagem[grupo] = (contagem[grupo] ?? -1) + 1);
        return (
          <div
            key={`${grupo}-${n}`}
            className={`vision-box vision-${tipo}`}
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
              {tipo === 'dono' ? '✓ você' : it.rotulo}
            </span>
          </div>
        );
      })}
    </div>
  );
}
