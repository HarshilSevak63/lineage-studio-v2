import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Position,
  type Connection,
  type NodeChange,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore
} from '@xyflow/react';
import {
  ChevronRight,
  ChevronsUpDown,
  EyeOff,
  Layers,
  Lock,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  X
} from 'lucide-react';
import {
  computeFocusedFlowPositions,
  estimateNodeHeight,
  NODE_W,
  computeHighlightState,
  getTableEffectiveTier,
  getVisibleColumnsForTable,
  isTableVisible,
  type HighlightState,
  type LineageEdge
} from '../../core';
import { useLineageStore } from '../../store/useLineageStore';
import { layerCardColors } from '../../core/theme';
import { ExploreViews } from './ExploreViews';
import { ComparisonReport, GroupOverview } from './DiagramReview';
import { LayerColorPicker } from './LayerColorPicker';
import { DetailedMinimap } from './DetailedMinimap';
import { LineageEdgePath, type LineageFlowEdge } from './LineageEdge';
import { TableNodeCard, type TableFlowNode } from './TableNode';

const nodeTypes = { tableNode: TableNodeCard };
const edgeTypes = { lineageEdge: LineageEdgePath };

function decodeHandleCol(handleId?: string | null): string {
  if (!handleId || handleId.startsWith('__')) return '';
  return handleId.startsWith('col:') ? handleId.slice(4) : handleId;
}

const LARGE_VIEW = 60;

function focusKey(path: string[] | null, isolate: boolean, node: string | null,
  column: { nodeId: string; colName: string } | null, search: string) {
  return path || (isolate && (node || column || search.trim()))
    ? JSON.stringify([path, node, column, search.trim()])
    : 'full';
}

// React Flow always mounts unmeasured nodes, including off-screen cards.
// Seed the bounds for a large view, then let ResizeObserver refine visible cards.
function initialGeometry(height: number, columns: { name: string }[]) {
  const handles: NonNullable<TableFlowNode['handles']> = [];
  function pair(input: string, output: string, y: number) {
    handles.push(
      { type: 'target', position: Position.Left, id: input, x: 0, y },
      { type: 'source', position: Position.Right, id: output, x: NODE_W, y }
    );
  }
  pair('__table_in', '__table_out', height / 2);
  columns.forEach((col, index) => {
    const id = 'col:' + col.name;
    pair(id, id, height - 30 - (columns.length - index - 0.5) * 30);
  });
  return { measured: { width: NODE_W, height }, handles };
}

interface LineageCanvasInnerProps {
  onOpenAddTable: () => void;
}

