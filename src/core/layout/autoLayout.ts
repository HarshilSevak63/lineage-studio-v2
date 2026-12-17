import { COL_GAP, getLayerTier, ROW_GAP } from '../layers';
import type { ColumnDef, ColumnViewMode, HighlightState, LineageEdge, LineageModel, TableNode } from '../types';

export function getKeyColumns<T extends { isPk?: boolean; isFk?: boolean }>(cols: T[]): T[] {
  return cols.filter(c => c.isPk || c.isFk);
}

export interface VisibleColsFilterOpts {
  colMode: ColumnViewMode;
  hasKeys?: boolean;
  searchQuery?: string;
  selectedColName?: string | null;
  upSet?: Set<string>;
  downSet?: Set<string>;
  addedColSet?: Set<string>;
  removedColSet?: Set<string>;
}

/**
 * Partition a table's columns into rendered rows vs collapsed/hidden columns.
 */
export function getVisibleColumnsForTable(
  cols: ColumnDef[],
  opts: VisibleColsFilterOpts
): {
  visibleCols: ColumnDef[];
  hiddenCols: ColumnDef[];
  extraRevealedSet: Set<string>;
} {
  if (opts.colMode === 'all') {
    return {
      visibleCols: cols,
      hiddenCols: [],
      extraRevealedSet: new Set<string>()
    };
  }

  const hasKeys = opts.hasKeys ?? getKeyColumns(cols).length > 0;
  const q = (opts.searchQuery || '').trim().toLowerCase();
  const visible: ColumnDef[] = [];
  const hidden: ColumnDef[] = [];
  const extraNames = new Set<string>();

  const showKeysBase = opts.colMode === 'keys';
  const fallbackAllWhenNoKeys = showKeysBase && !hasKeys;

  for (const col of cols) {
    const isKey = Boolean(col.isPk || col.isFk);
    const isBase = fallbackAllWhenNoKeys || (showKeysBase && isKey);
    const isAutoMatched =
      opts.selectedColName === col.name ||
      Boolean(opts.upSet?.has(col.name)) ||
      Boolean(opts.downSet?.has(col.name)) ||
      Boolean(opts.addedColSet?.has(col.name)) ||
      Boolean(opts.removedColSet?.has(col.name)) ||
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
}

export function estimateNodeHeight(
  t: Pick<TableNode, 'cols'> & Partial<Pick<TableNode, 'tags' | 'materialization'>>,
  modeOrExpanded: ColumnViewMode | boolean = 'collapsed'
): number {
  const mode: ColumnViewMode =
    typeof modeOrExpanded === 'boolean' ? (modeOrExpanded ? 'all' : 'collapsed') : modeOrExpanded;
  const hasExtras = Boolean(t.tags && t.tags.length > 0);
  const headerH = hasExtras ? 92 : 74;
  let vis = 0;
  if (mode === 'all') {
    vis = t.cols.length;
  } else if (mode === 'keys') {
    const keyCnt = getKeyColumns(t.cols).length;
    vis = keyCnt > 0 ? keyCnt : t.cols.length;
  }
  const footerH = t.cols.length > 0 ? 30 : 0;
  return headerH + (vis > 0 ? vis * 28 + 10 : 0) + footerH + 8;
}

function isIntraLayerFkSibling(
  edge: LineageEdge,
  src: TableNode | undefined,
  tgt: TableNode | undefined
): boolean {
  if (!src || !tgt || src.layer !== tgt.layer) return false;
  if (tgt.materialization === 'VIEW' && !edge.dotted) return false;
  if (/\b(?:fk|foreign\s+key|relationship)\b/i.test(edge.note || '')) return true;
  if (edge.toCol) {
    const tgtCol = tgt.cols.find(c => c.name === edge.toCol);
    if (tgtCol?.isFk && src.platform !== 'dbt' && tgt.platform !== 'dbt') return true;
  }
  if (
    !edge.dotted &&
    !edge.note &&
    !tgt.materialization &&
    src.platform !== 'dbt' &&
    tgt.platform !== 'dbt' &&
    edge.fromCol &&
    edge.fromCol === edge.toCol &&
    /(_id|_key)$/i.test(edge.fromCol)
  ) {
    return true;
  }
  return false;
}

export function autoLayout(
  m: LineageModel,
  forceAll = false,
  colModes?: Record<string, ColumnViewMode> | Set<string>
): void {
  if (!m.tables.length) return;

  const preds = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  const succs = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  const dataFlowPreds = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  m.edges.forEach(e => {
    if (e.fromNode === e.toNode) return;
    preds.get(e.toNode)?.add(e.fromNode);
    succs.get(e.fromNode)?.add(e.toNode);
    if (!isIntraLayerFkSibling(e, m.byId.get(e.fromNode), m.byId.get(e.toNode))) {
      dataFlowPreds.get(e.toNode)?.add(e.fromNode);
    }
  });

  const layerKeys = Object.keys(m.layers);
  const layerRankFallback = new Map(layerKeys.map((k, i) => [k, i]));
  const layerGroupOrder = new Map(layerKeys.map((k, i) => [k, i]));

  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  function computeRank(id: string): number {
    if (memo.has(id)) return memo.get(id)!;
    const t = m.byId.get(id);
    if (t && typeof t.rank === 'number' && t.rank >= 0) {
      memo.set(id, t.rank);
      return t.rank;
    }
    const tierFloor = getLayerTier(t?.layer);
    if (visiting.has(id)) return tierFloor ?? layerRankFallback.get(t?.layer || '') ?? 0;
    visiting.add(id);
    let r = 0;
    let hasPred = false;
    preds.get(id)?.forEach(pid => {
      hasPred = true;
      const pt = m.byId.get(pid);
      const pTier = getLayerTier(pt?.layer);
      const pRank = computeRank(pid);
      const isDataFlow = dataFlowPreds.get(id)?.has(pid);
      if (!isDataFlow && tierFloor !== null && pTier !== null && pt?.layer === t?.layer && pTier >= tierFloor) {
        r = Math.max(r, tierFloor);
      } else {
        r = Math.max(r, pRank + 1);
      }
    });
    visiting.delete(id);
    if (tierFloor !== null) {
      r = Math.max(r, tierFloor);
    } else if (!hasPred && t?.layer && layerRankFallback.has(t.layer)) {
      r = Math.max(r, layerRankFallback.get(t.layer)!);
    }
    memo.set(id, r);
    return r;
  }

  const byRank = new Map<number, TableNode[]>();
  m.tables.forEach(t => {
    const r = computeRank(t.id);
    t._rank = r;
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(t);
  });

  const sortedRanks = Array.from(byRank.keys()).sort((a, b) => a - b);
  for (let pass = 0; pass < 3; pass++) {
    sortedRanks.forEach((r, rIdx) => {
      const list = byRank.get(r)!;
      const uniqueLayers = new Set(list.map(n => n.layer));
      if (rIdx === 0 && uniqueLayers.size <= 1) return;
      const prevList = rIdx > 0 ? byRank.get(sortedRanks[rIdx - 1]) || [] : [];
      const prevPos = new Map(prevList.map((n, i) => [n.id, i]));
      list.sort((a, b) => {
        if (rIdx === 0) {
          if (uniqueLayers.size > 1) {
            const la = layerGroupOrder.get(a.layer) ?? 99;
            const lb = layerGroupOrder.get(b.layer) ?? 99;
            if (la !== lb) return la - lb;
          }
          return a.name.localeCompare(b.name);
        }
        const avg = (node: TableNode) => {
          const arr = Array.from(preds.get(node.id) || [])
            .filter(p => prevPos.has(p))
            .map(p => prevPos.get(p)!);
          return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 1e6;
        };
        const diff = avg(a) - avg(b);
        if (Math.abs(diff) > 0.01) return diff;
        if (uniqueLayers.size > 1) {
          const la = layerGroupOrder.get(a.layer) ?? 99;
          const lb = layerGroupOrder.get(b.layer) ?? 99;
          if (la !== lb) return la - lb;
        }
        return a.name.localeCompare(b.name);
      });
    });
  }

  sortedRanks.forEach((r, colIdx) => {
    const x = 40 + colIdx * COL_GAP;
    let y = 40;
    byRank.get(r)!.forEach(t => {
      if (!forceAll && t._manual) return;
      t.x = x;
      t.y = y;
      t._manual = false;
      const mode: ColumnViewMode =
        colModes instanceof Set
          ? colModes.has(t.id)
            ? 'all'
            : 'collapsed'
          : (colModes?.[t.id] ?? 'collapsed');
      y += estimateNodeHeight(t, mode) + ROW_GAP;
    });
  });
}

/**
 * Compute a compact, vertically-centered left-to-right flow layout for an isolated
 * focus/search lineage subgraph without mutating the full diagram's saved coordinates.
 */
export function computeFocusedFlowPositions(
  visibleTables: TableNode[],
  edges: LineageEdge[],
  highlightState: HighlightState,
  colModes?: Record<string, ColumnViewMode>
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  if (!visibleTables.length) return pos;

  const visibleIds = new Set(visibleTables.map(t => t.id));
  const preds = new Map<string, Set<string>>(visibleTables.map(t => [t.id, new Set()]));
  const hasActiveEdgeFilter =
    highlightState.upEdges.size > 0 || highlightState.downEdges.size > 0;

  edges.forEach((ed, idx) => {
    if (ed.fromNode === ed.toNode) return;
    if (!visibleIds.has(ed.fromNode) || !visibleIds.has(ed.toNode)) return;
    if (
      hasActiveEdgeFilter &&
      !highlightState.upEdges.has(idx) &&
      !highlightState.downEdges.has(idx)
    ) {
      return;
    }
    preds.get(ed.toNode)?.add(ed.fromNode);
  });

  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  function getRank(id: string): number {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let r = 0;
    preds.get(id)?.forEach(pid => {
      r = Math.max(r, getRank(pid) + 1);
    });
    visiting.delete(id);
    memo.set(id, r);
    return r;
  }

  const byRank = new Map<number, TableNode[]>();
  visibleTables.forEach(t => {
    const r = getRank(t.id);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r)!.push(t);
  });

  const sortedRanks = Array.from(byRank.keys()).sort((a, b) => a - b);
  sortedRanks.forEach((r, rIdx) => {
    const list = byRank.get(r)!;
    if (rIdx === 0) {
      list.sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || a.name.localeCompare(b.name));
      return;
    }
    const prevPos = new Map(byRank.get(sortedRanks[rIdx - 1])!.map((n, i) => [n.id, i]));
    list.sort((a, b) => {
      const avg = (node: TableNode) => {
        const arr = Array.from(preds.get(node.id) || [])
          .filter(p => prevPos.has(p))
          .map(p => prevPos.get(p)!);
        return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 1e6;
      };
      const diff = avg(a) - avg(b);
      return Math.abs(diff) > 0.01 ? diff : (a.y ?? 0) - (b.y ?? 0) || a.name.localeCompare(b.name);
    });
  });

  const estH = (t: TableNode) => {
    const mode = colModes?.[t.id] ?? 'collapsed';
    const base = estimateNodeHeight(t, mode);
    if (mode !== 'collapsed') return base;
    const revealed = t.cols.filter(
      c =>
        highlightState.activeCols.has(`${t.id}::${c.name}`) ||
        highlightState.upKeys.has(`${t.id}::${c.name}`) ||
        highlightState.downKeys.has(`${t.id}::${c.name}`)
    ).length;
    return revealed > 0 ? base + revealed * 28 + 10 : base;
  };

  const colHeights = new Map<number, number>();
  let maxColHeight = 0;
  sortedRanks.forEach(r => {
    const list = byRank.get(r)!;
    let h = 0;
    list.forEach((t, idx) => {
      h += estH(t);
      if (idx < list.length - 1) h += ROW_GAP;
    });
    colHeights.set(r, h);
    if (h > maxColHeight) maxColHeight = h;
  });

  sortedRanks.forEach((r, colIdx) => {
    const x = 40 + colIdx * COL_GAP;
    let y = 40 + Math.max(0, (maxColHeight - (colHeights.get(r) || 0)) / 2);
    byRank.get(r)!.forEach(t => {
      pos.set(t.id, { x, y });
      y += estH(t) + ROW_GAP;
    });
  });

  return pos;
}
