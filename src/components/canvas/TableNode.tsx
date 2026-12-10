import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import {
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Database,
  Info,
  Plus,
  Trash2,
  X
} from 'lucide-react';
import {
  ensureReadableColor,
  getCardContrastPalette,
  getKeyColumns,
  mixHex,
  NODE_W,
  PLATFORM_META,
  type ColumnViewMode,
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
  hasUp: boolean;
  upCollapsed: boolean;
  hasDown: boolean;
  downCollapsed: boolean;
}

export type TableFlowNode = Node<TableNodeData, 'tableNode'>;

export const TableNodeCard = memo(function TableNodeCard({ data }: NodeProps<TableFlowNode>) {
  const {
    table,
    layerLabel,
    layerColor,
    focusState,
    selectedColName,
    upCols,
    downCols,
    activeCols,
    degIn,
    degOut,
    diffStatus,
    addedCols,
    removedCols,
    hasUp,
    upCollapsed,
    hasDown,
    downCollapsed
  } = data;

  const theme = useLineageStore(s => s.theme);
  const editMode = useLineageStore(s => s.editMode);
  const lockedDrag = useLineageStore(s => s.lockedDrag);
  const searchQuery = useLineageStore(s => s.searchQuery);
  const colMode: ColumnViewMode = useLineageStore(s => s.nodeColModes[table.id] || 'collapsed');
  const pinned = useLineageStore(s => s.pinnedTooltipNodeId === table.id);
  const updateNodeInternals = useUpdateNodeInternals();

  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const setHoveredNode = useLineageStore(s => s.setHoveredNode);
  const setPinnedTooltipNode = useLineageStore(s => s.setPinnedTooltipNode);
  const advanceNodeColMode = useLineageStore(s => s.advanceNodeColMode);
  const collapseNodeCols = useLineageStore(s => s.collapseNodeCols);
  const toggleBranchSide = useLineageStore(s => s.toggleBranchSide);
  const setLayerColor = useLineageStore(s => s.setLayerColor);
  const addColumn = useLineageStore(s => s.addColumn);
  const deleteColumn = useLineageStore(s => s.deleteColumn);
  const deleteTable = useLineageStore(s => s.deleteTable);

  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState('');

  const upSet = useMemo(() => new Set(upCols), [upCols]);
  const downSet = useMemo(() => new Set(downCols), [downCols]);
  const activeSet = useMemo(() => new Set(activeCols), [activeCols]);
  const addedColSet = useMemo(() => new Set(addedCols), [addedCols]);
  const removedColSet = useMemo(() => new Set(removedCols), [removedCols]);

  const keyCols = useMemo(() => getKeyColumns(table.cols), [table.cols]);
  const hasKeys = keyCols.length > 0;

  const { visibleCols, hiddenCols, extraRevealedSet } = useMemo(() => {
    if (colMode === 'all') {
      return {
        visibleCols: table.cols,
        hiddenCols: [] as typeof table.cols,
        extraRevealedSet: new Set<string>()
      };
    }

    const q = searchQuery.trim().toLowerCase();
    const visible: typeof table.cols = [];
    const hidden: typeof table.cols = [];
    const extraNames = new Set<string>();

    const showKeysBase = colMode === 'keys';
    const fallbackAllWhenNoKeys = showKeysBase && !hasKeys;

    for (const col of table.cols) {
      const isKey = Boolean(col.isPk || col.isFk);
      const isBase = fallbackAllWhenNoKeys || (showKeysBase && isKey);
      const isAutoMatched =
        selectedColName === col.name ||
        upSet.has(col.name) ||
        downSet.has(col.name) ||
        addedColSet.has(col.name) ||
        removedColSet.has(col.name) ||
        Boolean(
          q &&
            (col.name.toLowerCase().includes(q) ||
              (col.note || '').toLowerCase().includes(q))
        );

      if (isBase || isAutoMatched) {
        visible.push(col);
        if (!isBase && isAutoMatched) extraNames.add(col.name);
      } else {
        hidden.push(col);
      }
    }

    return {
      visibleCols: visible,
      hiddenCols: hidden,
      extraRevealedSet: extraNames
    };
  }, [
    colMode,
    hasKeys,
    table.cols,
    searchQuery,
    selectedColName,
    upSet,
    downSet,
    addedColSet,
    removedColSet
  ]);

  const visibleColsKey = visibleCols.map(c => c.name).join('|');
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      updateNodeInternals(table.id);
    });
    return () => cancelAnimationFrame(raf);
  }, [
    table.id,
    colMode,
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

  const platformMeta = table.platform ? PLATFORM_META[table.platform] : undefined;
  const accentColor = platformMeta?.color || layerColor;

  const { cardBg, headerBg, cardPalette, headerPalette, platformBadgeBg, platformBadgeText } =
    useMemo(() => {
      const baseSurface = theme === 'dark' ? '#111114' : '#ffffff';
      const baseElevated = theme === 'dark' ? '#18181b' : '#faf8f4';
      const cBg = mixHex(layerColor, baseSurface, 5);
      const hBg = mixHex(layerColor, baseElevated, 14);
      const themeAccent = theme === 'dark' ? '#34d399' : '#047857';
      const cPal = getCardContrastPalette(cBg, themeAccent);
      const hPal = getCardContrastPalette(hBg, themeAccent);
      const pBg = platformMeta ? mixHex(platformMeta.color, baseSurface, 18) : '';
      const pTxt = platformMeta ? ensureReadableColor(platformMeta.color, pBg, 4.5) : '';
      return {
        cardBg: cBg,
        headerBg: hBg,
        cardPalette: cPal,
        headerPalette: hPal,
        platformBadgeBg: pBg,
        platformBadgeText: pTxt
      };
    }, [theme, layerColor, platformMeta]);

  const cardStyle: CSSProperties = {
    width: NODE_W,
    ['--layer-color' as string]: layerColor,
    background: cardBg,
    color: cardPalette.primary,
    borderColor: isFocus
      ? 'var(--trace-up)'
      : isRelated
        ? layerColor
        : `color-mix(in srgb, ${layerColor} 55%, var(--border-strong))`,
    boxShadow: isFocus
      ? `0 0 0 3px color-mix(in srgb, var(--trace-up) 25%, transparent), 0 8px 24px rgba(0,0,0,0.18)`
      : isRelated
        ? `0 0 0 2px color-mix(in srgb, ${layerColor} 24%, transparent), 0 6px 20px rgba(0,0,0,0.14)`
        : `0 4px 16px rgba(0,0,0,0.12)`
  };

  const diffRingClass =
    diffStatus === 'added'
      ? 'ring-2 ring-emerald-500/80'
      : diffStatus === 'removed'
        ? 'ring-2 ring-rose-500/80 opacity-75'
        : diffStatus === 'changed'
          ? 'ring-2 ring-amber-500/80'
          : '';

  const assetTypeLabel = (table.materialization || layerLabel || 'TABLE').toUpperCase();
  const subtitlePath = table.schema ? `${table.schema} / ${table.name}` : layerLabel;
  const showFooter = table.cols.length > 0;
  const hasVisibleBody = visibleCols.length > 0 || editMode;

  const renderHiddenHandles = () =>
    hiddenCols.map(col => (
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
    ));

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

      {/* When collapsed, anchor hidden column handles cleanly on the card side midpoint */}
      {colMode === 'collapsed' && renderHiddenHandles()}

      {/* Floating top-right status / layer pill (Atlan-style) */}
      <div
        className="nodrag absolute -top-3 right-2.5 z-10 flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10px] font-medium shadow-sm"
        onClick={e => e.stopPropagation()}
      >
        <label
          className="relative h-2 w-2 shrink-0 cursor-pointer rounded-full transition hover:scale-125"
          style={{ background: layerColor }}
          title={`Click to customize ${layerLabel} layer color`}
        >
          <input
            type="color"
            value={layerColor.startsWith('#') ? layerColor : '#10b981'}
            onChange={e => setLayerColor(table.layer, e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <span className="max-w-[110px] truncate text-[var(--text-secondary)]">{layerLabel}</span>
        <span className="font-[var(--font-mono)] text-[9.5px] font-semibold text-[var(--text-muted)]">
          {table.cols.length}c
        </span>
        {diffStatus && (
          <span
            className={`rounded px-1 font-[var(--font-mono)] text-[9px] font-bold uppercase ${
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
      </div>

      {/* Left & right progressive branch toggle tabs (- / +) */}
      {hasUp && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            toggleBranchSide(table.id, 'up');
          }}
          title={upCollapsed ? 'Expand upstream tables' : 'Hide upstream tables'}
          aria-label={upCollapsed ? 'Expand upstream tables' : 'Hide upstream tables'}
          className={`nodrag absolute -left-3.5 top-[40px] z-20 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md border text-xs font-bold shadow-sm transition ${
            upCollapsed
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:brightness-110'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
          }`}
        >
          {upCollapsed ? '+' : '−'}
        </button>
      )}
      {hasDown && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            toggleBranchSide(table.id, 'down');
          }}
          title={downCollapsed ? 'Expand downstream tables' : 'Hide downstream tables'}
          aria-label={downCollapsed ? 'Expand downstream tables' : 'Hide downstream tables'}
          className={`nodrag absolute -right-3.5 top-[40px] z-20 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md border text-xs font-bold shadow-sm transition ${
            downCollapsed
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:brightness-110'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]'
          }`}
        >
          {downCollapsed ? '+' : '−'}
        </button>
      )}

      {/* World-space pinned tooltip popover */}
      {pinned && (
        <div
          className="nodrag nowheel absolute bottom-[calc(100%+12px)] left-0 z-50 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs shadow-2xl"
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

      {/* Card Header (Atlan-style clean layout) */}
      <div
        className={`px-3.5 pb-2.5 pt-3.5 ${showFooter || hasVisibleBody ? 'rounded-t-[11px]' : 'rounded-[11px]'} ${
          lockedDrag ? 'cursor-pointer' : 'custom-drag-handle cursor-grab active:cursor-grabbing'
        }`}
        style={{
          background: headerBg,
          color: headerPalette.primary
        }}
        onClick={e => {
          e.stopPropagation();
          selectNode(table.id);
        }}
      >
        {/* Top micro row: Asset type + Platform chip + Edit delete */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="truncate font-[var(--font-mono)] text-[9.5px] font-semibold uppercase tracking-wider"
              style={{ color: headerPalette.muted }}
            >
              {assetTypeLabel}
            </span>
            {platformMeta && (
              <span
                className="rounded px-1 py-px font-[var(--font-mono)] text-[8.5px] font-bold uppercase tracking-wider"
                style={{
                  background: platformBadgeBg,
                  color: platformBadgeText
                }}
              >
                {platformMeta.label}
              </span>
            )}
          </div>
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

        {/* Main title row: Platform icon + Bold table name + Verified/Info icon */}
        <div className="mt-1 flex items-center gap-1.5">
          <span
            className="grid h-4 w-4 shrink-0 place-items-center rounded"
            style={{
              background: `color-mix(in srgb, ${accentColor} 16%, transparent)`,
              color: ensureReadableColor(accentColor, headerBg, 4.5)
            }}
          >
            <Database className="h-3 w-3" />
          </span>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              setPinnedTooltipNode(pinned ? null : table.id);
            }}
            className="nodrag min-w-0 truncate text-left text-[13px] font-bold tracking-tight hover:underline"
            style={{ color: headerPalette.accent }}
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
            className="nodrag shrink-0 rounded-full p-0.5 hover:bg-[var(--bg-surface)]"
            style={{ color: table.meaning ? headerPalette.accent : headerPalette.muted }}
            title="Table description & metadata"
          >
            {table.meaning ? <BadgeCheck className="h-3.5 w-3.5" /> : <Info className="h-3 w-3" />}
          </button>
        </div>

        {/* Subtitle path & optional tags */}
        <div
          className="mt-0.5 truncate pl-[22px] text-[10.5px]"
          style={{ color: headerPalette.muted }}
        >
          {subtitlePath}
        </div>
        {table.tags?.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1 pl-[22px]">
            {table.tags.slice(0, 2).map(tag => (
              <span
                key={tag}
                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-px font-[var(--font-mono)] text-[8.5px]"
                style={{ color: cardPalette.secondary }}
              >
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Visible Columns List (only shown in 'keys' / 'all' / matched state) */}
      {hasVisibleBody && (
        <div className="flex flex-col gap-0.5 border-t border-[var(--border-hairline)] p-1.5">
          {visibleCols.map(col => {
            const isSel = selectedColName === col.name;
            const isUp = upSet.has(col.name);
            const isDown = downSet.has(col.name);
            const isAct = activeSet.has(col.name);
            const ins = degIn[col.name] || 0;
            const outs = degOut[col.name] || 0;
            const isAddedCol = addedColSet.has(col.name);
            const isRemovedCol = removedColSet.has(col.name);
            const isExtraRevealed = extraRevealedSet.has(col.name);

            let rowTone =
              'border-transparent hover:bg-[var(--bg-elevated)] hover:border-[var(--border-hairline)]';
            if (isSel) {
              rowTone =
                'bg-[var(--accent)] border-[var(--accent)] text-white font-semibold shadow-sm';
            } else if (isUp) {
              rowTone = 'bg-amber-500/15 border-amber-500/45 text-[var(--trace-up-text)]';
            } else if (isDown) {
              rowTone = 'bg-cyan-500/15 border-cyan-500/45 text-[var(--trace-down-text)]';
            } else if (isAct) {
              rowTone = 'bg-[var(--bg-elevated)] border-[var(--border-hairline)]';
            }
            if (isAddedCol) rowTone += ' ring-1 ring-emerald-500/60';
            if (isRemovedCol) rowTone += ' ring-1 ring-rose-500/60 opacity-60 line-through';

            const degLabel =
              ins + outs
                ? `${ins ? `←${ins}` : ''}${ins && outs ? ' ' : ''}${outs ? `${outs}→` : ''}`
                : '';

            const useCardRowText = !isSel && !isUp && !isDown;

            return (
              <div
                key={col.name}
                style={useCardRowText ? { color: cardPalette.primary } : undefined}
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
                      style={isSel ? undefined : { color: cardPalette.muted }}
                      className={`max-w-[74px] truncate font-[var(--font-mono)] text-[9px] ${
                        isSel ? 'text-white/80' : ''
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
      )}

      {/* Card Footer: 3-stage disclosure ("view columns v" -> PK/FK -> "+N more columns v" -> "hide columns ^") */}
      {showFooter && (
        <div
          className="relative flex items-center justify-between gap-2 rounded-b-[11px] border-t border-[var(--border-hairline)] px-3 py-1.5 text-[11px]"
          style={{ background: cardBg, color: cardPalette.primary }}
        >
          {colMode !== 'collapsed' && renderHiddenHandles()}

          {colMode === 'collapsed' && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                advanceNodeColMode(table.id);
              }}
              className="nodrag flex w-full items-center justify-between font-medium hover:underline"
              style={{ color: cardPalette.accent }}
            >
              <span className="inline-flex items-center gap-1">
                <span>view columns</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </span>
              <span className="font-[var(--font-mono)] text-[10px]" style={{ color: cardPalette.muted }}>
                {hasKeys ? `${keyCols.length} keys · ${table.cols.length}` : `${table.cols.length}`}
              </span>
            </button>
          )}

          {colMode === 'keys' && (
            <>
              {hiddenCols.length > 0 ? (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    advanceNodeColMode(table.id);
                  }}
                  className="nodrag inline-flex items-center gap-1 font-medium hover:underline"
                  style={{ color: cardPalette.accent }}
                >
                  <span>+{hiddenCols.length} more columns</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="font-[var(--font-mono)] text-[10px]" style={{ color: cardPalette.muted }}>
                  PK / FK columns
                </span>
              )}
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  collapseNodeCols(table.id);
                }}
                className="nodrag inline-flex items-center gap-0.5 text-[10.5px] hover:opacity-80"
                style={{ color: cardPalette.muted }}
              >
                <span>hide</span>
                <ChevronUp className="h-3 w-3" />
              </button>
            </>
          )}

          {colMode === 'all' && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                collapseNodeCols(table.id);
              }}
              className="nodrag flex w-full items-center justify-between font-medium hover:underline"
              style={{ color: cardPalette.accent }}
            >
              <span className="inline-flex items-center gap-1">
                <span>hide columns</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </span>
              <span className="font-[var(--font-mono)] text-[10px]" style={{ color: cardPalette.muted }}>
                {table.cols.length} shown
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
