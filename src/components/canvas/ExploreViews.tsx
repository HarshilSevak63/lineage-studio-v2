import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Route, X } from 'lucide-react';
import { useReactFlow, type Viewport } from '@xyflow/react';
import { autoLayout, type LineageModel } from '../../core';
import { indexTableLinks, tablePaths } from '../../core/graph/tablePaths';
import { useLineageStore } from '../../store/useLineageStore';

type Props = { model: LineageModel; onRestore: (viewport: Viewport) => void };
const button = 'inline-flex h-8 items-center justify-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-xs hover:border-[var(--accent)]';
function snapshot(name: string, viewport: Viewport) {
  const s = useLineageStore.getState();
  return { name, viewport, path: s.tablePath, column: s.selectedCol, node: s.selectedNodeId, edge: s.selectedEdgeIdx,
    drawer: s.drawerOpen, search: s.searchQuery, layers: [...s.hiddenLayers], hidden: [...s.hiddenNodes],
    focus: s.hideUnrelated, depth: Number.isFinite(s.maxHops) ? s.maxHops : null, modes: s.nodeColModes,
    progressive: s.progressiveEnabled, tier: s.revealedMaxTier, minimap: s.minimapCollapsed, editor: s.editorOpen };
}
type Saved = ReturnType<typeof snapshot>;

export function ExploreViews({ model, onRestore }: Props) {
  const [panel, setPanel] = useState<'path' | 'views' | null>(null);
  const path = useLineageStore(s => s.tablePath);
  const close = () => setPanel(null);
  return <>
    <button className={button} aria-label="Find path" title="Find path" aria-expanded={panel === 'path'}
      onClick={() => setPanel(panel === 'path' ? null : 'path')}><Route size={15} /><span className="hidden lg:inline">Find path</span></button>
    <button className={button} aria-label="Saved views" title="Saved views" aria-expanded={panel === 'views'}
      onClick={() => setPanel(panel === 'views' ? null : 'views')}><Bookmark size={15} /><span className="hidden lg:inline">Saved views</span></button>
    {panel && <section className="explore-panel" aria-label={panel === 'path' ? 'Table path finder' : 'View bookmarks'}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <header className="flex items-center justify-between"><strong>{panel === 'path' ? 'Find a table path' : 'Saved views'}</strong>
        <button aria-label="Close panel" onClick={close}><X size={16} /></button></header>
      {panel === 'path' ? <PathFinder model={model} path={path} /> : <Bookmarks model={model} onRestore={onRestore} />}
    </section>}
  </>;
}

function PathFinder({ model, path }: { model: LineageModel; path: string[] | null }) {
  const [from, setFrom] = useState(path?.[0] ?? '');
  const [to, setTo] = useState(path?.at(-1) ?? '');
  const [message, setMessage] = useState('');
  const links = useMemo(() => indexTableLinks(model.edges), [model.edges]);
  const tables = useMemo(() => [...model.tables].sort((a,b) => a.name.localeCompare(b.name)), [model.tables]);
  function find(alternate = false) {
    if (!model.byId.has(from) || !model.byId.has(to)) { setMessage('Choose a source and destination from this diagram.'); return; }
    const routes = tablePaths(links, from, to, alternate ? 5 : 1);
    const current = routes.findIndex(p => JSON.stringify(p) === JSON.stringify(path));
    const next = routes[alternate ? (current + 1) % routes.length : 0];
    if (!next) {
      useLineageStore.setState({ tablePath: null });
      setMessage('No directed path connects these tables.');
      return;
    }
    useLineageStore.getState().clearSelection();
    useLineageStore.setState(s => ({ tablePath: next, searchQuery: '', viewportFitNonce: s.viewportFitNonce + 1 }));
    setMessage(alternate ? (routes.length === 1 ? 'Only one route.' : 'Route ' + (routes.indexOf(next)+1) + ' of ' + routes.length + (routes.length === 5 ? ' shown.' : '.')) : '');
  }
  return <>
    <datalist id="path-table-ids">{tables.map(t => <option key={t.id} value={t.id}>{t.schema} {t.name}</option>)}</datalist>
    <form onSubmit={e => { e.preventDefault(); find(); }}>
      <label>From table<input list="path-table-ids" value={from} onChange={e => setFrom(e.target.value)} required /></label>
      <label>To table<input list="path-table-ids" value={to} onChange={e => setTo(e.target.value)} required /></label>
      <button className={button}>Find shortest path</button>
    </form>
    {message && <p role="status">{message}</p>}
    {path && <><p><strong>{path.length-1} {path.length === 2 ? 'hop' : 'hops'}</strong> · {path.map(id => model.byId.get(id)?.name ?? id).join(' → ')}</p>
      {path.slice(1).map((target,i) => <Mappings key={target} from={path[i]} to={target} edges={links.get(path[i])?.get(target) ?? []} />)}
      <div className="flex gap-2"><button className={button} disabled={from !== path[0] || to !== path.at(-1)} onClick={() => find(true)}>Next route</button>
        <button className={button} onClick={() => {useLineageStore.getState().clearSelection();setMessage('');}}>Clear path</button></div></>}
  </>;
}
function Mappings({edges, from, to}: {edges: LineageModel['edges']; from: string; to: string}) {
  // Mount potentially large mapping lists only when their step is expanded.
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>{from} → {to} ({edges.length})</summary>
    {open && edges.map(e => <div key={e.idx}>{e.fromCol || '(table)'} → {e.toCol || '(table)'}</div>)}</details>;
}

