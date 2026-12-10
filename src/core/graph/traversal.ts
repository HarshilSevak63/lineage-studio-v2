import type {
  DiffState,
  HighlightState,
  ImpactSummary,
  ImpactTerminal,
  LineageModel,
  TableNode
} from '../types';

export interface NodeGraphResult {
  nodes: Set<string>;
  upNodes: Set<string>;
  downNodes: Set<string>;
  upEdges: Set<number>;
  downEdges: Set<number>;
  activeCols: Set<string>;
}

export interface ColGraphResult {
  nodes: Set<string>;
  upKeys: Set<string>;
  downKeys: Set<string>;
  upEdges: Set<number>;
  downEdges: Set<number>;
}

export function getNodeGraph(
  model: LineageModel,
  focusId: string,
  limit = Infinity,
  hiddenLayers: Set<string> = new Set()
): NodeGraphResult {
  const upNodes = new Set<string>();
  const downNodes = new Set<string>();
  const upEdges = new Set<number>();
  const downEdges = new Set<number>();
  const activeCols = new Set<string>();

  const qUp: Array<{ id: string; depth: number }> = [{ id: focusId, depth: 0 }];
  const seenUp = new Set<string>([focusId]);
  while (qUp.length) {
    const { id: cur, depth } = qUp.shift()!;
    if (depth >= limit) continue;
    model.edges.forEach((ed, idx) => {
      if (ed.toNode === cur) {
        const ft = model.byId.get(ed.fromNode);
        if (!ft || hiddenLayers.has(ft.layer)) return;
        upEdges.add(idx);
        activeCols.add(`${ed.fromNode}::${ed.fromCol}`);
        activeCols.add(`${ed.toNode}::${ed.toCol}`);
        if (!seenUp.has(ed.fromNode)) {
          seenUp.add(ed.fromNode);
          upNodes.add(ed.fromNode);
          qUp.push({ id: ed.fromNode, depth: depth + 1 });
        }
      }
    });
  }

  const qDown: Array<{ id: string; depth: number }> = [{ id: focusId, depth: 0 }];
  const seenDown = new Set<string>([focusId]);
  while (qDown.length) {
    const { id: cur, depth } = qDown.shift()!;
    if (depth >= limit) continue;
    model.edges.forEach((ed, idx) => {
      if (ed.fromNode === cur) {
        const tt = model.byId.get(ed.toNode);
        if (!tt || hiddenLayers.has(tt.layer)) return;
        downEdges.add(idx);
        activeCols.add(`${ed.fromNode}::${ed.fromCol}`);
        activeCols.add(`${ed.toNode}::${ed.toCol}`);
        if (!seenDown.has(ed.toNode)) {
          seenDown.add(ed.toNode);
          downNodes.add(ed.toNode);
          qDown.push({ id: ed.toNode, depth: depth + 1 });
        }
      }
    });
  }

  const nodes = new Set<string>([focusId, ...upNodes, ...downNodes]);
  return { nodes, upNodes, downNodes, upEdges, downEdges, activeCols };
}

