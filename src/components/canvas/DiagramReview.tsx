import { useMemo, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, MarkerType, Position, type Node, type Edge } from '@xyflow/react';
import { getColGraph, getNodeGraph, type DiffState, type LineageChange, type LineageModel, type TableNode } from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

function openTable(node: string, column?: string) {
  useLineageStore.setState(s => ({
    selectedNodeId: node, selectedCol: column ? { nodeId: node, colName: column } : null,
    selectedEdgeIdx: null, hoveredNodeId: null, tablePath: null, searchQuery: '',
    hiddenLayers: new Set(), hiddenNodes: new Set(), progressiveEnabled: false,
    hideUnrelated: true, maxHops: Infinity, drawerOpen: true, viewportFitNonce: s.viewportFitNonce + 1
  }));
}

type Group = { label: string; members: TableNode[]; outgoing: Map<string, number>; internal: number };

function groupTables(model: LineageModel, by: 'schema' | 'layer') {
  const groups = new Map<string, Group>();
  const key = (t: TableNode) => t[by];
  for (const table of model.tables) {
    const id = key(table);
    let group = groups.get(id);
    if (!group) {
      const label = by === 'layer' ? model.layers[id]?.label || id : id || 'No schema';
      group = { label, members: [], outgoing: new Map(), internal: 0 };
      groups.set(id, group);
    }
    group.members.push(table);
  }
  for (const edge of model.edges) {
    const from = model.byId.get(edge.fromNode);
    const to = model.byId.get(edge.toNode);
    if (!from || !to) continue;
    const group = groups.get(key(from))!;
    const target = key(to);
    if (key(from) === target) group.internal++;
    else group.outgoing.set(target, (group.outgoing.get(target) || 0) + 1);
  }
  return groups;
}

export function GroupOverview({ model, close }: { model: LineageModel; close: () => void }) {
  const [by, setBy] = useState<'schema' | 'layer'>('schema');
  const groups = useMemo(() => groupTables(model, by), [model, by]);
  const [expanded, setExpanded] = useState(new Set<string>());
  function toggle(id: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return <section className="diagram-review" aria-label="Grouped lineage">
    <div className="review-heading"><h2>Grouped lineage</h2><button onClick={close}>Back to canvas</button></div>
    <div className="review-tools"><label>Group by <select value={by} onChange={e => {
      setBy(e.target.value as typeof by);
      setExpanded(new Set());
    }}><option value="schema">Schema</option><option value="layer">Layer</option></select></label>
      <span>{groups.size} {groups.size === 1 ? 'group' : 'groups'} · {model.tables.length} tables</span></div>
    <GroupDiagram model={model} groups={groups} expanded={expanded} toggle={toggle}
      inspect={id => { openTable(id); close(); }} />
    <div className="group-grid">{Array.from(groups, ([id, group]) => <article key={id}>
      <button className="group-toggle" aria-expanded={expanded.has(id)} onClick={() => toggle(id)}>
        <strong>{group.label}</strong><span>{group.members.length} tables {expanded.has(id) ? '▴' : '▾'}</span>
      </button>
      <div className="group-links">{group.internal > 0 && <p>{group.internal} internal mappings</p>}
        {Array.from(group.outgoing, ([to, count]) => <p key={to}>→ {groups.get(to)?.label} · {count} mappings</p>)}
        {!group.outgoing.size && <p>No outgoing group connections</p>}</div>
      {expanded.has(id) && <ul>{group.members.map(t => <li key={t.id}>
        <button onClick={() => { openTable(t.id); close(); }}>{t.name}{t.name !== t.id && <small> {t.id}</small>}</button>
      </li>)}</ul>}
    </article>)}</div>
  </section>;
}

function GroupDiagram({ model, groups, expanded, toggle, inspect }: {
  model: LineageModel; groups: Map<string, Group>; expanded: Set<string>;
  toggle: (id: string) => void; inspect: (id: string) => void;
}) {
  const graph = useMemo(() => {
    const nodes: Node[] = [];
    const representatives = new Map<string, string>();
    let x = 0;
    function add(id: string, label: string, y: number, group: boolean, offset = 0) {
      nodes.push({ id, data: { label }, position: { x: x + offset, y }, sourcePosition: Position.Right,
        initialWidth: 186, initialHeight: 44,
        targetPosition: Position.Left, className: group ? 'schema-node' : 'member-node' });
    }
    for (const [key, group] of groups) {
      const id = 'group:' + key;
      add(id, group.label + ' · ' + group.members.length, 0, true);
      const open = expanded.has(key);
      const rows = Math.max(1, Math.ceil(Math.sqrt(group.members.length * 3)));
      group.members.forEach((t, i) => {
        representatives.set(t.id, open ? 'table:' + t.id : id);
        if (open) add('table:' + t.id, t.name, 72 + (i % rows) * 60, false, Math.floor(i / rows) * 215);
      });
      x += 260 + (open ? Math.floor((group.members.length - 1) / rows) * 215 : 0);
    }
    const edges = new Map<string, Edge>();
    for (const e of model.edges) {
      const source = representatives.get(e.fromNode);
      const target = representatives.get(e.toNode);
      if (!source || !target || source === target) continue;
      const id = JSON.stringify([source, target]);
      const existing = edges.get(id);
      if (existing) existing.label = Number(existing.label) + 1;
      else edges.set(id, { id, source, target, label: 1, markerEnd: { type: MarkerType.ArrowClosed } });
    }
    return { nodes, edges: [...edges.values()] };
  }, [model.edges, groups, expanded]);
  return <div className="group-diagram" aria-label="Grouped dependency diagram">
    <ReactFlowProvider key={JSON.stringify([Array.from(groups.keys()), Array.from(expanded)])}>
      <ReactFlow nodes={graph.nodes} edges={graph.edges} fitView minZoom={0.025} maxZoom={2.5}
        nodesDraggable={false} nodesConnectable={false} onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }} onNodeClick={(_, n) => n.id.startsWith('group:')
          ? toggle(n.id.slice(6)) : inspect(n.id.slice(6))}>
        <Background /><Controls showInteractive={false} />
      </ReactFlow>
    </ReactFlowProvider></div>;
}