function LineageCanvasInner({ onOpenAddTable }: LineageCanvasInnerProps) {
  // Leave the viewport callback to the minimap and subscribe only to threshold changes.
  const lowDetailZoom = useStore(s => s.transform[2] < 0.42);

  const rawModel = useLineageStore(s => s.model);
  const diffState = useLineageStore(s => s.diffState);
  const model = diffState ? diffState.mergedModel : rawModel;
  const [review, setReview] = useState<'groups' | 'changes' | null>(null);

  const theme = useLineageStore(s => s.theme);
  const selectedNodeId = useLineageStore(s => s.selectedNodeId);
  const hoveredNodeId = useLineageStore(s => (s.model.tables.length > LARGE_VIEW ? null : s.hoveredNodeId));
  const selectedCol = useLineageStore(s => s.selectedCol);
  const selectedEdgeIdx = useLineageStore(s => s.selectedEdgeIdx);
  const hiddenLayers = useLineageStore(s => s.hiddenLayers);
  const hiddenNodes = useLineageStore(s => s.hiddenNodes);
  const maxHops = useLineageStore(s => s.maxHops);
  const hideUnrelated = useLineageStore(s => s.hideUnrelated);
  const searchQuery = useLineageStore(s => s.searchQuery);
  const editMode = useLineageStore(s => s.editMode);
  const lockedDrag = useLineageStore(s => s.lockedDrag);
  const legendOpen = useLineageStore(s => s.legendOpen);
  const viewportFitNonce = useLineageStore(s => s.viewportFitNonce);
  const progressiveEnabled = useLineageStore(s => s.progressiveEnabled);
  const revealedMaxTier = useLineageStore(s => s.revealedMaxTier);
  const nodeColModes = useLineageStore(s => s.nodeColModes);

  const selectNode = useLineageStore(s => s.selectNode);
  const clearSelection = useLineageStore(s => s.clearSelection);
  const commitNodePositions = useLineageStore(s => s.commitNodePositions);
  const connectEdge = useLineageStore(s => s.connectEdge);
  const deleteSelectedElement = useLineageStore(s => s.deleteSelectedElement);
  const setLockedDrag = useLineageStore(s => s.setLockedDrag);
  const setLegendOpen = useLineageStore(s => s.setLegendOpen);
  const toggleLayerHidden = useLineageStore(s => s.toggleLayerHidden);
  const showAllLayers = useLineageStore(s => s.showAllLayers);
  const showAllNodes = useLineageStore(s => s.showAllNodes);
  const setSearchQuery = useLineageStore(s => s.setSearchQuery);
  const setMaxHops = useLineageStore(s => s.setMaxHops);
  const setEditMode = useLineageStore(s => s.setEditMode);
  const exitDiffMode = useLineageStore(s => s.exitDiffMode);
  const setProgressiveMode = useLineageStore(s => s.setProgressiveMode);
  const revealNextTier = useLineageStore(s => s.revealNextTier);
  const collapseToFirstTier = useLineageStore(s => s.collapseToFirstTier);
  const expandAllColumns = useLineageStore(s => s.expandAllColumns);
  const collapseAllColumns = useLineageStore(s => s.collapseAllColumns);

  const restored = useRef<{ nonce: number; key: string; viewport: { x: number; y: number; zoom: number } } | null>(null);
  const { zoomIn, zoomOut, fitView, setViewport } = useReactFlow();
  // React Flow updates these dimensions after the workbench/drawer resizes
  // its container. Fitting against the previous width can clip the last tier.
  const flowWidth = useStore(s => s.width);
  const flowHeight = useStore(s => s.height);

  const path = useLineageStore(s => s.tablePath);
  const route = useMemo(() => {
    if (!path || diffState) return null;
    const pairs = new Map(path.slice(1).map((to, i) => [path[i], to]));
    const edges = new Set<number>();
    const downKeys = new Set<string>();
    model.edges.forEach((ed, i) => {
      if (pairs.get(ed.fromNode) === ed.toNode) {
        edges.add(i);
        if (ed.fromCol) downKeys.add(ed.fromNode + '::' + ed.fromCol);
        if (ed.toCol) downKeys.add(ed.toNode + '::' + ed.toCol);
      }
    });
    return { mode: 'search' as const, nodes: new Set(path), focusNode: path[0], upNodes: new Set<string>(),
      downNodes: new Set(path.slice(1)), upEdges: new Set<number>(), downEdges: edges,
      upKeys: new Set<string>(), downKeys, activeCols: downKeys };
  }, [path, model.edges, diffState]);
  const highlightState: HighlightState = useMemo(
    () => route ??
      computeHighlightState(model, {
        selectedCol,
        selectedNodeId,
        hoveredNodeId,
        searchQuery,
        hiddenLayers,
        maxHops
      }),
    [route, model, selectedCol, selectedNodeId, hoveredNodeId, searchQuery, hiddenLayers, maxHops]
  );

  const isExplicitFocus = Boolean(route || selectedCol || selectedNodeId || searchQuery.trim());

  const focusFlowKey =
    focusKey(path, hideUnrelated, selectedNodeId, selectedCol, searchQuery);

  useEffect(() => {
    if (!model.tables.length || !flowWidth || !flowHeight) return;
    const raf = requestAnimationFrame(() => {
      const saved = restored.current;
      if (saved && saved.nonce === viewportFitNonce && saved.key === focusFlowKey) {
        void setViewport(saved.viewport);
        return;
      }
      restored.current = null;
      fitView({ padding: 0.14, minZoom: 0.12, duration: 220 });
    });
    return () => cancelAnimationFrame(raf);
  }, [viewportFitNonce, progressiveEnabled, revealedMaxTier, focusFlowKey, model.tables.length,
    flowWidth, flowHeight, maxHops, fitView, setViewport]);

  const degCounts = useMemo(() => {
    const degIn = new Map<string, number>();
    const degOut = new Map<string, number>();
    model.edges.forEach(ed => {
      const fk = `${ed.fromNode}::${ed.fromCol}`;
      const tk = `${ed.toNode}::${ed.toCol}`;
      degOut.set(fk, (degOut.get(fk) || 0) + 1);
      degIn.set(tk, (degIn.get(tk) || 0) + 1);
    });
    return { degIn, degOut };
  }, [model.edges]);

  const progressiveInfo = useMemo(() => {
    const tiers = Array.from(new Set(model.tables.map(t => getTableEffectiveTier(t)))).sort(
      (a, b) => a - b
    );
    const nextTier = tiers.find(t => t > revealedMaxTier);
    const nextTables =
      nextTier !== undefined
        ? model.tables.filter(t => getTableEffectiveTier(t) === nextTier)
        : [];
    const nextLabels = Array.from(
      new Set(nextTables.map(t => model.layers[t.layer]?.label || t.layer))
    );
    return {
      tiers,
      minTier: tiers[0] ?? 0,
      nextTier,
      nextCount: nextTables.length,
      nextLabel: nextLabels.join(' / '),
      hiddenCount: model.tables.filter(t => getTableEffectiveTier(t) > revealedMaxTier).length
    };
  }, [model, revealedMaxTier]);

  const neighborsByNode = useMemo(() => {
    const up = new Map<string, string[]>();
    const down = new Map<string, string[]>();
    model.edges.forEach(ed => {
      if (ed.fromNode === ed.toNode) return;
      const dList = down.get(ed.fromNode) || [];
      if (!dList.includes(ed.toNode)) {
        dList.push(ed.toNode);
        down.set(ed.fromNode, dList);
      }
      const uList = up.get(ed.toNode) || [];
      if (!uList.includes(ed.fromNode)) {
        uList.push(ed.fromNode);
        up.set(ed.toNode, uList);
      }
    });
    return { up, down };
  }, [model.edges]);

  const layerColors = useMemo(() => new Map(
    Object.entries(model.layers).map(([id, layer]) => [id, layerCardColors(theme, layer.color)])
  ), [model.layers, theme]);

  const computedNodes: TableFlowNode[] = useMemo(() => {
    const view = { hiddenNodes, hiddenLayers, progressiveEnabled, revealedMaxTier };
    const isNodeHiddenByView = (id: string) => {
      const tbl = model.byId.get(id);
      return !tbl || !isTableVisible(tbl, view);
    };

    const visibleTables = model.tables.filter(
      t =>
        (route ? route.nodes.has(t.id) : isTableVisible(t, view)) &&
        !(hideUnrelated && isExplicitFocus && highlightState.mode !== 'all' && !highlightState.nodes.has(t.id))
    );

    const large = visibleTables.length > LARGE_VIEW;
    const compact = large && lowDetailZoom && !editMode;
    const useLinearFocusLayout =
      (route || hideUnrelated) &&
      isExplicitFocus &&
      (highlightState.mode === 'col' ||
        highlightState.mode === 'node' ||
        highlightState.mode === 'search') &&
      visibleTables.length > 0 &&
      (visibleTables.length < model.tables.length || (large && highlightState.mode === 'search'));

    const focusedPos = useLinearFocusLayout
      ? computeFocusedFlowPositions(visibleTables, model.edges, highlightState, nodeColModes)
      : null;

    return visibleTables.map((t, i) => {
        const layer = model.layers[t.layer] || { label: t.layer, color: '#71717a' };
        let focusState: 'normal' | 'focus' | 'related' | 'dimmed' = 'normal';
        if (highlightState.mode !== 'all' && highlightState.mode !== 'filter') {
          if (highlightState.focusNode === t.id) focusState = 'focus';
          else if (highlightState.nodes.has(t.id)) focusState = 'related';
          else focusState = 'dimmed';
        }

        const degInObj: Record<string, number> = {};
        const degOutObj: Record<string, number> = {};
        const upCols: string[] = [];
        const downCols: string[] = [];
        const activeCols: string[] = [];
        const addedCols: string[] = [];
        const removedCols: string[] = [];

        t.cols.forEach(c => {
          const k = `${t.id}::${c.name}`;
          const ins = degCounts.degIn.get(k) || 0;
          const outs = degCounts.degOut.get(k) || 0;
          if (ins) degInObj[c.name] = ins;
          if (outs) degOutObj[c.name] = outs;
          if (highlightState.upKeys.has(k)) upCols.push(c.name);
          if (highlightState.downKeys.has(k)) downCols.push(c.name);
          if (highlightState.activeCols.has(k)) activeCols.push(c.name);
          if (diffState?.addedCols.has(k)) addedCols.push(c.name);
          if (diffState?.removedCols.has(k)) removedCols.push(c.name);
        });

        let diffStatus: 'added' | 'removed' | 'changed' | null = null;
        if (diffState?.addedNodes.has(t.id)) diffStatus = 'added';
        else if (diffState?.removedNodes.has(t.id)) diffStatus = 'removed';
        else if (diffState?.changedNodes.has(t.id)) diffStatus = 'changed';

        const upIds = neighborsByNode.up.get(t.id) || [];
        const downIds = neighborsByNode.down.get(t.id) || [];
        const overridePos = focusedPos?.get(t.id);
        const selectedColName = selectedCol?.nodeId === t.id ? selectedCol.colName : null;
        const colMode = nodeColModes[t.id] || 'collapsed';
        const columns = getVisibleColumnsForTable(t.cols, {
          colMode, searchQuery, selectedColName,
          upSet: upCols.length ? new Set(upCols) : undefined,
          downSet: downCols.length ? new Set(downCols) : undefined,
          addedColSet: addedCols.length ? new Set(addedCols) : undefined,
          removedColSet: removedCols.length ? new Set(removedCols) : undefined
        });
        const rowCount = columns.visibleCols.length;
        const height = estimateNodeHeight(t) + (rowCount ? rowCount * 30 + 12 : 0) + (editMode ? 34 : 0);

        return {
          id: t.id,
          type: 'tableNode',
          ...(large ? initialGeometry(height, compact ? [] : columns.visibleCols) : {}),
          position: overridePos || { x: t.x ?? 40 + (i % 4) * 320, y: t.y ?? 40 },
          draggable: !lockedDrag,
          dragHandle: '.custom-drag-handle',
          selected: selectedNodeId === t.id,
          data: {
            table: t,
            layerLabel: layer.label,
            layerColor: layer.color,
            focusState,
            card: layerColors.get(t.layer) ?? layerCardColors(theme, layer.color),
            compactHeight: compact ? height : undefined,
            colMode,
            columns,
            selectedColName,
            upCols,
            downCols,
            activeCols,
            degIn: degInObj,
            degOut: degOutObj,
            diffStatus,
            addedCols,
            removedCols,
            hasUp: upIds.length > 0,
            upCollapsed: upIds.some(isNodeHiddenByView),
            hasDown: downIds.length > 0,
            downCollapsed: downIds.some(isNodeHiddenByView),
            hoverDisabled: large
          }
        };
      });
  }, [
    model,
    route,
    hiddenLayers,
    hiddenNodes,
    hideUnrelated,
    highlightState,
    degCounts,
    diffState,
    lockedDrag,
    isExplicitFocus,
    selectedNodeId,
    selectedCol,
    nodeColModes,
    progressiveEnabled,
    revealedMaxTier,
    neighborsByNode,
    searchQuery,
    editMode,
    lowDetailZoom,
    layerColors,
    theme
  ]);

  const [rfNodes, setRfNodes] = useState<TableFlowNode[]>(computedNodes);
  useEffect(() => {
    setRfNodes(computedNodes);
  }, [computedNodes]);

  const onNodesChange = useCallback((changes: NodeChange<TableFlowNode>[]) => {
    setRfNodes(nds => applyNodeChanges(changes, nds));
  }, []);

  const onNodeDragStop = useCallback(
    (_ev: unknown, node: TableFlowNode) => {
      commitNodePositions({ [node.id]: { x: node.position.x, y: node.position.y } });
    },
    [commitNodePositions]
  );

  const visibleNodeSet = useMemo(() => new Set(computedNodes.map(n => n.id)), [computedNodes]);

  const visibleColSetsByNode = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const n of computedNodes) {
      const { columns, compactHeight } = n.data;
      if (!compactHeight && columns.visibleCols.length) {
        map.set(n.id, new Set(columns.visibleCols.map(c => c.name)));
      }
    }
    return map;
  }, [computedNodes]);

  const rfEdges: LineageFlowEdge[] = useMemo(() => {
    const out: LineageFlowEdge[] = [];
    const tableBundles = new Map<string, LineageFlowEdge>();

    model.edges.forEach((ed, idx) => {
      if (route && !route.downEdges.has(idx)) return;
      if (!visibleNodeSet.has(ed.fromNode) || !visibleNodeSet.has(ed.toNode)) return;
      let traceState: 'muted' | 'up' | 'down' | 'unrelated' = 'muted';
      if (highlightState.mode === 'node' || highlightState.mode === 'col' || highlightState.mode === 'search') {
        if (highlightState.upEdges.has(idx)) traceState = 'up';
        else if (highlightState.downEdges.has(idx)) traceState = 'down';
        else traceState = 'unrelated';
      } else if (highlightState.mode === 'filter') {
        traceState =
          highlightState.nodes.has(ed.fromNode) && highlightState.nodes.has(ed.toNode)
            ? 'muted'
            : 'unrelated';
      }
      if (traceState === 'unrelated' && hideUnrelated && isExplicitFocus) return;

      const dk = `${ed.fromNode}.${ed.fromCol}->${ed.toNode}.${ed.toCol}`;
      let diffStatus: 'added' | 'removed' | null = null;
      if (diffState?.addedEdges.has(dk)) diffStatus = 'added';
      else if (diffState?.removedEdges.has(dk)) diffStatus = 'removed';

      const fromVisible = ed.fromCol
        ? Boolean(visibleColSetsByNode.get(ed.fromNode)?.has(ed.fromCol))
        : false;
      const toVisible = ed.toCol
        ? Boolean(visibleColSetsByNode.get(ed.toNode)?.has(ed.toCol))
        : false;
      const sourceHandle = fromVisible ? `col:${ed.fromCol}` : '__table_out';
      const targetHandle = toVisible ? `col:${ed.toCol}` : '__table_in';

      if (sourceHandle === '__table_out' && targetHandle === '__table_in' && selectedEdgeIdx !== idx) {
        const bundleKey = `${ed.fromNode}->${ed.toNode}::${traceState}::${diffStatus || ''}`;
        const existing = tableBundles.get(bundleKey);
        if (existing && existing.data) {
          existing.data.bundleCount = (existing.data.bundleCount || 1) + 1;
          if (!ed.dotted) existing.data.dotted = false;
          return;
        }
        const bundled: LineageFlowEdge = {
          id: `bundle_${bundleKey}`,
          type: 'lineageEdge',
          source: ed.fromNode,
          sourceHandle: '__table_out',
          target: ed.toNode,
          targetHandle: '__table_in',
          selected: false,
          data: {
            edgeIdx: idx,
            fromNode: ed.fromNode,
            fromCol: ed.fromCol,
            toNode: ed.toNode,
            toCol: ed.toCol,
            dotted: ed.dotted,
            note: ed.note,
            traceState,
            diffStatus,
            bundleCount: 1
          }
        };
        tableBundles.set(bundleKey, bundled);
        out.push(bundled);
        return;
      }

      out.push({
        id: `edge_${idx}_${ed.fromNode}_${ed.fromCol}_${ed.toNode}_${ed.toCol}`,
        type: 'lineageEdge',
        source: ed.fromNode,
        sourceHandle,
        target: ed.toNode,
        targetHandle,
        selected: selectedEdgeIdx === idx,
        data: {
          edgeIdx: idx,
          fromNode: ed.fromNode,
          fromCol: ed.fromCol,
          toNode: ed.toNode,
          toCol: ed.toCol,
          dotted: ed.dotted,
          note: ed.note,
          traceState,
          diffStatus
        }
      });
    });
    return out;
  }, [
    model.edges,
    visibleNodeSet,
    visibleColSetsByNode,
    route,
    highlightState,
    hideUnrelated,
    isExplicitFocus,
    diffState,
    selectedEdgeIdx
  ]);

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      connectEdge({
        fromNode: conn.source,
        fromCol: decodeHandleCol(conn.sourceHandle),
        toNode: conn.target,
        toCol: decodeHandleCol(conn.targetHandle)
      });
    },
    [connectEdge]
  );

  const layerCounts = useMemo(() => {
    const m = new Map<string, number>();
    model.tables.forEach(t => m.set(t.layer, (m.get(t.layer) || 0) + 1));
    return m;
  }, [model.tables]);

  const tablesWithCols = useMemo(
    () => model.tables.filter(t => t.cols.length > 0),
    [model.tables]
  );
  const allColsExpanded =
    tablesWithCols.length > 0 && tablesWithCols.every(t => nodeColModes[t.id] === 'all');

  const isoActive =
    selectedEdgeIdx !== null ||
    selectedCol !== null ||
    selectedNodeId !== null ||
    searchQuery.trim().length > 0 ||
    hiddenLayers.size > 0 ||
    hiddenNodes.size > 0;

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-[var(--bg-canvas)] ${
        lowDetailZoom ? 'lineage-low-detail' : ''
      }`}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onPaneClick={() => clearSelection()}
        onNodeDoubleClick={(_e, node) => selectNode(node.id)}
        colorMode={theme}
        minZoom={model.tables.length > LARGE_VIEW ? 0.012 : 0.12}
        maxZoom={2.2}
        nodesConnectable={editMode}
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
      >
        <svg style={{ position: 'absolute', width: 0, height: 0 }}>
          <defs>
            <marker id="arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--text-muted)" />
            </marker>
            <marker id="arrow-up" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--trace-up)" />
            </marker>
            <marker id="arrow-down" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--trace-down)" />
            </marker>
            <marker id="arrow-selected" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--accent)" />
            </marker>
            <marker id="arrow-added" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#10b981" />
            </marker>
            <marker id="arrow-removed" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="#ef4444" />
            </marker>
          </defs>
        </svg>

        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--bg-grid)" />

        {/* Bottom-Right Detailed Canvas Minimap */}
        <div className="pointer-events-auto absolute bottom-16 right-4 z-20 sm:bottom-4">
          <DetailedMinimap
            nodes={computedNodes}
            edges={rfEdges}
            highlightState={highlightState}
            containerSize={{ width: flowWidth, height: flowHeight }}
          />
        </div>
      </ReactFlow>

      {/* Top Isolation / Diff HUD Bar */}
      {(isoActive || diffState) && (
        <div className="pointer-events-auto absolute left-4 right-4 top-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-xs shadow-lg">
          {diffState ? (
            <>
              <div className="flex items-center gap-2">
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] font-bold uppercase text-amber-400">
                  Diff
                </span>
                <span className="font-semibold">vs {diffState.baselineTitle}</span>
                <span className="font-[var(--font-mono)] text-[11px] text-[var(--text-secondary)]">
                  +{diffState.addedNodes.size}/-{diffState.removedNodes.size} tables ({diffState.changedNodes.size} mod) · +{diffState.addedEdges.size}/-{diffState.removedEdges.size} edges
                </span>
              </div>
              <button className="text-[var(--accent-text)] underline" onClick={() => setReview('changes')}>Review changes</button>
              <button
                type="button"
                onClick={exitDiffMode}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-strong)] px-2 text-[11px] hover:bg-[var(--bg-surface)]"
              >
                <X className="h-3 w-3" /> Exit Diff
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] font-bold uppercase text-[var(--accent-text)]">
                  {selectedEdgeIdx !== null
                    ? 'Edge'
                    : selectedCol
                      ? 'Column'
                      : selectedNodeId
                        ? 'Table'
                        : 'Filter'}
                </span>
                <span className="font-medium">
                  {selectedEdgeIdx !== null && model.edges[selectedEdgeIdx]
                    ? `${model.edges[selectedEdgeIdx].fromNode}.${model.edges[selectedEdgeIdx].fromCol} → ${model.edges[selectedEdgeIdx].toNode}.${model.edges[selectedEdgeIdx].toCol}`
                    : selectedCol
                      ? `${selectedCol.nodeId}.${selectedCol.colName}`
                      : selectedNodeId
                        ? model.byId.get(selectedNodeId)?.name || selectedNodeId
                        : searchQuery.trim()
                          ? `Search: "${searchQuery.trim()}"`
                          : hiddenNodes.size > 0
                            ? `${hiddenNodes.size} table${hiddenNodes.size > 1 ? 's' : ''} collapsed`
                            : `Layers filtered (${Object.keys(model.layers).length - hiddenLayers.size}/${Object.keys(model.layers).length})`}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {(selectedCol || selectedNodeId) && (
                  <div className="inline-flex items-center overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px]">
                    <span className="px-2 text-[var(--text-muted)]">Depth</span>
                    {[Infinity, 1, 2, 3].map(h => (
                      <button
                        key={String(h)}
                        type="button"
                        onClick={() => setMaxHops(h)}
                        className={`px-2 py-0.5 font-[var(--font-mono)] transition ${
                          maxHops === h
                            ? 'bg-[var(--accent)] font-semibold text-[var(--on-accent)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        {h === Infinity ? 'All' : h}
                      </button>
                    ))}
                  </div>
                )}

                {(selectedEdgeIdx !== null || selectedCol || selectedNodeId) && (
                  <button
                    type="button"
                    onClick={deleteSelectedElement}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-rose-500/40 px-2 text-[11px] text-rose-400 hover:bg-rose-500/15"
                    title="Delete selected element (Del)"
                  >
                    <Trash2 className="h-3 w-3" /> Delete
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    showAllLayers();
                    showAllNodes();
                    setSearchQuery('');
                    clearSelection();
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--border-strong)]"
                >
                  <X className="h-3 w-3" /> Clear
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Bottom-Left Controls & Interactive Layer Filter Legend */}
      <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex items-end gap-2.5">
        <div className="flex flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 shadow-lg">
          <button
            type="button"
            onClick={() => zoomIn({ duration: 150 })}
            className="grid h-8 w-8 place-items-center border-b border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
            title="Zoom in"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomOut({ duration: 150 })}
            className="grid h-8 w-8 place-items-center border-b border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
            title="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitView({ padding: 0.14, duration: 220 })}
            className="grid h-8 w-8 place-items-center border-b border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
            title="Fit visible graph"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setLockedDrag(!lockedDrag)}
            className={`grid h-8 w-8 place-items-center transition ${
              lockedDrag
                ? 'bg-amber-500/20 text-amber-400'
                : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
            }`}
            title={lockedDrag ? 'Unlock card dragging' : 'Lock card positions'}
          >
            {lockedDrag ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="relative">
          {legendOpen && (
            <div className="absolute bottom-10 left-0 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-3 text-xs shadow-2xl">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">Layers</span>
                {hiddenLayers.size > 0 && (
                  <button
                    type="button"
                    onClick={showAllLayers}
                    className="text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                  >
                    Show all
                  </button>
                )}
              </div>
              <p className="mb-2 text-[11px] text-[var(--text-muted)]">Pick a color or click a name to filter.</p>
              <button className="mb-2 text-[var(--accent-text)] underline" onClick={() => {
                setLegendOpen(false);
                setReview('groups');
              }}>Group by schema or layer</button>
              <div className="flex max-h-[40vh] flex-col gap-1 overflow-y-auto">
                {Object.entries(model.layers).map(([k, L]) => {
                  const isOff = hiddenLayers.has(k);
                  const cnt = layerCounts.get(k) || 0;
                  return (
                    <div key={k} className="flex items-center gap-1 px-1">
                      <LayerColorPicker layer={k} label={L.label} color={L.color} />
                      <button
                        type="button"
                        onClick={() => toggleLayerHidden(k)}
                        className={`flex min-w-0 flex-1 items-center justify-between rounded-lg border px-2 py-1 text-left transition ${
                          isOff
                            ? 'border-transparent opacity-45 line-through hover:bg-[var(--bg-surface)]'
                            : 'border-transparent hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="truncate font-medium">{L.label}</span>
                        </span>
                        <span className="flex items-center gap-1 font-[var(--font-mono)] text-[10.5px] text-[var(--text-muted)]">
                          {isOff && <EyeOff className="h-3 w-3" />}
                          {cnt}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="my-2 border-t border-[var(--border-hairline)]" />
              <div className="space-y-1 text-[10.5px] text-[var(--text-muted)]">
                <div className="flex items-center gap-2">
                  <span className="h-0.5 w-4 rounded bg-[var(--trace-up)]" />
                  <span>Upstream flow</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-0.5 w-4 rounded bg-[var(--trace-down)]" />
                  <span>Downstream flow</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-0 w-4 border-t-2 border-dashed border-[var(--text-muted)]" />
                  <span>Inferred / metadata link</span>
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setLegendOpen(!legendOpen)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium shadow-lg transition ${
              hiddenLayers.size > 0
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>
              {hiddenLayers.size > 0
                ? `Layers (${Object.keys(model.layers).length - hiddenLayers.size}/${Object.keys(model.layers).length})`
                : 'Layers'}
            </span>
          </button>
        </div>

        {!diffState && <ExploreViews model={model} onRestore={viewport => {
          const st = useLineageStore.getState();
          restored.current = { viewport, nonce: st.viewportFitNonce,
            key: focusKey(st.tablePath, st.hideUnrelated, st.selectedNodeId, st.selectedCol, st.searchQuery) };
        }} />}
        {tablesWithCols.length > 0 && (
          <button
            type="button"
            id="btn-toggle-all-cols"
            onClick={() => (allColsExpanded ? collapseAllColumns() : expandAllColumns())}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium shadow-lg transition ${
              allColsExpanded
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
            title={
              allColsExpanded
                ? 'Collapse all table columns'
                : 'Show all columns across all tables'
            }
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
            <span>{allColsExpanded ? 'Collapse Cols' : 'All Cols'}</span>
          </button>
        )}
      </div>

      {/* Edit Mode Floating Pill */}
      {editMode && (
        <div className="pointer-events-auto absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-hud)] px-3.5 py-1.5 text-xs shadow-2xl backdrop-blur-md">
          <button
            type="button"
            id="btn-add-table"
            onClick={onOpenAddTable}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--on-accent)] hover:brightness-110"
          >
            <Plus className="h-3 w-3" /> Add Table
          </button>
          <span className="hidden text-[var(--text-secondary)] md:inline">
            Drag ● column ports to connect · Del to delete selected
          </span>
          <button
            type="button"
            onClick={() => setEditMode(false)}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium hover:border-[var(--border-strong)]"
          >
            Done
          </button>
        </div>
      )}

      {/* Progressive Layer Reveal Control */}
      {progressiveEnabled && progressiveInfo.tiers.length > 1 && (
        <div className="pointer-events-auto absolute right-4 top-3 z-20 flex items-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-hud)] px-3 py-1.5 text-xs shadow-xl backdrop-blur-md">
          <span className="font-[var(--font-mono)] text-[10.5px] font-semibold text-[var(--text-secondary)]">
            Step {progressiveInfo.tiers.indexOf(revealedMaxTier) + 1}/{progressiveInfo.tiers.length}
          </span>
          {progressiveInfo.nextTier !== undefined ? (
            <button
              type="button"
              id="btn-reveal-next-layer"
              onClick={revealNextTier}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--on-accent)] transition hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {progressiveInfo.nextLabel} ({progressiveInfo.nextCount})
              </span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <span className="text-[11px] font-medium text-[var(--accent-text)]">All layers visible</span>
          )}
          {revealedMaxTier > progressiveInfo.minTier && (
            <button
              type="button"
              id="btn-collapse-layers"
              onClick={collapseToFirstTier}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--border-strong)]"
              title="Reset back to starting layer"
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setProgressiveMode(false)}
            className="inline-flex h-7 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--border-strong)]"
          >
            Show All
          </button>
        </div>
      )}

      {/* Edge Hover Transformation Pill */}
      <EdgeHoverTooltip edges={model.edges} />
      {review === 'groups' && <GroupOverview model={model} close={() => setReview(null)} />}
      {review === 'changes' && diffState && <ComparisonReport diff={diffState} current={rawModel} close={() => setReview(null)} />}
    </div>
  );
}

function EdgeHoverTooltip({ edges }: { edges: LineageEdge[] }) {
  const hoveredEdge = useLineageStore(s => s.hoveredEdge);
  if (!hoveredEdge) return null;
  const edge = edges[hoveredEdge.idx];
  if (!edge) return null;
  const isBundled = (hoveredEdge.bundleCount || 1) > 1;

  return (
    <div
      style={{
        left: Math.min(window.innerWidth - 330, hoveredEdge.x + 14),
        top: Math.min(window.innerHeight - 100, hoveredEdge.y + 14)
      }}
      className="pointer-events-none fixed z-50 max-w-xs rounded-xl border border-[var(--border-strong)] bg-[var(--bg-hud)] p-2.5 text-xs shadow-2xl backdrop-blur-md"
    >
      <div className="font-[var(--font-mono)] text-[11px] font-semibold text-[var(--accent-text)]">
        {isBundled
          ? `${edge.fromNode} → ${edge.toNode}`
          : `${edge.fromNode}.${edge.fromCol || '*'} → ${edge.toNode}.${edge.toCol || '*'}`}
      </div>
      {isBundled ? (
        <div className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
          {hoveredEdge.bundleCount} column links (expand a table to inspect columns)
        </div>
      ) : (
        edge.note && (
          <div className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
            {edge.note}
          </div>
        )
      )}
    </div>
  );
}

export function LineageCanvas({ onOpenAddTable }: { onOpenAddTable: () => void }) {
  return (
    <ReactFlowProvider>
      <LineageCanvasInner onOpenAddTable={onOpenAddTable} />
    </ReactFlowProvider>
  );
}
