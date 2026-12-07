import { NeuralMap } from '../components/NeuralMap/NeuralMap'
import { PageHeader } from '../components/ui'

export default function BrainPage() {
  return (
    <div className="page">
      <PageHeader
        title="Mapa neural"
        subtitle="Grafo do código do Jarvis · clique em um nó para detalhes"
      />
      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <NeuralMap />
      </div>
    </div>
  )
}
