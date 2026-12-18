import type {
  DiffState,
  HighlightState,
  ImpactSummary,
  ImpactTerminal,
  LineageEdge,
  LineageModel,
  TableNode
} from '../types';

interface EdgeAdjacencyIndex {
  outByNode: Map<string, number[]>;
  inByNode: Map<string, number[]>;
  outByCol: Map<string, number[]>;
  inByCol: Map<string, number[]>;
}

const adjCache = new WeakMap<LineageEdge[], EdgeAdjacencyIndex>();

function getAdjacencyIndex(edges: LineageEdge[]): EdgeAdjacencyIndex {
  const cached = adjCache.get(edges);
  if (cached) return cached;

  const outByNode = new Map<string, number[]>();
  const inByNode = new Map<string, number[]>();
  const outByCol = new Map<string, number[]>();
  const inByCol = new Map<string, number[]>();

  const pushMap = (map: Map<string, number[]>, key: string, idx: number) => {
    const arr = map.get(key);
    if (arr) arr.push(idx);
    else map.set(key, [idx]);
  };

  for (let idx = 0; idx < edges.length; idx++) {
    const ed = edges[idx];
    pushMap(outByNode, ed.fromNode, idx);
    pushMap(inByNode, ed.toNode, idx);
    pushMap(outByCol, `${ed.fromNode}::${ed.fromCol}`, idx);
    pushMap(inByCol, `${ed.toNode}::${ed.toCol}`, idx);
  }

  const built = { outByNode, inByNode, outByCol, inByCol };
  adjCache.set(edges, built);
  return built;
}

export interface LineageEndpoint {
  node: string;
  column?: string;
}

// Overview lists connected roots and outputs. Selections list direct, unique neighbors.
export function getLineageEndpoints(
  edges: LineageEdge[], node: string | null, column?: string, edgeIndex?: number | null
): { up: LineageEndpoint[]; down: LineageEndpoint[] } {
  if (edgeIndex != null) {
    const edge = edges[edgeIndex];
    if (!edge) return { up: [], down: [] };
    return {
      up: [{ node: edge.fromNode, column: edge.fromCol }],
      down: [{ node: edge.toNode, column: edge.toCol }]
    };
  }

  const { outByNode, inByNode, outByCol, inByCol } = getAdjacencyIndex(edges);
  if (!node) {
    return {
      up: [...outByNode.keys()].filter(id => !inByNode.has(id)).map(node => ({ node })),
      down: [...inByNode.keys()].filter(id => !outByNode.has(id)).map(node => ({ node }))
    };
  }

  const key = column ? `${node}::${column}` : node;
  const incoming = (column ? inByCol : inByNode).get(key) || [];
  const outgoing = (column ? outByCol : outByNode).get(key) || [];
  const up = new Map<string, LineageEndpoint>();
  const down = new Map<string, LineageEndpoint>();
  for (const i of incoming) {
    const { fromNode, fromCol } = edges[i];
    if (column || fromNode !== node) {
      up.set(column ? `${fromNode}::${fromCol}` : fromNode, { node: fromNode, column: column && fromCol });
    }
  }
  for (const i of outgoing) {
    const { toNode, toCol } = edges[i];
    if (column || toNode !== node) {
      down.set(column ? `${toNode}::${toCol}` : toNode, { node: toNode, column: column && toCol });
    }
  }
  return { up: [...up.values()], down: [...down.values()] };
}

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
  return traceTables(model, [focusId], limit, hiddenLayers);
}

// With multiple search matches, visit each adjacency list once per direction.
// Starting all matches at depth zero preserves the closest match's hop limit.
function traceTables(
  model: LineageModel,
  ids: string[],
  limit: number,
  hiddenLayers: Set<string>
): NodeGraphResult {
  const { outByNode, inByNode } = getAdjacencyIndex(model.edges);
  const upNodes = new Set<string>();
  const downNodes = new Set<string>();
  const upEdges = new Set<number>();
  const downEdges = new Set<number>();
  const activeCols = new Set<string>();

  const qUp: Array<{ id: string; depth: number }> = ids.map(id => ({ id, depth: 0 }));
  const seenUp = new Set(ids);
  let upHead = 0;
  while (upHead < qUp.length) {
    const { id: cur, depth } = qUp[upHead++];
    if (depth >= limit) continue;
    const incoming = inByNode.get(cur);
    if (!incoming) continue;
    for (let i = 0; i < incoming.length; i++) {
      const idx = incoming[i];
      const ed = model.edges[idx];
      const ft = model.byId.get(ed.fromNode);
      if (!ft || hiddenLayers.has(ft.layer)) continue;
      upEdges.add(idx);
      activeCols.add(`${ed.fromNode}::${ed.fromCol}`);
      activeCols.add(`${ed.toNode}::${ed.toCol}`);
      if (!seenUp.has(ed.fromNode)) {
        seenUp.add(ed.fromNode);
        upNodes.add(ed.fromNode);
        qUp.push({ id: ed.fromNode, depth: depth + 1 });
      }
    }
  }

  const qDown: Array<{ id: string; depth: number }> = ids.map(id => ({ id, depth: 0 }));
  const seenDown = new Set(ids);
  let downHead = 0;
  while (downHead < qDown.length) {
    const { id: cur, depth } = qDown[downHead++];
    if (depth >= limit) continue;
    const outgoing = outByNode.get(cur);
    if (!outgoing) continue;
    for (let i = 0; i < outgoing.length; i++) {
      const idx = outgoing[i];
      const ed = model.edges[idx];
      const tt = model.byId.get(ed.toNode);
      if (!tt || hiddenLayers.has(tt.layer)) continue;
      downEdges.add(idx);
      activeCols.add(`${ed.fromNode}::${ed.fromCol}`);
      activeCols.add(`${ed.toNode}::${ed.toCol}`);
      if (!seenDown.has(ed.toNode)) {
        seenDown.add(ed.toNode);
        downNodes.add(ed.toNode);
        qDown.push({ id: ed.toNode, depth: depth + 1 });
      }
    }
  }

  const nodes = new Set<string>([...ids, ...upNodes, ...downNodes]);
  return { nodes, upNodes, downNodes, upEdges, downEdges, activeCols };
}

