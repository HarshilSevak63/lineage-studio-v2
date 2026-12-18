import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import {
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Database,
  CalendarDays,
  Hash,
  KeyRound,
  Type,
  Info,
  Plus,
  Trash2,
  X
} from 'lucide-react';
import {
  ensureReadableColor,
  getKeyColumns,
  type getVisibleColumnsForTable,
  mixHex,
  NODE_W,
  PLATFORM_META,
  type ColumnViewMode,
  type TableNode as CoreTableNode
} from '../../core';
import { LayerColorPicker } from './LayerColorPicker';
import { diagramTheme, type layerCardColors } from '../../core/theme';
import { useLineageStore } from '../../store/useLineageStore';

export interface TableNodeData extends Record<string, unknown> {
  table: CoreTableNode;
  layerLabel: string;
  layerColor: string;
  card: ReturnType<typeof layerCardColors>;
  colMode: ColumnViewMode;
  columns: ReturnType<typeof getVisibleColumnsForTable>;
  compactHeight?: number;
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
  hoverDisabled?: boolean;
}

export type TableFlowNode = Node<TableNodeData, 'tableNode'>;

export const TableNodeCard = memo(function TableNodeCard({ data }: NodeProps<TableFlowNode>) {
  return data.compactHeight ? <OverviewCard data={data} /> : <DetailedCard data={data} />;
});

// At overview scale the column controls are too small to use. Keep the same
// footprint and table handles, then restore the full rows when zooming in.
function OverviewCard({ data }: { data: TableNodeData }) {
  const { table, card, focusState, layerColor, compactHeight, columns, selectedColName } = data;
  const selectNode = useLineageStore(s => s.selectNode);
  const focused = focusState === 'focus';
  return (
    <div
      className={`lineage-card overview-card custom-drag-handle relative overflow-hidden border-4 ${focused ? 'is-focused' : ''} ${focusState === 'dimmed' ? 'opacity-20' : ''}`}
      style={{ width: NODE_W, height: compactHeight, background: card.body, borderColor: focused ? 'var(--accent)' : card.border }}
      title={table.name + ' · Zoom in for columns'}
      onClick={e => {
        e.stopPropagation();
        selectNode(table.id);
      }}
    >
      <Handle type="target" position={Position.Left} id="__table_in" className="!opacity-0" />
      <Handle type="source" position={Position.Right} id="__table_out" className="!opacity-0" />
      <div className="truncate border-t-8 px-3 py-2 text-2xl font-bold" style={{ background: card.header, borderColor: layerColor }}>
        {table.name}
        {data.diffStatus && <span className="ml-2 text-base">{data.diffStatus}</span>}
      </div>
      <div className="truncate px-3 py-1 text-lg" style={{ color: selectedColName ? card.accent : 'var(--text-secondary)' }}>
        {selectedColName || table.cols.length + ' columns'}
      </div>
      {columns.visibleCols.length > 0 && <div className="overview-rows" style={{ color: card.border }} />}
    </div>
  );
}