function downstream(model: LineageModel, change: LineageChange) {
  const { node, column } = change;
  const table = model.byId.get(node);
  if (!table || (column && !table.cols.some(c => c.name === column))) return [];
  const ids = column
    ? new Set([...getColGraph(model, node, column).downEdges].map(i => model.edges[i].toNode))
    : getNodeGraph(model, node).downNodes;
  return [...ids].sort();
}

function Impact({ diff, current, change, close }: { diff: DiffState; current: LineageModel; change: LineageChange; close: () => void }) {
  const versions = useMemo(() => [
    { label: 'Baseline', ids: downstream(diff.baseline, change) },
    { label: 'Current', ids: downstream(current, change) }
  ], [diff, current, change]);
  return <div className="impact-review"><strong>{change.label}</strong>
    {change.details?.map(d => <p key={d.field}>{d.field} · {d.before} → {d.after}</p>)}
    <h3>Downstream of {[change.node, change.column].filter(Boolean).join('.')}</h3>
    {versions.map(v => <p key={v.label}><strong>{v.label} ({v.ids.length})</strong> {v.ids.join(', ') || 'No downstream tables'}</p>)}
    <button onClick={() => { openTable(change.node, change.column); close(); }}>Show on canvas</button></div>;
}

export function ComparisonReport({ diff, current, close }: { diff: DiffState; current: LineageModel; close: () => void }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(30);
  const [selected, setSelected] = useState<LineageChange | null>(null);
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return diff.changes.filter(c => (!status || c.status === status) && c.label.toLowerCase().includes(query));
  }, [diff, status, search]);
  function reset() { setSelected(null); setLimit(30); }
  return <section className="diagram-review" aria-label="Comparison report">
    <div className="review-heading"><h2>Comparison report</h2><button onClick={close}>Back to canvas</button></div>
    <p>{diff.baselineTitle} → {current.title}</p>
    <div className="review-tools"><input aria-label="Search changes" placeholder="Search tables or columns" value={search}
      onChange={e => {setSearch(e.target.value); reset();}} />
      <select aria-label="Change status" value={status} onChange={e => {setStatus(e.target.value); reset();}}>
        <option value="">All changes</option>{['Added','Removed','Modified'].map(s => <option key={s}>{s}</option>)}</select>
      <span>{matches.length} changes</span></div>
    {selected && <Impact diff={diff} current={current} change={selected} close={close} />}
    {!matches.length && <p>{diff.changes.length ? 'No matching changes.' : 'No lineage changes found.'}</p>}
    <div className="change-list">{matches.slice(0, limit).map((c, i) => <button key={i} aria-pressed={c === selected} onClick={() => setSelected(c)}>
      <span>{c.status} {c.kind.toLowerCase()}</span> {c.label}</button>)}</div>
    {matches.length > limit && <button onClick={() => setLimit(limit + 30)}>Show more changes</button>}
  </section>;
}