export function getColGraph(
  model: LineageModel,
  nodeId: string,
  colName: string,
  limit = Infinity,
  hiddenLayers: Set<string> = new Set()
): ColGraphResult {
  const startKey = `${nodeId}::${colName}`;
  const upKeys = new Set<string>();
  const downKeys = new Set<string>();
  const upEdges = new Set<number>();
  const downEdges = new Set<number>();
  const nodes = new Set<string>([nodeId]);

  const qUp: Array<{ n: string; c: string; depth: number }> = [{ n: nodeId, c: colName, depth: 0 }];
  const seenUp = new Set<string>([startKey]);
  while (qUp.length) {
    const { n, c, depth } = qUp.shift()!;
    if (depth >= limit) continue;
    model.edges.forEach((ed, idx) => {
      if (ed.toNode === n && ed.toCol === c) {
        const ft = model.byId.get(ed.fromNode);
        if (!ft || hiddenLayers.has(ft.layer)) return;
        upEdges.add(idx);
        const fk = `${ed.fromNode}::${ed.fromCol}`;
        upKeys.add(fk);
        nodes.add(ed.fromNode);
        if (!seenUp.has(fk)) {
          seenUp.add(fk);
          qUp.push({ n: ed.fromNode, c: ed.fromCol, depth: depth + 1 });
        }
      }
    });
  }

  const qDown: Array<{ n: string; c: string; depth: number }> = [
    { n: nodeId, c: colName, depth: 0 }
  ];
  const seenDown = new Set<string>([startKey]);
  while (qDown.length) {
    const { n, c, depth } = qDown.shift()!;
    if (depth >= limit) continue;
    model.edges.forEach((ed, idx) => {
      if (ed.fromNode === n && ed.fromCol === c) {
        const tt = model.byId.get(ed.toNode);
        if (!tt || hiddenLayers.has(tt.layer)) return;
        downEdges.add(idx);
        const tk = `${ed.toNode}::${ed.toCol}`;
        downKeys.add(tk);
        nodes.add(ed.toNode);
        if (!seenDown.has(tk)) {
          seenDown.add(tk);
          qDown.push({ n: ed.toNode, c: ed.toCol, depth: depth + 1 });
        }
      }
    });
  }

  return { nodes, upKeys, downKeys, upEdges, downEdges };
}

export interface HighlightParams {
  selectedCol: { nodeId: string; colName: string } | null;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  searchQuery: string;
  hiddenLayers: Set<string>;
  maxHops: number;
}