function Bookmarks({ model, onRestore }: Props) {
  const { getViewport } = useReactFlow();
  const key = useMemo(() => 'lineage.views.v1:' + JSON.stringify([model.title, model.tables.map(t=>t.id).sort()]), [model.title,model.tables]);
  const [name,setName] = useState('');
  const [message,setMessage] = useState('');
  const [views,setViews] = useState<Saved[]>([]);
  useEffect(() => {
    try { const list = JSON.parse(localStorage.getItem(key) || '[]'); setViews(Array.isArray(list) ? list : []); }
    catch { setViews([]); setMessage('Saved views could not be read.'); }
  }, [key]);
  function write(list: Saved[]) {
    try { localStorage.setItem(key,JSON.stringify(list)); setViews(list); return true; }
    catch { setMessage('Browser storage could not save this change.'); return false; }
  }
  function restore(v: Saved) {
    const s = useLineageStore.getState();
    const tables = model.tables.map(t=>({...t}));
    const next = {...model,tables,byId:new Map(tables.map(t=>[t.id,t]))};
    autoLayout(next,false,v.modes);
    useLineageStore.temporal.getState().pause();
    try {
      useLineageStore.setState({ model: next, nodeColModes:v.modes, tablePath:v.path, selectedCol:v.column,
        selectedNodeId:v.node, selectedEdgeIdx:v.edge, drawerOpen:v.drawer, searchQuery:v.search,
        hiddenLayers:new Set(v.layers), hiddenNodes:new Set(v.hidden), hideUnrelated:v.focus, maxHops:v.depth ?? Infinity,
        hoveredNodeId:null, pinnedTooltipNodeId:null, hoveredEdge:null, progressiveEnabled:v.progressive,
        revealedMaxTier:v.tier, minimapCollapsed:v.minimap, editorOpen:v.editor, viewportFitNonce:s.viewportFitNonce+1 });
    } finally { useLineageStore.temporal.getState().resume(); }
    onRestore(v.viewport);
    setMessage('Restored ' + v.name + '.');
  }
  return <>
    <form onSubmit={e => {e.preventDefault();const title=name.trim();if(!title)return;
      if(views.some(v=>v.name===title)){setMessage('Choose a different view name.');return;}
      if(write([...views,snapshot(title,getViewport())])) {setName('');setMessage('Saved '+title+'.');}
    }}>
      <label>View name<input value={name} onChange={e => setName(e.target.value)} maxLength={80} required /></label>
      <button className={button}>Save current view</button>
    </form>
    {!views.length && <p>No saved views for this diagram in this browser.</p>}
    {views.map(v => <div key={v.name} className="flex items-center justify-between gap-2">
      <button className="truncate text-left underline" onClick={()=>restore(v)}>{v.name}</button>
      <button aria-label={'Delete '+v.name} onClick={()=>{if(write(views.filter(item=>item.name!==v.name)))setMessage('Deleted '+v.name+'.');}}>Delete</button></div>)}
    <p role="status">{message}</p>
  </>;
}
