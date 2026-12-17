import { Activity, ArrowDownRight, ArrowUpRight, Database, Tag, Trash2, X } from 'lucide-react';
import { getDownstreamImpact, PLATFORM_META, type ImpactTerminal } from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

export function DetailsDrawer() {
  const drawerOpen = useLineageStore(s => s.drawerOpen);
  const rawModel = useLineageStore(s => s.model);
  const diffState = useLineageStore(s => s.diffState);
  const model = diffState ? diffState.mergedModel : rawModel;

  const selectedEdgeIdx = useLineageStore(s => s.selectedEdgeIdx);
  const selectedCol = useLineageStore(s => s.selectedCol);
  const selectedNodeId = useLineageStore(s => s.selectedNodeId);

  const setDrawerOpen = useLineageStore(s => s.setDrawerOpen);
  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const deleteEdge = useLineageStore(s => s.deleteEdge);
  const deleteColumn = useLineageStore(s => s.deleteColumn);
  const deleteTable = useLineageStore(s => s.deleteTable);

  if (!drawerOpen) return null;

  const activeEdge = selectedEdgeIdx !== null ? model.edges[selectedEdgeIdx] : null;
  const activeTable = selectedNodeId ? model.byId.get(selectedNodeId) : null;

  if (!activeEdge && !activeTable) return null;

  if (activeEdge && selectedEdgeIdx !== null) {
    const ft = model.byId.get(activeEdge.fromNode);
    const tt = model.byId.get(activeEdge.toNode);
    return (
      <aside className="z-20 flex h-full w-80 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] md:w-[350px]">
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
          <div>
            <div className="text-sm font-semibold">Edge Transformation</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {activeEdge.dotted ? 'Inferred / metadata dependency' : 'Direct column lineage'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <div>
            <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Source Column
            </div>
            <button
              type="button"
              onClick={() =>
                activeEdge.fromCol
                  ? selectCol(activeEdge.fromNode, activeEdge.fromCol)
                  : selectNode(activeEdge.fromNode)
              }
              className="flex w-full items-center justify-between rounded-lg border border-[var(--trace-up)]/40 bg-[var(--trace-up-soft)] px-3 py-2 text-left font-[var(--font-mono)] text-[11px] text-[var(--trace-up)]"
            >
              <span>
                {ft ? ft.name : activeEdge.fromNode}.{activeEdge.fromCol || '*'}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div>
            <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Target Column
            </div>
            <button
              type="button"
              onClick={() =>
                activeEdge.toCol
                  ? selectCol(activeEdge.toNode, activeEdge.toCol)
                  : selectNode(activeEdge.toNode)
              }
              className="flex w-full items-center justify-between rounded-lg border border-[var(--trace-down)]/40 bg-[var(--trace-down-soft)] px-3 py-2 text-left font-[var(--font-mono)] text-[11px] text-[var(--trace-down)]"
            >
              <span>
                {tt ? tt.name : activeEdge.toNode}.{activeEdge.toCol || '*'}
              </span>
              <ArrowDownRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div>
            <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Transformation Logic
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 font-[var(--font-mono)] text-[11px] leading-relaxed text-[var(--text-primary)]">
              {activeEdge.note || 'Direct 1:1 column pass-through.'}
            </div>
          </div>

          {!diffState && (
            <button
              type="button"
              onClick={() => deleteEdge(selectedEdgeIdx)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete Edge
            </button>
          )}
        </div>
      </aside>
    );
  }

  if (!activeTable) return null;
  const layer = model.layers[activeTable.layer] || { label: activeTable.layer, color: '#71717a' };
  const activeColName = selectedCol?.nodeId === activeTable.id ? selectedCol.colName : null;
  const impact = getDownstreamImpact(model, activeTable.id, activeColName);

  const upEdges = activeColName
    ? model.edges.filter(e => e.toNode === activeTable.id && e.toCol === activeColName)
    : model.edges.filter(e => e.toNode === activeTable.id);
  const downEdges = activeColName
    ? model.edges.filter(e => e.fromNode === activeTable.id && e.fromCol === activeColName)
    : model.edges.filter(e => e.fromNode === activeTable.id);

  return (
    <aside className="z-20 flex h-full w-80 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] md:w-[350px]">
      <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: layer.color }} />
            <span className="truncate text-sm font-semibold">
              {activeColName ? `${activeTable.name}.${activeColName}` : activeTable.name}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
            {activeTable.schema ? `${activeTable.schema} · ` : ''}
            {layer.label}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {(activeTable.meaning || activeTable.notes || activeTable.platform || activeTable.tags?.length || activeTable.owner || activeTable.materialization) && (
          <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 leading-relaxed">
            {(activeTable.platform || activeTable.materialization || activeTable.owner) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeTable.platform && (
                  <span
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] font-bold uppercase"
                    style={{
                      background: `color-mix(in srgb, ${PLATFORM_META[activeTable.platform]?.color || layer.color} 18%, var(--bg-surface))`,
                      color: PLATFORM_META[activeTable.platform]?.color || 'var(--text-primary)'
                    }}
                  >
                    <Database className="h-2.5 w-2.5" />
                    {PLATFORM_META[activeTable.platform]?.label || activeTable.platform}
                  </span>
                )}
                {activeTable.materialization && (
                  <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] uppercase text-[var(--text-secondary)]">
                    {activeTable.materialization}
                  </span>
                )}
                {activeTable.owner && (
                  <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                    Owner: {activeTable.owner}
                  </span>
                )}
              </div>
            )}
            {activeTable.meaning && (
              <div className="font-medium text-[var(--text-primary)]">{activeTable.meaning}</div>
            )}
            {activeTable.notes && (
              <div className="text-[11px] text-[var(--text-secondary)]">{activeTable.notes}</div>
            )}
            {activeTable.tags?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <Tag className="h-3 w-3 text-[var(--text-muted)]" />
                {activeTable.tags.map(tag => (
                  <span
                    key={tag}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] text-[var(--text-secondary)]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Blast-Radius Impact Card */}
        <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
            <Activity className="h-3.5 w-3.5" />
            <span>Downstream Impact</span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[var(--bg-surface)]/80 px-2 py-1.5">
              <div className="font-[var(--font-mono)] text-sm font-bold">{impact.tableCount}</div>
              <div className="text-[10px] text-[var(--text-muted)]">Tables</div>
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)]/80 px-2 py-1.5">
              <div className="font-[var(--font-mono)] text-sm font-bold">{impact.colCount}</div>
              <div className="text-[10px] text-[var(--text-muted)]">Columns</div>
            </div>
            <div className="rounded-lg bg-[var(--bg-surface)]/80 px-2 py-1.5">
              <div className="font-[var(--font-mono)] text-sm font-bold">
                {impact.terminals.length}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Outputs</div>
            </div>
          </div>
          {activeColName && impact.terminals.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {(impact.terminals as ImpactTerminal[]).map(tm => (
                <button
                  key={`${tm.nodeId}.${tm.col}`}
                  type="button"
                  onClick={() => selectCol(tm.nodeId, tm.col)}
                  className="rounded border border-[var(--accent)]/40 bg-[var(--bg-surface)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] text-[var(--accent-text)] hover:underline"
                >
                  {tm.table}.{tm.col}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Upstream Links */}
        <div>
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Upstream Inputs ({upEdges.length})
          </div>
          {upEdges.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)]">Root / no upstream edges</div>
          ) : (
            <div className="space-y-1">
              {upEdges.map((ed, i) => (
                <button
                  key={`${ed.fromNode}.${ed.fromCol}_${i}`}
                  type="button"
                  onClick={() =>
                    ed.fromCol ? selectCol(ed.fromNode, ed.fromCol) : selectNode(ed.fromNode)
                  }
                  className="flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-left font-[var(--font-mono)] text-[11px] hover:border-[var(--trace-up)]"
                >
                  <span className="truncate">
                    {model.byId.get(ed.fromNode)?.name || ed.fromNode}.{ed.fromCol || '*'}
                  </span>
                  <ArrowUpRight className="h-3 w-3 shrink-0 text-[var(--trace-up)]" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Downstream Links */}
        <div>
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Downstream Targets ({downEdges.length})
          </div>
          {downEdges.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)]">Terminal output</div>
          ) : (
            <div className="space-y-1">
              {downEdges.map((ed, i) => (
                <button
                  key={`${ed.toNode}.${ed.toCol}_${i}`}
                  type="button"
                  onClick={() =>
                    ed.toCol ? selectCol(ed.toNode, ed.toCol) : selectNode(ed.toNode)
                  }
                  className="flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-left font-[var(--font-mono)] text-[11px] hover:border-[var(--accent)]"
                >
                  <span className="truncate">
                    {model.byId.get(ed.toNode)?.name || ed.toNode}.{ed.toCol || '*'}
                  </span>
                  <ArrowDownRight className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Columns */}
        <div>
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Columns ({activeTable.cols.length})
          </div>
          <div className="space-y-1">
            {activeTable.cols.map(col => (
              <div
                key={col.name}
                onClick={() => selectCol(activeTable.id, col.name)}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 transition ${
                  activeColName === col.name
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-[var(--font-mono)] text-[11px] font-semibold">
                      {col.name}
                    </span>
                    {col.isPk && (
                      <span className="rounded bg-amber-500/20 px-1 font-[var(--font-mono)] text-[9px] font-bold text-amber-400">
                        PK
                      </span>
                    )}
                    {!col.isPk && col.isFk && (
                      <span className="rounded bg-sky-500/20 px-1 font-[var(--font-mono)] text-[9px] font-bold text-sky-400">
                        FK
                      </span>
                    )}
                  </div>
                  {col.dataType && (
                    <span className="shrink-0 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-px font-[var(--font-mono)] text-[9.5px] text-[var(--text-secondary)]">
                      {col.dataType}
                    </span>
                  )}
                </div>
                {col.note && (
                  <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">{col.note}</div>
                )}
                {col.tags && col.tags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {col.tags.map(t => (
                      <span
                        key={t}
                        className="rounded bg-[var(--bg-surface)] px-1 font-[var(--font-mono)] text-[9px] text-[var(--text-muted)]"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {!diffState && (
          <div className="pt-1">
            {activeColName ? (
              <button
                type="button"
                onClick={() => deleteColumn(activeTable.id, activeColName)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Column ({activeColName})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => deleteTable(activeTable.id)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Table
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