export function getColGraph(
  model: LineageModel,
  nodeId: string,
  colName: string,
  limit = Infinity,
  hiddenLayers: Set<string> = new Set()
): ColGraphResult {
  return traceColumns(model, [{ nodeId, colName }], limit, hiddenLayers);
}

function traceColumns(
  model: LineageModel,
  matches: Array<{ nodeId: string; colName: string }>,
  limit: number,
  hiddenLayers: Set<string>
): ColGraphResult {
  const { outByCol, inByCol } = getAdjacencyIndex(model.edges);
  const startKeys = matches.map(m => `${m.nodeId}::${m.colName}`);
  const seeds = matches.map(m => ({ n: m.nodeId, c: m.colName, depth: 0 }));
  const upKeys = new Set<string>();
  const downKeys = new Set<string>();
  const upEdges = new Set<number>();
  const downEdges = new Set<number>();
  const nodes = new Set(matches.map(m => m.nodeId));

  const qUp = seeds.slice();
  const seenUp = new Set(startKeys);
  let upHead = 0;
  while (upHead < qUp.length) {
    const { n, c, depth } = qUp[upHead++];
    if (depth >= limit) continue;
    const incoming = inByCol.get(`${n}::${c}`);
    if (!incoming) continue;
    for (let i = 0; i < incoming.length; i++) {
      const idx = incoming[i];
      const ed = model.edges[idx];
      const ft = model.byId.get(ed.fromNode);
      if (!ft || hiddenLayers.has(ft.layer)) continue;
      upEdges.add(idx);
      const fk = `${ed.fromNode}::${ed.fromCol}`;
      upKeys.add(fk);
      nodes.add(ed.fromNode);
      if (!seenUp.has(fk)) {
        seenUp.add(fk);
        qUp.push({ n: ed.fromNode, c: ed.fromCol, depth: depth + 1 });
      }
    }
  }

  const qDown = seeds.slice();
  const seenDown = new Set(startKeys);
  let downHead = 0;
  while (downHead < qDown.length) {
    const { n, c, depth } = qDown[downHead++];
    if (depth >= limit) continue;
    const outgoing = outByCol.get(`${n}::${c}`);
    if (!outgoing) continue;
    for (let i = 0; i < outgoing.length; i++) {
      const idx = outgoing[i];
      const ed = model.edges[idx];
      const tt = model.byId.get(ed.toNode);
      if (!tt || hiddenLayers.has(tt.layer)) continue;
      downEdges.add(idx);
      const tk = `${ed.toNode}::${ed.toCol}`;
      downKeys.add(tk);
      nodes.add(ed.toNode);
      if (!seenDown.has(tk)) {
        seenDown.add(tk);
        qDown.push({ n: ed.toNode, c: ed.toCol, depth: depth + 1 });
      }
    }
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

  const q = searchQuery.trim().toLowerCase();
  const focusNode = selectedNodeId || (q ? null : hoveredNodeId);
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

    if (matchedColPairs.length) {
      const g = traceColumns(model, matchedColPairs, maxHops, hiddenLayers);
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
    }

    if (matchedTableIds.length) {
      const g = traceTables(model, matchedTableIds, maxHops, hiddenLayers);
      g.nodes.forEach(nid => matchedNodes.add(nid));
      g.upEdges.forEach(idx => upEdges.add(idx));
      g.downEdges.forEach(idx => downEdges.add(idx));
      g.activeCols.forEach(k => activeCols.add(k));
    }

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
  const { outByNode, outByCol } = getAdjacencyIndex(model.edges);
  if (!colName) {
    const g = getNodeGraph(model, nodeId, Infinity);
    const terminals = Array.from(g.downNodes).filter(id => {
      const t = model.byId.get(id);
      return t && (!outByNode.has(id) || t.layer === 'final');
    });
    return { tableCount: g.downNodes.size, colCount: g.activeCols.size, terminals };
  }

  const startKey = `${nodeId}::${colName}`;
  const q: Array<{ n: string; c: string; depth: number }> = [{ n: nodeId, c: colName, depth: 0 }];
  const seen = new Map<string, number>([[startKey, 0]]);
  const affectedTables = new Set<string>();
  let maxDepth = 0;
  let head = 0;

  while (head < q.length) {
    const { n, c, depth } = q[head++];
    const outgoing = outByCol.get(`${n}::${c}`);
    if (!outgoing) continue;
    for (let i = 0; i < outgoing.length; i++) {
      const ed = model.edges[outgoing[i]];
      const tk = `${ed.toNode}::${ed.toCol}`;
      const nd = depth + 1;
      maxDepth = Math.max(maxDepth, nd);
      affectedTables.add(ed.toNode);
      if (!seen.has(tk)) {
        seen.set(tk, nd);
        q.push({ n: ed.toNode, c: ed.toCol, depth: nd });
      }
    }
  }

  seen.delete(startKey);
  const terminals: ImpactTerminal[] = [];
  seen.forEach((depth, key) => {
    const idx = key.indexOf('::');
    const n = key.slice(0, idx);
    const c = key.slice(idx + 2);
    const hasOut = outByCol.has(key);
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
  const changes: DiffState['changes'] = [];
  function details<T>(original: T, currentValue: T, fields: (keyof T)[]) {
    const display = (v: unknown) => v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return fields.filter(key => display(original[key]) !== display(currentValue[key]))
      .map(key => ({ field: String(key), before: display(original[key]), after: display(currentValue[key]) }));
  }
  function record(node: string, status: 'Added' | 'Removed' | 'Modified', column?: string, fields?: DiffState['changes'][number]['details']) {
    changes.push({ node, column, status, details: fields, kind: column ? 'Column' : 'Table', label: column ? node + '.' + column : node });
  }

  mergedTables.forEach(t => {
    const bt = baseById.get(t.id);
    if (!bt) {
      addedNodes.add(t.id);
      record(t.id, 'Added');
      t.cols.forEach(c => addedCols.add(`${t.id}::${c.name}`));
    } else {
      const baseCols = new Map(bt.cols.map(c => [c.name, c]));
      const cColSet = new Set(t.cols.map(c => c.name));
      let changed = false;
      t.cols.forEach(c => {
        const original = baseCols.get(c.name);
        if (!original) {
          record(t.id, 'Added', c.name);
          addedCols.add(`${t.id}::${c.name}`);
          changed = true;
        } else if (JSON.stringify(original) !== JSON.stringify(c)) {
          const fields = details(original, c, ['dataType', 'note', 'nullable', 'isPk', 'isFk', 'tags']);
          if (fields.length) {
            record(t.id, 'Modified', c.name, fields);
            changed = true;
          }
        }
      });
      bt.cols.forEach(bc => {
        if (!cColSet.has(bc.name)) {
          record(t.id, 'Removed', bc.name);
          removedCols.add(`${t.id}::${bc.name}`);
          t.cols.push({ ...bc });
          changed = true;
        }
      });
      const fields = details(bt, t, ['name', 'layer', 'schema', 'owner', 'notes', 'meaning', 'platform', 'materialization', 'tags', 'meta']);
      if (fields.length) {
        record(t.id, 'Modified', undefined, fields);
        changed = true;
      }
      if (changed) changedNodes.add(t.id);
    }
  });

  baseline.tables.forEach(bt => {
    if (!curById.has(bt.id)) {
      removedNodes.add(bt.id);
      record(bt.id, 'Removed');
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
  const baseEdges = new Map(baseline.edges.map(e => [edgeKey(e), e]));
  function recordConnection(e: LineageEdge, status: 'Added' | 'Removed' | 'Modified', original?: LineageEdge) {
    const from = [e.fromNode, e.fromCol].filter(Boolean).join('.');
    const to = [e.toNode, e.toCol].filter(Boolean).join('.');
    changes.push({ kind: 'Connection', status, label: from + ' → ' + to, node: e.toNode, column: e.toCol || undefined,
      details: original ? details(original, e, ['note', 'dotted']) : undefined });
  }
  mergedEdges.forEach(e => {
    const k = edgeKey(e);
    const original = baseEdges.get(k);
    if (!original) {
      addedEdges.add(k);
      recordConnection(e, 'Added');
    } else if (original.note !== e.note || original.dotted !== e.dotted) {
      recordConnection(e, 'Modified', original);
    }
  });
  baseline.edges.forEach(be => {
    const k = edgeKey(be);
    if (!curEdgeKeys.has(k)) {
      removedEdges.add(k);
      recordConnection(be, 'Removed');
      mergedEdges.push({ ...be, idx: mergedEdges.length });
    }
  });

  return {
    baselineTitle: baseline.title || 'Baseline',
    baseline,
    changes,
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
