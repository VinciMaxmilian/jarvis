import { useEffect, useRef, useState, useCallback } from 'react';
import { NeuralEngine, loadGraph, paletaDoTema, temaEfetivo, type GraphNode, type Theme } from './Engine';
import { FileExplorer } from './FileExplorer';
import { Search, Layers, Spline, RotateCw, LocateFixed, FolderTree, X, CloudOff } from 'lucide-react';
import { EmptyState } from '../ui';

interface NeuralMapProps {
  backgroundMode?: boolean;
  activeNodes?: string[];
  /** Modo fundo: nós piscam/brilham enquanto o agente pensa. */
  thinking?: boolean;
  /** Força a variante. Omitido = segue o tema do documento. */
  theme?: Theme;
  url?: string;
}

export function NeuralMap({ backgroundMode = false, activeNodes, thinking = false, theme, url = '/graph.json' }: NeuralMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<NeuralEngine | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [showAreas, setShowAreas] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [spin, setSpin] = useState(true);

  const [hiddenPaths, setHiddenPaths] = useState<Set<string>>(new Set());
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFileExplorer, setShowFileExplorer] = useState(false);

  /* O canvas não enxerga `var(--*)`: quem troca o tema mexe no elemento
   * raiz, então é lá que a gente escuta. MutationObserver em vez de um
   * evento próprio porque não exige que o ThemeContext (que outro trecho
   * do redesign está reescrevendo) saiba da existência do mapa — funciona
   * com `class="dark"` de hoje e com `data-theme="command-dark"` de
   * amanhã, sem acoplar os dois lados. */
  const [temaDoc, setTemaDoc] = useState<Theme>(() => temaEfetivo());
  const temaAtivo = theme ?? temaDoc;

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    let quadro = 0;
    const obs = new MutationObserver(() => {
      // trocar de tema costuma mexer em class e data-theme quase junto;
      // um rAF colapsa a rajada num único recálculo.
      if (quadro) return;
      quadro = requestAnimationFrame(() => {
        quadro = 0;
        setTemaDoc(temaEfetivo());
      });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => {
      if (quadro) cancelAnimationFrame(quadro);
      obs.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    loadGraph(url)
      .then(json => {
        if (cancelled || !canvasRef.current || engineRef.current) return;
        const engine = new NeuralEngine(canvasRef.current, json, paletaDoTema(temaAtivo));
        engine.onClick = setSelectedNode;
        engine.backgroundMode = backgroundMode;
        engineRef.current = engine;
        setReady(true);
      })
      .catch(err => {
        console.error('Failed to load graph', err);
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
      setReady(false);
    };
  }, [url]);

  useEffect(() => {
    engineRef.current?.aplicarPaleta(paletaDoTema(temaAtivo));
  }, [temaAtivo, ready]);

  useEffect(() => {
    if (engineRef.current) engineRef.current.backgroundMode = backgroundMode;
  }, [backgroundMode, ready]);

  useEffect(() => {
    if (engineRef.current) engineRef.current.highlightNodes(activeNodes ?? []);
  }, [activeNodes, ready]);

  useEffect(() => {
    engineRef.current?.setThinking(thinking);
  }, [thinking, ready]);

  useEffect(() => {
    if (engineRef.current) engineRef.current.setOptions({ showAreas, showEdges, spin });
  }, [showAreas, showEdges, spin, ready]);

  useEffect(() => {
    if (!engineRef.current) return;
    const id = window.setTimeout(() => engineRef.current?.search(searchQuery), 150);
    return () => window.clearTimeout(id);
  }, [searchQuery, ready]);

  const handleTogglePath = useCallback((path: string) => {
    setHiddenPaths(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      if (engineRef.current) {
        engineRef.current.hiddenPaths = next;
        engineRef.current.wake();
      }
      return next;
    });
  }, []);

  const handleIsolatePath = useCallback((path: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = new Set<string>();
    for (const n of engine.nodes) {
      const p = n.source_file || 'unknown';
      if (p !== path) next.add(p);
    }
    setHiddenPaths(next);
    engine.hiddenPaths = next;
    engine.wake();
  }, []);

  const handleRealign = () => engineRef.current?.realign();

  return (
    <div
      className="neural-root"
      style={{
        position: 'relative', width: '100%', height: '100%', overflow: 'hidden',
        background: backgroundMode ? 'transparent' : 'var(--bg)',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%', height: '100%', display: 'block',
          // sem filter: blur() — um blur de tela cheia recompõe a cada frame
          opacity: backgroundMode ? 0.5 : ready ? 1 : 0,
          transition: 'opacity var(--dur-3) var(--ease)',
          pointerEvents: backgroundMode ? 'none' : 'auto',
        }}
      />

      {!backgroundMode && !ready && loadError && (
        <div className="neural-loading" style={{ pointerEvents: 'auto' }}>
          <EmptyState icon={<CloudOff />} title="Não foi possível carregar o grafo"
            text="Verifique se a API está rodando. O mapa tenta de novo quando a memória mudar ou a página for reaberta." />
        </div>
      )}

      {!backgroundMode && !ready && !loadError && (
        <div className="neural-loading" aria-busy="true">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-3)', fontSize: 12.5 }}>
            <span className="spinner" />
            Carregando grafo…
          </div>
        </div>
      )}

      {!backgroundMode && (
        <div className="neural-hud-controls floating" role="toolbar" aria-label="Controles do mapa">
          <label className="neural-search-wrap">
            <Search />
            <span className="sr-only">Buscar nó</span>
            <input
              className="input neural-search"
              placeholder="Buscar nó…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </label>
          <span className="neural-divider" />
          <button className={`chip ${showAreas ? 'is-on' : ''}`} aria-pressed={showAreas} onClick={() => setShowAreas(!showAreas)} title="Zonas"><Layers /><span className="chip-label">Zonas</span></button>
          <button className={`chip ${showEdges ? 'is-on' : ''}`} aria-pressed={showEdges} onClick={() => setShowEdges(!showEdges)} title="Arestas"><Spline /><span className="chip-label">Arestas</span></button>
          <button className={`chip ${spin ? 'is-on' : ''}`} aria-pressed={spin} onClick={() => setSpin(!spin)} title="Rotação"><RotateCw /><span className="chip-label">Rotação</span></button>
          <button className="chip" onClick={handleRealign} title="Recentralizar a câmera"><LocateFixed /><span className="chip-label">Realinhar</span></button>
          <button className="chip mobile-only-btn" onClick={() => setShowFileExplorer(!showFileExplorer)}>
            <FolderTree />{showFileExplorer ? 'Fechar' : 'Arquivos'}
          </button>
        </div>
      )}

      {!backgroundMode && ready && (
        <div className={`file-explorer-container ${showFileExplorer ? 'open' : ''}`}>
          <FileExplorer
            nodes={engineRef.current?.nodes ?? []}
            hiddenPaths={hiddenPaths}
            onTogglePath={handleTogglePath}
            onIsolatePath={handleIsolatePath}
          />
        </div>
      )}

      {!backgroundMode && selectedNode && (
        <div className="node-detail-panel floating" key={selectedNode.id}>
          <button
            className="btn btn-ghost btn-icon btn-sm node-close"
            onClick={() => { setSelectedNode(null); engineRef.current?.selectNode(null); }}
            aria-label="Fechar"
          ><X /></button>
          <div className="eyebrow">Nó selecionado</div>
          <h2 className="node-title">{selectedNode.label}</h2>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge">
              <span className="dot" style={{ color: selectedNode.c }} />
              {(selectedNode.file_type || '?').toUpperCase()}
            </span>
            <span className="badge badge-neutral">{selectedNode.lobe.n}</span>
            {selectedNode.god && <span className="badge badge-warning">God node</span>}
          </div>

          <dl className="kv">
            <div><dt>Origem</dt><dd className="mono" style={{ fontSize: 11.5 }}>{selectedNode.source_file || '—'}</dd></div>
            <div><dt>Grau</dt><dd>{selectedNode.deg} conexões</dd></div>
            <div><dt>ID</dt><dd className="mono" style={{ fontSize: 11.5, color: 'var(--text-2)' }}>{selectedNode.id}</dd></div>
          </dl>
        </div>
      )}
    </div>
  );
}
