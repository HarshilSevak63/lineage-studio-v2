import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpLeft, ChevronRight, GitBranch } from 'lucide-react';
import { getLineageEndpoints, type LineageEndpoint } from '../../core/graph/traversal';
import { useLineageStore } from '../../store/useLineageStore';

type Direction = 'up' | 'down';
export function LineageFooter() {
  const model = useLineageStore(s => s.diffState?.mergedModel ?? s.model);
  const node = useLineageStore(s => s.selectedNodeId);
  const column = useLineageStore(s => s.selectedCol?.colName);
  const edge = useLineageStore(s => s.selectedEdgeIdx);
  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const links = useMemo(() => getLineageEndpoints(model.edges, node, column, edge), [model.edges, node, column, edge]);
  const [open, setOpen] = useState<Direction | null>(null);
  const footer = useRef<HTMLElement>(null);

  useEffect(() => setOpen(null), [links]);
  useEffect(() => {
    if (!open) return;
    function closeOutside(e: PointerEvent) {
      if (!footer.current?.contains(e.target as Node)) setOpen(null);
    }
    function closeOnEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(null);
        footer.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [open]);

  const name = (id: string) => model.byId.get(id)?.name || id;
  const label = ({ node, column }: LineageEndpoint) => name(node) + (column ? '.' + column : '');
  const title = column ? 'Selected column' : node ? 'Selected table' : edge != null ? 'Selected connection' : 'Diagram overview';
  const summary = node ? name(node) : edge != null
    ? [...links.up, ...links.down].map(label).join(' → ')
    : model.title || 'Untitled diagram';

  return (
    <footer ref={footer} className="lineage-footer">
      <div className="footer-selection" aria-live="polite">
        <div className="selection-icon"><GitBranch size={18} /></div>
        <div className="min-w-0">
          <span>{title}</span>
          <strong title={summary + (column ? '.' + column : '')}>
            {summary}{column && <>.<span>{column}</span></>}
          </strong>
        </div>
      </div>
      <div className="footer-directions">
        {(['up', 'down'] as const).map(direction => {
          const upstream = direction === 'up';
          const Icon = upstream ? ArrowUpLeft : ArrowDownRight;
          const items = links[direction];
          const description = node || edge != null
            ? upstream ? 'upstream' : 'downstream'
            : upstream ? (items.length === 1 ? 'source' : 'sources') : (items.length === 1 ? 'output' : 'outputs');
          return (
            <div className={direction} key={direction}>
              <button type="button" disabled={!items.length} aria-expanded={open === direction}
                onClick={() => setOpen(open === direction ? null : direction)}>
                <Icon size={17} />{items.length} {description}<ChevronRight size={13} />
              </button>
              {open === direction && (
                <div className="connection-list" role="group" aria-label={description}>
                  {items.map(item => (
                    <button type="button" key={`${item.node}::${item.column || ''}`} title={label(item)}
                      onClick={() => {
                        setOpen(null);
                        if (item.column) selectCol(item.node, item.column);
                        else selectNode(item.node);
                      }}>
                      {label(item)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </footer>
  );
}
