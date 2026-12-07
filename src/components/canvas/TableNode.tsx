import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { Info, Plus, Trash2, X } from 'lucide-react';
import {
  DEFAULT_VISIBLE_COLS,
  NODE_W,
  PLATFORM_META,
  type TableNode as CoreTableNode
} from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

export interface TableNodeData extends Record<string, unknown> {
  table: CoreTableNode;
  layerLabel: string;
  layerColor: string;
  focusState: 'normal' | 'focus' | 'related' | 'dimmed';
  selectedColName: string | null;
  upCols: string[];
  downCols: string[];
  activeCols: string[];
  degIn: Record<string, number>;
  degOut: Record<string, number>;
  diffStatus?: 'added' | 'removed' | 'changed' | null;
  addedCols: string[];
  removedCols: string[];
}

export type TableFlowNode = Node<TableNodeData, 'tableNode'>;

export const TableNodeCard = memo(function TableNodeCard({ data }: NodeProps<TableFlowNode>) {
  const { table, layerLabel, layerColor, focusState, selectedColName, upCols, downCols, activeCols, degIn, degOut, diffStatus, addedCols, removedCols } =
    data;

  const editMode = useLineageStore(s => s.editMode);
  const lockedDrag = useLineageStore(s => s.lockedDrag);
  const searchQuery = useLineageStore(s => s.searchQuery);
  const expanded = useLineageStore(s => s.expandedNodes.has(table.id));
  const pinned = useLineageStore(s => s.pinnedTooltipNodeId === table.id);
  const updateNodeInternals = useUpdateNodeInternals();

  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const setHoveredNode = useLineageStore(s => s.setHoveredNode);
  const setPinnedTooltipNode = useLineageStore(s => s.setPinnedTooltipNode);
  const toggleNodeExpanded = useLineageStore(s => s.toggleNodeExpanded);
  const setLayerColor = useLineageStore(s => s.setLayerColor);
  const addColumn = useLineageStore(s => s.addColumn);
  const deleteColumn = useLineageStore(s => s.deleteColumn);
  const deleteTable = useLineageStore(s => s.deleteTable);

  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState('');

  const upSet = new Set(upCols);
  const downSet = new Set(downCols);
  const activeSet = new Set(activeCols);
  const addedColSet = new Set(addedCols);
  const removedColSet = new Set(removedCols);

  const { visibleCols, hiddenCols, extraRevealedSet } = useMemo(() => {
    if (expanded || table.cols.length <= DEFAULT_VISIBLE_COLS) {
      return {
        visibleCols: table.cols,
        hiddenCols: [] as typeof table.cols,
        extraRevealedSet: new Set<string>()
      };
    }
    const q = searchQuery.trim().toLowerCase();
    const base = table.cols.slice(0, DEFAULT_VISIBLE_COLS);
    const extra: typeof table.cols = [];
    const hidden: typeof table.cols = [];
    const extraNames = new Set<string>();

    for (let i = DEFAULT_VISIBLE_COLS; i < table.cols.length; i++) {
      const col = table.cols[i];
      const isMatched =
        selectedColName === col.name ||
        upSet.has(col.name) ||
        downSet.has(col.name) ||
        activeSet.has(col.name) ||
        addedColSet.has(col.name) ||
        removedColSet.has(col.name) ||
        Boolean(
          q &&
            (col.name.toLowerCase().includes(q) ||
              (col.note || '').toLowerCase().includes(q))
        );
      if (isMatched) {
        extra.push(col);
        extraNames.add(col.name);
      } else {
        hidden.push(col);
      }
    }
    return {
      visibleCols: [...base, ...extra],
      hiddenCols: hidden,
      extraRevealedSet: extraNames
    };
  }, [
    expanded,
    table.cols,
    searchQuery,
    selectedColName,
    upCols,
    downCols,
    activeCols,
    addedCols,
    removedCols
  ]);

  const visibleColsKey = visibleCols.map(c => c.name).join('|');
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      updateNodeInternals(table.id);
    });
    return () => cancelAnimationFrame(raf);
  }, [
    table.id,
    expanded,
    visibleColsKey,
    editMode,
    table.platform,
    table.materialization,
    table.tags.length,
    updateNodeInternals
  ]);

  const isFocus = focusState === 'focus';
  const isRelated = focusState === 'related';
  const isDimmed = focusState === 'dimmed';

  const cardStyle: CSSProperties = {
    width: NODE_W,
    ['--layer-color' as string]: layerColor,
    background: `color-mix(in srgb, ${layerColor} 5%, var(--bg-surface))`,
    borderColor: isFocus
      ? 'var(--trace-up)'
      : isRelated
        ? layerColor
        : `color-mix(in srgb, ${layerColor} 42%, var(--border-hairline))`,
    boxShadow: isFocus
      ? `inset 0 2.5px 0 0 ${layerColor}, 0 0 0 3px color-mix(in srgb, var(--trace-up) 25%, transparent)`
      : isRelated
        ? `inset 0 2.5px 0 0 ${layerColor}, 0 0 0 2px color-mix(in srgb, ${layerColor} 22%, transparent)`
        : `inset 0 2.5px 0 0 ${layerColor}, 0 4px 18px rgba(0,0,0,0.16)`
  };

  const diffRingClass =
    diffStatus === 'added'
      ? 'ring-2 ring-emerald-500/80'
      : diffStatus === 'removed'
        ? 'ring-2 ring-rose-500/80 opacity-75'
        : diffStatus === 'changed'
          ? 'ring-2 ring-amber-500/80'
          : '';

  return (
    <div
      style={cardStyle}
      className={`relative rounded-xl border text-[var(--text-primary)] transition-opacity duration-150 ${
        isDimmed ? 'opacity-20' : 'opacity-100'
      } ${diffRingClass}`}
      onMouseEnter={() => setHoveredNode(table.id)}
      onMouseLeave={() => setHoveredNode(null)}
    >
      {/* Table-level fallback handles */}
      <Handle
        type="target"
        position={Position.Left}
        id="__table_in"
        className="!h-2 !w-2 !border-0 !bg-transparent !opacity-0"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="__table_out"
        className="!h-2 !w-2 !border-0 !bg-transparent !opacity-0"
      />

      {/* World-space pinned tooltip popover (scales naturally with zoom) */}
      {pinned && (
        <div
          className="nodrag nowheel absolute bottom-[calc(100%+10px)] left-0 z-50 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs shadow-2xl"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-[var(--font-mono)] text-[11px] font-semibold text-[var(--accent-text)]">
                {table.name}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {table.schema || layerLabel} · {layerLabel}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPinnedTooltipNode(null)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              aria-label="Close table info"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {table.meaning && (
            <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-[var(--text-primary)]">
              {table.meaning}
            </p>
          )}
          {table.notes && (
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {table.notes}
            </p>
          )}
        </div>
      )}

      {/* Card Header */}
      <div
        className={`rounded-t-[11px] border-b px-2.5 pb-2 pt-2.5 ${
          lockedDrag ? 'cursor-pointer' : 'custom-drag-handle cursor-grab active:cursor-grabbing'
        }`}
        style={{
          background: `color-mix(in srgb, ${layerColor} 12%, var(--bg-elevated))`,
          borderColor: `color-mix(in srgb, ${layerColor} 26%, var(--border-hairline))`
        }}
        onClick={e => {
          e.stopPropagation();
          selectNode(table.id);
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <label
              className="nodrag relative mt-1 h-2.5 w-2.5 shrink-0 cursor-pointer rounded-full ring-2 ring-white/40 transition hover:scale-125"
              style={{ background: layerColor }}
              title={`Click to customize ${layerLabel} layer color`}
              onClick={e => e.stopPropagation()}
            >
              <input
                type="color"
                value={layerColor.startsWith('#') ? layerColor : '#10b981'}
                onChange={e => setLayerColor(table.layer, e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setPinnedTooltipNode(pinned ? null : table.id);
                  }}
                  className="nodrag truncate text-left text-[12px] font-bold tracking-tight text-[var(--text-primary)] hover:text-[var(--accent-text)]"
                  title="Click for table meaning"
                >
                  {table.name}
                </button>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setPinnedTooltipNode(pinned ? null : table.id);
                  }}
                  className="nodrag shrink-0 rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  title="Table description"
                >
                  <Info className="h-3 w-3" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                <span className="truncate">{table.schema || layerLabel}</span>
                {table.platform && (
                  <span
                    className="rounded px-1 py-px font-[var(--font-mono)] text-[9px] font-bold uppercase tracking-wider"
                    style={{
                      background: `color-mix(in srgb, ${
                        PLATFORM_META[table.platform]?.color || layerColor
                      } 18%, var(--bg-surface))`,
                      color: PLATFORM_META[table.platform]?.color || 'var(--text-secondary)',
                      border: `1px solid color-mix(in srgb, ${
                        PLATFORM_META[table.platform]?.color || layerColor
                      } 35%, transparent)`
                    }}
                  >
                    {PLATFORM_META[table.platform]?.label || table.platform.toUpperCase()}
                  </span>
                )}
              </div>
              {(table.tags?.length > 0 || table.materialization) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {table.materialization && (
                    <span className="rounded bg-[var(--bg-surface)]/80 px-1 py-px font-[var(--font-mono)] text-[8.5px] uppercase text-[var(--text-muted)]">
                      {table.materialization}
                    </span>
                  )}
                  {table.tags.slice(0, 2).map(tag => (
                    <span
                      key={tag}
                      className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-px font-[var(--font-mono)] text-[8.5px] text-[var(--text-secondary)]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {diffStatus && (
              <span
                className={`rounded px-1.5 py-0.5 font-[var(--font-mono)] text-[9.5px] font-semibold uppercase ${
                  diffStatus === 'added'
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : diffStatus === 'removed'
                      ? 'bg-rose-500/20 text-rose-400'
                      : 'bg-amber-500/20 text-amber-400'
                }`}
              >
                {diffStatus === 'added' ? '+NEW' : diffStatus === 'removed' ? '-DEL' : '~MOD'}
              </span>
            )}
            <span
              className="rounded px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] font-semibold text-[var(--text-secondary)]"
              style={{ background: `color-mix(in srgb, ${layerColor} 14%, var(--bg-surface))` }}
            >
              {table.cols.length}c
            </span>
            {editMode && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  deleteTable(table.id);
                }}
                className="nodrag rounded p-0.5 text-rose-400 hover:bg-rose-500/20"
                title={`Delete table ${table.name}`}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Columns */}
      <div className="flex flex-col gap-0.5 p-1.5">
        {visibleCols.map(col => {
          const isSel = selectedColName === col.name;
          const isUp = upSet.has(col.name);
          const isDown = downSet.has(col.name);
          const isAct = activeSet.has(col.name);
          const ins = degIn[col.name] || 0;
          const outs = degOut[col.name] || 0;
          const isAddedCol = addedColSet.has(col.name);
          const isRemovedCol = removedColSet.has(col.name);

          let rowTone =
            'border-transparent text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] hover:border-[var(--border-hairline)]';
          if (isSel) {
            rowTone =
              'bg-[var(--accent)] border-[var(--accent)] text-white font-semibold shadow-sm';
          } else if (isUp) {
            rowTone =
              'bg-amber-500/15 border-amber-500/45 text-[var(--trace-up-text)]';
          } else if (isDown) {
            rowTone =
              'bg-cyan-500/15 border-cyan-500/45 text-[var(--trace-down-text)]';
          } else if (isAct) {
            rowTone = 'bg-[var(--bg-elevated)] border-[var(--border-hairline)]';
          }
          if (isAddedCol) rowTone += ' ring-1 ring-emerald-500/60';
          if (isRemovedCol) rowTone += ' ring-1 ring-rose-500/60 opacity-60 line-through';

          const degLabel =
            ins + outs ? `${ins ? `←${ins}` : ''}${ins && outs ? ' ' : ''}${outs ? `${outs}→` : ''}` : '';

          const isExtraRevealed = extraRevealedSet.has(col.name);
          return (
            <div
              key={col.name}
              className={`nodrag group relative flex items-center justify-between gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${rowTone} ${
                isExtraRevealed ? 'border-dashed' : ''
              } cursor-pointer`}
              onClick={e => {
                e.stopPropagation();
                selectCol(table.id, col.name);
              }}
              title={col.note ? `${col.name}: ${col.note}` : col.name}
            >
              <Handle
                type="target"
                position={Position.Left}
                id={`col:${col.name}`}
                className={`!h-2.5 !w-2.5 !-left-[5px] !rounded-full !border !border-[var(--bg-surface)] !bg-[var(--accent)] transition-opacity ${
                  editMode ? '!opacity-85 hover:!scale-125' : '!opacity-0 group-hover:!opacity-60'
                }`}
              />
              <span className="flex min-w-0 flex-1 items-center gap-1 truncate font-[var(--font-mono)]">
                {col.isPk && (
                  <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[8.5px] font-bold text-amber-400">
                    PK
                  </span>
                )}
                {!col.isPk && col.isFk && (
                  <span className="shrink-0 rounded bg-sky-500/20 px-1 text-[8.5px] font-bold text-sky-400">
                    FK
                  </span>
                )}
                <span className="truncate">{col.name}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {col.dataType && (
                  <span
                    className={`max-w-[74px] truncate font-[var(--font-mono)] text-[9px] ${
                      isSel ? 'text-white/80' : 'text-[var(--text-muted)]'
                    }`}
                    title={col.dataType}
                  >
                    {col.dataType}
                  </span>
                )}
                {degLabel && (
                  <span
                    className={`rounded px-1 font-[var(--font-mono)] text-[9.5px] ${
                      isSel
                        ? 'bg-white/20 text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    {degLabel}
                  </span>
                )}
                {editMode && (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      deleteColumn(table.id, col.name);
                    }}
                    className="rounded p-0.5 text-rose-400 opacity-0 hover:bg-rose-500/20 group-hover:opacity-100"
                    title={`Delete column ${col.name}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </span>
              <Handle
                type="source"
                position={Position.Right}
                id={`col:${col.name}`}
                className={`!h-2.5 !w-2.5 !-right-[5px] !rounded-full !border !border-[var(--bg-surface)] !bg-[var(--accent)] transition-opacity ${
                  editMode ? '!opacity-85 hover:!scale-125' : '!opacity-0 group-hover:!opacity-60'
                }`}
              />
            </div>
          );
        })}

        {table.cols.length > DEFAULT_VISIBLE_COLS && (
          <div className="relative mt-0.5">
            {hiddenCols.map(col => (
              <span key={`hidden-handle:${col.name}`} className="pointer-events-none">
                <Handle
                  type="target"
                  position={Position.Left}
                  id={`col:${col.name}`}
                  style={{ top: '50%' }}
                  className="!h-1.5 !w-1.5 !-left-[3px] !border-0 !bg-transparent !opacity-0"
                />
                <Handle
                  type="source"
                  position={Position.Right}
                  id={`col:${col.name}`}
                  style={{ top: '50%' }}
                  className="!h-1.5 !w-1.5 !-right-[3px] !border-0 !bg-transparent !opacity-0"
                />
              </span>
            ))}
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                toggleNodeExpanded(table.id);
              }}
              className="nodrag w-full rounded py-0.5 text-center text-[10.5px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-elevated)]"
            >
              {expanded
                ? 'Show fewer columns'
                : `+${hiddenCols.length} more column${hiddenCols.length === 1 ? '' : 's'}`}
            </button>
          </div>
        )}

        {editMode && (
          <div className="nodrag mt-0.5 px-0.5" onClick={e => e.stopPropagation()}>
            {addingCol ? (
              <form
                className="flex items-center gap-1"
                onSubmit={e => {
                  e.preventDefault();
                  if (addColumn(table.id, newColName)) {
                    setNewColName('');
                    setAddingCol(false);
                  }
                }}
              >
                <input
                  autoFocus
                  value={newColName}
                  onChange={e => setNewColName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      setAddingCol(false);
                      setNewColName('');
                    }
                  }}
                  placeholder="col_name"
                  className="h-6 min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 font-[var(--font-mono)] text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  className="h-6 rounded bg-[var(--accent)] px-1.5 text-[10.5px] font-semibold text-white"
                >
                  Add
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingCol(true)}
                className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-[var(--border-hairline)] py-1 text-[10.5px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
              >
                <Plus className="h-3 w-3" /> Add Column
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
