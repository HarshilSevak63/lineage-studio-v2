import { COL_GAP, getLayerTier, ROW_GAP } from '../layers';
import type { ColumnViewMode, LineageModel, TableNode } from '../types';

export function getKeyColumns<T extends { isPk?: boolean; isFk?: boolean }>(cols: T[]): T[] {
  return cols.filter(c => c.isPk || c.isFk);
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

export function autoLayout(
  m: LineageModel,
  forceAll = false,
  colModes?: Record<string, ColumnViewMode> | Set<string>
): void {
  if (!m.tables.length) return;

  const preds = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  const succs = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  const solidPreds = new Map<string, Set<string>>(m.tables.map(t => [t.id, new Set()]));
  m.edges.forEach(e => {
    if (e.fromNode === e.toNode) return;
    preds.get(e.toNode)?.add(e.fromNode);
    succs.get(e.fromNode)?.add(e.toNode);
    if (!e.dotted) solidPreds.get(e.toNode)?.add(e.fromNode);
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
      const isViewChain = t?.materialization === 'VIEW' && solidPreds.get(id)?.has(pid);
      if (!isViewChain && tierFloor !== null && pTier !== null && pt?.layer === t?.layer && pTier >= tierFloor) {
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
        if (uniqueLayers.size > 1) {
          const la = layerGroupOrder.get(a.layer) ?? 99;
          const lb = layerGroupOrder.get(b.layer) ?? 99;
          if (la !== lb) return la - lb;
        }
        if (rIdx === 0) return a.name.localeCompare(b.name);
        const avg = (node: TableNode) => {
          const arr = Array.from(preds.get(node.id) || [])
            .filter(p => prevPos.has(p))
            .map(p => prevPos.get(p)!);
          return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 1e6;
        };
        const diff = avg(a) - avg(b);
        return Math.abs(diff) > 0.01 ? diff : a.name.localeCompare(b.name);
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
