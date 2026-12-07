import { useMemo, memo } from 'react';
import type { GraphNode } from './Engine';
import { ChevronRight, Folder, FileCode } from 'lucide-react';

interface TreeNode {
  dir: boolean;
  name: string;
  path: string;
  count: number;
  children: Record<string, TreeNode>;
  c?: string; // color
}

interface FileExplorerProps {
  nodes: GraphNode[];
  hiddenPaths: Set<string>;
  onTogglePath: (path: string) => void;
  onIsolatePath: (path: string) => void;
}

export const FileExplorer = memo(function FileExplorer({ nodes, hiddenPaths, onTogglePath, onIsolatePath }: FileExplorerProps) {
  const tree = useMemo(() => {
    const root: Record<string, TreeNode> = {};
    nodes.forEach(n => {
      const path = n.source_file || "unknown";
      const parts = path.split('/');
      let curr = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts[i];
        if (!curr[p]) curr[p] = { dir: true, name: p, children: {}, count: 0, path: parts.slice(0, i+1).join('/') };
        curr[p].count++;
        curr = curr[p].children;
      }
      const file = parts[parts.length - 1];
      if (!curr[file]) curr[file] = { dir: false, name: file, count: 0, path: path, children: {}, c: n.c };
      curr[file].count++;
    });
    return root;
  }, [nodes]);

  return (
    <div className="floating" style={{
      width: '100%', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden',
    }}>
      <div style={{ padding: '12px 14px 10px', borderBottom: '1px solid var(--border)' }}>
        <div className="section-title" style={{ fontSize: 13 }}>Arquivos</div>
        <div className="section-desc" style={{ fontSize: 11 }}>Clique para ocultar · botão direito para isolar</div>
      </div>
      <div className="tree" style={{ flex: 1, overflowY: 'auto', padding: 6 }}>
        {nodes.length === 0
          ? <div style={{ padding: 10, color: 'var(--text-3)' }}>Nenhum arquivo no grafo.</div>
          : <TreeLevel level={tree} hiddenPaths={hiddenPaths} onToggle={onTogglePath} onIsolate={onIsolatePath} depth={0} />}
      </div>
    </div>
  );
});

function TreeLevel({ level, hiddenPaths, onToggle, onIsolate, depth }: { level: Record<string, TreeNode>, hiddenPaths: Set<string>, onToggle: (p: string) => void, onIsolate: (p: string) => void, depth: number }) {
  const keys = Object.keys(level).sort((a, b) => {
    if (level[a].dir && !level[b].dir) return -1;
    if (!level[a].dir && level[b].dir) return 1;
    return a.localeCompare(b);
  });

  return (
    <div className={depth > 0 ? 'tree-children' : undefined}>
      {keys.map(k => {
        const node = level[k];
        if (node.dir) {
          return (
            <details key={node.path} open={depth < 1}>
              <summary className="tree-row">
                <ChevronRight className="tree-chevron" />
                <Folder />
                <span className="tree-name">{node.name}</span>
                <span className="tree-count">{node.count}</span>
              </summary>
              <TreeLevel level={node.children} hiddenPaths={hiddenPaths} onToggle={onToggle} onIsolate={onIsolate} depth={depth + 1} />
            </details>
          );
        }
        const isOff = hiddenPaths.has(node.path);
        return (
          <button
            key={node.path}
            className={`tree-row ${isOff ? 'is-off' : ''}`}
            onClick={() => onToggle(node.path)}
            onContextMenu={(e) => { e.preventDefault(); onIsolate(node.path); }}
            title={isOff ? `Mostrar ${node.path}` : `Ocultar ${node.path}`}
            aria-pressed={!isOff}
          >
            <span className="tree-swatch" style={{ background: node.c }} />
            <FileCode />
            <span className="tree-name">{node.name}</span>
            {node.count > 1 && <span className="tree-count">{node.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