export function computeHighlightState(
  model: LineageModel,
  params: HighlightParams
): HighlightState {
  const { selectedCol, selectedNodeId, hoveredNodeId, searchQuery, hiddenLayers, maxHops } = params;

  const filterVisible = (nodeSet: Set<string>): Set<string> => {
    if (!hiddenLayers.size) return nodeSet;
    const out = new Set<string>();
    nodeSet.forEach(id => {
      const tbl = model.byId.get(id);
      if (tbl && !hiddenLayers.has(tbl.layer)) out.add(id);
    });
    return out;
  };

  if (selectedCol) {
    const g = getColGraph(model, selectedCol.nodeId, selectedCol.colName, maxHops, hiddenLayers);
    const activeCols = new Set([
      `${selectedCol.nodeId}::${selectedCol.colName}`,
      ...g.upKeys,
      ...g.downKeys
    ]);
    return {
      mode: 'col',
      nodes: filterVisible(g.nodes),
      upNodes: new Set(),
      downNodes: new Set(),
      upEdges: g.upEdges,
      downEdges: g.downEdges,
      upKeys: g.upKeys,
      downKeys: g.downKeys,
      activeCols,
      focusNode: selectedCol.nodeId
    };
  }

  const focusNode = selectedNodeId || hoveredNodeId;
  if (focusNode && model.byId.has(focusNode)) {
    const g = getNodeGraph(model, focusNode, maxHops, hiddenLayers);
    return {
      mode: 'node',
      nodes: filterVisible(g.nodes),
      upNodes: filterVisible(g.upNodes),
      downNodes: filterVisible(g.downNodes),
      upEdges: g.upEdges,
      downEdges: g.downEdges,
      upKeys: new Set(),
      downKeys: new Set(),
      activeCols: g.activeCols,
      focusNode
    };
  }

  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const matchedNodes = new Set<string>();
    const activeCols = new Set<string>();
    const upKeys = new Set<string>();
    const downKeys = new Set<string>();
    const upEdges = new Set<number>();
    const downEdges = new Set<number>();
    const matchedTableIds: string[] = [];
    const matchedColPairs: Array<{ nodeId: string; colName: string }> = [];

    model.tables.forEach(t => {
      if (hiddenLayers.has(t.layer)) return;
      const tblMatch =
        t.name.toLowerCase().includes(q) ||
        t.schema.toLowerCase().includes(q) ||
        t.meaning.toLowerCase().includes(q);
      if (tblMatch) {
        matchedNodes.add(t.id);
        matchedTableIds.push(t.id);
      }
      t.cols.forEach(c => {
        if (c.name.toLowerCase().includes(q) || c.note.toLowerCase().includes(q)) {
          matchedNodes.add(t.id);
          activeCols.add(`${t.id}::${c.name}`);
          matchedColPairs.push({ nodeId: t.id, colName: c.name });
        }
      });
    });

    matchedColPairs.forEach(({ nodeId, colName }) => {
      const g = getColGraph(model, nodeId, colName, maxHops, hiddenLayers);
      g.nodes.forEach(id => matchedNodes.add(id));
      g.upKeys.forEach(k => {
        upKeys.add(k);
        activeCols.add(k);
      });
      g.downKeys.forEach(k => {
        downKeys.add(k);
        activeCols.add(k);
      });
      g.upEdges.forEach(idx => upEdges.add(idx));
      g.downEdges.forEach(idx => downEdges.add(idx));
    });

    matchedTableIds.forEach(id => {
      const g = getNodeGraph(model, id, maxHops, hiddenLayers);
      g.nodes.forEach(nid => matchedNodes.add(nid));
      g.upEdges.forEach(idx => upEdges.add(idx));
      g.downEdges.forEach(idx => downEdges.add(idx));
      g.activeCols.forEach(k => activeCols.add(k));
    });

    return {
      mode: 'search',
      nodes: filterVisible(matchedNodes),
      upNodes: new Set(),
      downNodes: new Set(),
      upEdges,
      downEdges,
      upKeys,
      downKeys,
      activeCols,
      focusNode: matchedTableIds.length === 1 && matchedColPairs.length === 0 ? matchedTableIds[0] : null
    };
  }

  if (hiddenLayers.size) {
    const vis = new Set(model.tables.filter(t => !hiddenLayers.has(t.layer)).map(t => t.id));
    return {
      mode: 'filter',
      nodes: vis,
      upNodes: new Set(),
      downNodes: new Set(),
      upEdges: new Set(),
      downEdges: new Set(),
      upKeys: new Set(),
      downKeys: new Set(),
      activeCols: new Set(),
      focusNode: null
    };
  }

  return {
    mode: 'all',
    nodes: new Set(model.tables.map(t => t.id)),
    upNodes: new Set(),
    downNodes: new Set(),
    upEdges: new Set(),
    downEdges: new Set(),
    upKeys: new Set(),
    downKeys: new Set(),
    activeCols: new Set(),
    focusNode: null
  };
}

export function getDownstreamImpact(
  model: LineageModel,
  nodeId: string,
  colName: string | null = null
): ImpactSummary {
  if (!colName) {
    const g = getNodeGraph(model, nodeId, Infinity);
    const terminals = Array.from(g.downNodes).filter(id => {
      const t = model.byId.get(id);
      return t && (!model.edges.some(e => e.fromNode === id) || t.layer === 'final');
    });
    return { tableCount: g.downNodes.size, colCount: g.activeCols.size, terminals };
  }

  const startKey = `${nodeId}::${colName}`;
  const q: Array<{ n: string; c: string; depth: number }> = [{ n: nodeId, c: colName, depth: 0 }];
  const seen = new Map<string, number>([[startKey, 0]]);
  const affectedTables = new Set<string>();
  let maxDepth = 0;

  while (q.length) {
    const { n, c, depth } = q.shift()!;
    model.edges.forEach(ed => {
      if (ed.fromNode === n && ed.fromCol === c) {
        const tk = `${ed.toNode}::${ed.toCol}`;
        const nd = depth + 1;
        maxDepth = Math.max(maxDepth, nd);
        affectedTables.add(ed.toNode);
        if (!seen.has(tk)) {
          seen.set(tk, nd);
          q.push({ n: ed.toNode, c: ed.toCol, depth: nd });
        }
      }
    });
  }

  seen.delete(startKey);
  const terminals: ImpactTerminal[] = [];
  seen.forEach((depth, key) => {
    const idx = key.indexOf('::');
    const n = key.slice(0, idx);
    const c = key.slice(idx + 2);
    const hasOut = model.edges.some(e => e.fromNode === n && e.fromCol === c);
    const t = model.byId.get(n);
    if (!hasOut || t?.layer === 'final') {
      terminals.push({ nodeId: n, table: t ? t.name : n, col: c, depth });
    }
  });
  return { tableCount: affectedTables.size, colCount: seen.size, maxDepth, terminals };
}