function DetailedCard({ data }: { data: TableNodeData }) {
  const {
    table,
    layerLabel,
    layerColor,
    card,
    colMode,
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
    downCollapsed,
    hoverDisabled
  } = data;

  const theme = useLineageStore(s => s.theme);
  const editMode = useLineageStore(s => s.editMode);
  const lockedDrag = useLineageStore(s => s.lockedDrag);
  const pinned = useLineageStore(s => s.pinnedTooltipNodeId === table.id);
  const updateNodeInternals = useUpdateNodeInternals();

  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const setHoveredNode = useLineageStore(s => s.setHoveredNode);
  const setPinnedTooltipNode = useLineageStore(s => s.setPinnedTooltipNode);
  const advanceNodeColMode = useLineageStore(s => s.advanceNodeColMode);
  const collapseNodeCols = useLineageStore(s => s.collapseNodeCols);
  const toggleBranchSide = useLineageStore(s => s.toggleBranchSide);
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

  const { visibleCols, hiddenCols, extraRevealedSet } = data.columns;
  const visibleColsKey = visibleCols.map(c => c.name).join('|');
  const layoutSig = `${colMode}|${visibleColsKey}|${editMode ? 1 : 0}|${table.platform || ''}|${table.materialization || ''}|${table.tags.length}`;
  const prevLayoutSigRef = useRef(layoutSig);
  useEffect(() => {
    if (prevLayoutSigRef.current === layoutSig) return;
    prevLayoutSigRef.current = layoutSig;
    const raf = requestAnimationFrame(() => {
      updateNodeInternals(table.id);
    });
    return () => cancelAnimationFrame(raf);
  }, [table.id, layoutSig, updateNodeInternals]);

  const isFocus = focusState === 'focus';
  const isRelated = focusState === 'related';
  const isDimmed = focusState === 'dimmed';

  const platformMeta = table.platform ? PLATFORM_META[table.platform] : undefined;
  const colors = diagramTheme[theme];
  const platformBadgeBg = platformMeta && mixHex(platformMeta.color, colors.panel, 16);
  const platformBadgeText = platformMeta && platformBadgeBg && ensureReadableColor(platformMeta.color, platformBadgeBg, 4.5);
  const iconColor = isFocus ? colors.accentText : isRelated && downCols.length ? colors.down : colors.up;
  const cardStyle: CSSProperties = {
    width: NODE_W,
    contain: 'layout style',
    backgroundColor: card.body,
    borderColor: isFocus ? colors.accentText : isRelated ? mixHex(iconColor, card.border, 40) : card.border
  };

  const diffOutlineClass =
    diffStatus === 'added'
      ? 'outline-2 outline-emerald-500/80'
      : diffStatus === 'removed'
        ? 'outline-2 outline-rose-500/80 opacity-75'
        : diffStatus === 'changed'
          ? 'outline-2 outline-amber-500/80'
          : '';

  const assetTypeLabel = (table.materialization || layerLabel || 'TABLE').toUpperCase();
  const subtitlePath = table.schema || layerLabel;
  const showFooter = table.cols.length > 0;
  const hasVisibleBody = visibleCols.length > 0 || editMode;

  return (
    <div
      style={cardStyle}
      className={`lineage-card relative border ${isFocus ? 'is-focused' : ''} ${
        isDimmed ? 'opacity-20' : 'opacity-100'
      } ${diffOutlineClass}`}
      onMouseEnter={hoverDisabled ? undefined : () => setHoveredNode(table.id)}
      onMouseLeave={hoverDisabled ? undefined : () => setHoveredNode(null)}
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

      {/* Floating top-right status / layer pill */}
      <div
        className="ln-card-chrome nodrag absolute bottom-[calc(100%-3px)] right-2.5 z-10 flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10px] font-medium"
        onClick={e => e.stopPropagation()}
      >
        <LayerColorPicker layer={table.layer} label={layerLabel} color={layerColor} small />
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
          className={`ln-card-chrome nodrag absolute -left-3.5 top-[40px] z-20 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md border text-xs font-bold transition ${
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
          className={`ln-card-chrome nodrag absolute -right-3.5 top-[40px] z-20 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md border text-xs font-bold transition ${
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

      {/* Card Header */}
      <div
        className={`px-3.5 pb-2.5 pt-3.5 ${showFooter || hasVisibleBody ? 'rounded-t-[18px]' : 'rounded-[18px]'} ${
          lockedDrag ? 'cursor-pointer' : 'custom-drag-handle cursor-grab active:cursor-grabbing'
        }`}
        style={{ background: card.header }}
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
              style={{ color: card.muted }}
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
            className="grid h-6 w-6 shrink-0 place-items-center rounded-lg"
            style={{
              background: mixHex(iconColor, card.header, 12),
              color: iconColor
            }}
          >
            <Database size={14} />
          </span>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              setPinnedTooltipNode(pinned ? null : table.id);
            }}
            className="nodrag min-w-0 truncate text-left text-[15px] font-bold tracking-tight hover:underline"
            style={{ color: colors.text }}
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
            style={{ color: table.meaning ? iconColor : card.muted }}
            title="Table description & metadata"
          >
            {table.meaning ? <BadgeCheck className="h-3.5 w-3.5" /> : <Info className="h-3 w-3" />}
          </button>
        </div>

        {/* Subtitle path & optional tags */}
        <div
          className="mt-0.5 truncate pl-[31px] text-[10.5px]"
          style={{ color: card.muted }}
        >
          {subtitlePath}
        </div>
        {table.tags?.length > 0 && (
          <div className="ln-card-chrome mt-1.5 flex flex-wrap gap-1 pl-[31px]">
            {table.tags.slice(0, 2).map(tag => (
              <span
                key={tag}
                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-px font-[var(--font-mono)] text-[8.5px]"
                style={{ color: colors.secondary }}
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
                'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)] font-semibold shadow-sm';
            } else if (isUp) {
              rowTone = 'bg-[var(--trace-up-soft)] border-transparent text-[var(--trace-up)] font-semibold';
            } else if (isDown) {
              rowTone = 'bg-[var(--trace-down-soft)] border-transparent text-[var(--trace-down)] font-semibold';
            } else if (isAct) {
              rowTone = 'bg-[var(--bg-elevated)] border-[var(--border-hairline)]';
            }
            if (isAddedCol) rowTone += ' ring-1 ring-emerald-500/60';
            if (isRemovedCol) rowTone += ' ring-1 ring-rose-500/60 opacity-60 line-through';

            const degLabel =
              ins + outs
                ? `${ins ? `←${ins}` : ''}${ins && outs ? ' ' : ''}${outs ? `${outs}→` : ''}`
                : '';

            const ColumnIcon = col.isPk || col.isFk ? KeyRound
              : /date|time/i.test(col.dataType || col.name) ? CalendarDays
              : /char|text|str/i.test(col.dataType || '') ? Type : Hash;
            const useCardRowText = !isSel && !isUp && !isDown;

            return (
              <div
                key={col.name}
                style={useCardRowText ? { color: colors.secondary } : undefined}
                className={`nodrag group relative flex items-center justify-between gap-1.5 rounded-md border px-2 py-1 text-[12px] transition ${rowTone} ${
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
                <span className="flex min-w-0 flex-1 items-center gap-1 truncate">
                  <ColumnIcon size={12} className="mr-0.5 shrink-0" />
                  {col.isPk && (
                    <span className="shrink-0 rounded bg-current/10 px-1 text-[8.5px] font-bold">
                      PK
                    </span>
                  )}
                  {!col.isPk && col.isFk && (
                    <span className="shrink-0 rounded bg-current/10 px-1 text-[8.5px] font-bold">
                      FK
                    </span>
                  )}
                  <span className="truncate">{col.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {col.dataType && (
                    <span
                      style={isSel ? undefined : { color: card.muted }}
                      className={`max-w-[74px] truncate font-[var(--font-mono)] text-[9px] ${
                        isSel ? 'opacity-90' : ''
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
                          ? 'bg-current/10'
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
                    className="h-6 rounded bg-[var(--accent)] px-1.5 text-[10.5px] font-semibold text-[var(--on-accent)]"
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
          className="ln-card-chrome relative flex items-center justify-between gap-2 rounded-b-[18px] border-t border-[var(--border-hairline)] px-3 py-1.5 text-[11px]"
          style={{ color: colors.secondary }}
        >
          {colMode === 'collapsed' && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                advanceNodeColMode(table.id);
              }}
              className="nodrag flex w-full items-center justify-between font-medium hover:underline"
              style={{ color: card.accent }}
            >
              <span className="inline-flex items-center gap-1">
                <span>view columns</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </span>
              <span className="font-[var(--font-mono)] text-[10px]" style={{ color: card.muted }}>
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
                  style={{ color: card.accent }}
                >
                  <span>+{hiddenCols.length} more columns</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="font-[var(--font-mono)] text-[10px]" style={{ color: card.muted }}>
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
                style={{ color: card.muted }}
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
              style={{ color: card.accent }}
            >
              <span className="inline-flex items-center gap-1">
                <span>hide columns</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </span>
              <span className="font-[var(--font-mono)] text-[10px]" style={{ color: card.muted }}>
                {table.cols.length} shown
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