export function computeModelDiff(current: LineageModel, baseline: LineageModel): DiffState {
  const mergedTables: TableNode[] = current.tables.map(t => ({
    ...t,
    cols: t.cols.map(c => ({ ...c }))
  }));
  const mergedEdges = current.edges.map(e => ({ ...e }));
  const mergedLayers = { ...current.layers };
  const mergedById = new Map<string, TableNode>(mergedTables.map(t => [t.id, t]));

  const curById = new Map(current.tables.map(t => [t.id, t]));
  const baseById = new Map(baseline.tables.map(t => [t.id, t]));
  const addedNodes = new Set<string>();
  const removedNodes = new Set<string>();
  const changedNodes = new Set<string>();
  const addedCols = new Set<string>();
  const removedCols = new Set<string>();
  const addedEdges = new Set<string>();
  const removedEdges = new Set<string>();

  mergedTables.forEach(t => {
    const bt = baseById.get(t.id);
    if (!bt) {
      addedNodes.add(t.id);
      t.cols.forEach(c => addedCols.add(`${t.id}::${c.name}`));
    } else {
      const bColSet = new Set(bt.cols.map(c => c.name));
      const cColSet = new Set(t.cols.map(c => c.name));
      let changed = false;
      t.cols.forEach(c => {
        if (!bColSet.has(c.name)) {
          addedCols.add(`${t.id}::${c.name}`);
          changed = true;
        }
      });
      bt.cols.forEach(bc => {
        if (!cColSet.has(bc.name)) {
          removedCols.add(`${t.id}::${bc.name}`);
          t.cols.push({ ...bc });
          changed = true;
        }
      });
      if (changed || t.name !== bt.name || t.layer !== bt.layer) changedNodes.add(t.id);
    }
  });

  baseline.tables.forEach(bt => {
    if (!curById.has(bt.id)) {
      removedNodes.add(bt.id);
      const clone: TableNode = { ...bt, cols: bt.cols.map(c => ({ ...c })), _manual: false };
      bt.cols.forEach(c => removedCols.add(`${bt.id}::${c.name}`));
      mergedTables.push(clone);
      mergedById.set(bt.id, clone);
      if (!mergedLayers[bt.layer]) {
        mergedLayers[bt.layer] = baseline.layers[bt.layer] || {
          label: bt.layer,
          color: '#71717a'
        };
      }
    }
  });

  const edgeKey = (e: { fromNode: string; fromCol: string; toNode: string; toCol: string }) =>
    `${e.fromNode}.${e.fromCol}->${e.toNode}.${e.toCol}`;
  const curEdgeKeys = new Set(mergedEdges.map(edgeKey));
  const baseEdgeKeys = new Set(baseline.edges.map(edgeKey));
  mergedEdges.forEach(e => {
    const k = edgeKey(e);
    if (!baseEdgeKeys.has(k)) addedEdges.add(k);
  });
  baseline.edges.forEach(be => {
    const k = edgeKey(be);
    if (!curEdgeKeys.has(k)) {
      removedEdges.add(k);
      mergedEdges.push({ ...be, idx: mergedEdges.length });
    }
  });

  return {
    baselineTitle: baseline.title || 'Baseline',
    addedNodes,
    removedNodes,
    changedNodes,
    addedCols,
    removedCols,
    addedEdges,
    removedEdges,
    mergedModel: {
      title: current.title,
      description: current.description,
      layers: mergedLayers,
      tables: mergedTables,
      edges: mergedEdges,
      byId: mergedById,
      skippedEdges: 0
    }
  };
}
