import { useEffect, useRef } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  computeFocusedFlowPositions,
  estimateNodeHeight,
  getKeyColumns,
  mixHex,
  NODE_W,
  type HighlightState
} from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

interface DetailedMinimapProps {
  highlightState: HighlightState;
  containerSize: { width: number; height: number };
}

export function DetailedMinimap({ highlightState, containerSize }: DetailedMinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const transformRef = useRef<{ minX: number; minY: number; scale: number; offX: number; offY: number } | null>(null);

  const rawModel = useLineageStore(s => s.model);
  const diffState = useLineageStore(s => s.diffState);
  const model = diffState?.mergedModel || rawModel;
  const theme = useLineageStore(s => s.theme);
  const hiddenLayers = useLineageStore(s => s.hiddenLayers);
  const hiddenNodes = useLineageStore(s => s.hiddenNodes);
  const hideUnrelated = useLineageStore(s => s.hideUnrelated);
  const selectedNodeId = useLineageStore(s => s.selectedNodeId);
  const selectedCol = useLineageStore(s => s.selectedCol);
  const searchQuery = useLineageStore(s => s.searchQuery);
  const collapsed = useLineageStore(s => s.minimapCollapsed);
  const nodeColModes = useLineageStore(s => s.nodeColModes);
  const setCollapsed = useLineageStore(s => s.setMinimapCollapsed);

  const viewport = useViewport();
  const { setViewport } = useReactFlow();

  const cssW = 268;
  const cssH = 164;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || collapsed) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = theme === 'dark';
    const bg = isDark ? '#09090b' : '#f5f3ee';
    const panel = isDark ? '#111114' : '#ffffff';
    const panel2 = isDark ? '#18181b' : '#faf8f4';
    const border = isDark ? '#27272a' : '#e4e0d8';
    const textCol = isDark ? '#f4f4f5' : '#18181b';
    const mutedCol = isDark ? '#a1a1aa' : '#52525b';
    const accent = isDark ? '#10b981' : '#059669';
    const upCol = '#f59e0b';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const isExplicitFocus = Boolean(selectedCol || selectedNodeId || searchQuery.trim());

    const visibleTables = model.tables.filter(
      t =>
        !hiddenNodes.has(t.id) &&
        !hiddenLayers.has(t.layer) &&
        !(hideUnrelated && isExplicitFocus && highlightState.mode !== 'all' && !highlightState.nodes.has(t.id))
    );
    if (!visibleTables.length) return;

    const useLinearFocusLayout =
      hideUnrelated &&
      isExplicitFocus &&
      (highlightState.mode === 'col' ||
        highlightState.mode === 'node' ||
        highlightState.mode === 'search') &&
      visibleTables.length > 0 &&
      visibleTables.length < model.tables.length;

    const focusedPos = useLinearFocusLayout
      ? computeFocusedFlowPositions(visibleTables, model.edges, highlightState, nodeColModes)
      : null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const boxes = new Map<
      string,
      { x: number; y: number; w: number; h: number; t: (typeof visibleTables)[0] }
    >();

    visibleTables.forEach(t => {
      const overridePos = focusedPos?.get(t.id);
      const x = overridePos ? overridePos.x : (t.x ?? 0);
      const y = overridePos ? overridePos.y : (t.y ?? 0);
      const isDiffExpanded =
        diffState &&
        (diffState.addedNodes.has(t.id) ||
          diffState.removedNodes.has(t.id) ||
          diffState.changedNodes.has(t.id));
      const mode = isDiffExpanded ? 'all' : (nodeColModes[t.id] || 'collapsed');
      const h = estimateNodeHeight(t, mode);
      boxes.set(t.id, { x, y, w: NODE_W, h, t });
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + NODE_W);
      maxY = Math.max(maxY, y + h);
    });

    const pad = 10;
    const spanW = Math.max(100, maxX - minX + 80);
    const spanH = Math.max(80, maxY - minY + 80);
    const scale = Math.min((cssW - pad * 2) / spanW, (cssH - pad * 2) / spanH);
    const offX = (cssW - spanW * scale) / 2 - (minX - 40) * scale;
    const offY = (cssH - spanH * scale) / 2 - (minY - 40) * scale;
    transformRef.current = { minX, minY, scale, offX, offY };

    // Edges
    ctx.save();
    model.edges.forEach((ed, idx) => {
      const fb = boxes.get(ed.fromNode);
      const tb = boxes.get(ed.toNode);
      if (!fb || !tb) return;
      const x1 = (fb.x + fb.w) * scale + offX;
      const y1 = (fb.y + fb.h / 2) * scale + offY;
      const x2 = tb.x * scale + offX;
      const y2 = (tb.y + tb.h / 2) * scale + offY;
      const isUp = highlightState.upEdges.has(idx);
      const isDown = highlightState.downEdges.has(idx);
      ctx.beginPath();
      const dx = Math.max(4, Math.abs(x2 - x1) * 0.42);
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2);
      ctx.strokeStyle = isUp ? upCol : isDown ? accent : isDark ? 'rgba(161,161,170,0.3)' : 'rgba(82,82,91,0.3)';
      ctx.lineWidth = isUp || isDown ? 1.25 : 0.7;
      ctx.stroke();
    });
    ctx.restore();

    // Detailed miniature cards
    boxes.forEach(({ x, y, w, h, t }) => {
      const rx = x * scale + offX;
      const ry = y * scale + offY;
      const rw = Math.max(8, w * scale);
      const rh = Math.max(6, h * scale);
      const layer = model.layers[t.layer] || { label: t.layer, color: '#71717a' };
      const lc = layer.color || '#71717a';
      const vis = highlightState.mode === 'all' || highlightState.nodes.has(t.id);
      const isFocus = highlightState.focusNode === t.id;

      ctx.save();
      ctx.globalAlpha = vis ? 1 : 0.2;
      const rr = Math.min(4, rw * 0.14, rh * 0.2);
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, rr);
      ctx.fillStyle = mixHex(lc, panel, 10);
      ctx.fill();
      ctx.lineWidth = isFocus ? 1.5 : 0.85;
      ctx.strokeStyle = isFocus ? upCol : mixHex(lc, border, 55);
      ctx.stroke();

      // Header band
      const hdrH = Math.min(rh * 0.36, Math.max(2.5, 42 * scale));
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, hdrH, [rr, rr, 0, 0]);
      ctx.fillStyle = mixHex(lc, panel2, 22);
      ctx.fill();

      ctx.fillStyle = lc;
      ctx.fillRect(rx + 0.5, ry + 0.5, rw - 1, Math.min(2, hdrH * 0.25));

      if (rw >= 24 && rh >= 12) {
        const fs = Math.max(4.5, Math.min(7, hdrH * 0.52));
        ctx.font = `600 ${fs.toFixed(1)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = textCol;
        ctx.textBaseline = 'middle';
        const maxCh = Math.max(3, Math.floor((rw - 6) / (fs * 0.56)));
        const label = t.name.length > maxCh ? t.name.slice(0, maxCh - 1) + '…' : t.name;
        ctx.fillText(label, rx + 3, ry + hdrH * 0.58);
      }

      if (rh - hdrH >= 8 && t.cols.length) {
        const isDiffExpanded =
          diffState &&
          (diffState.addedNodes.has(t.id) ||
            diffState.removedNodes.has(t.id) ||
            diffState.changedNodes.has(t.id));
        const mode = isDiffExpanded ? 'all' : (nodeColModes[t.id] || 'collapsed');
        const visCols =
          mode === 'all'
            ? t.cols
            : mode === 'keys'
              ? (getKeyColumns(t.cols).length > 0 ? getKeyColumns(t.cols) : t.cols)
              : [];
        const bodyH = rh - hdrH - 2;
        const stepY = bodyH / Math.max(1, visCols.length);
        const colFs = Math.max(3.6, Math.min(5.8, stepY * 0.65));
        ctx.font = `400 ${colFs.toFixed(1)}px "JetBrains Mono", monospace`;
        visCols.forEach((c, ci) => {
          const cy = ry + hdrH + 1 + (ci + 0.5) * stepY;
          if (cy > ry + rh - 1) return;
          if (rw >= 32 && stepY >= 4.2) {
            ctx.fillStyle = mutedCol;
            ctx.fillText(c.name.slice(0, Math.floor((rw - 8) / (colFs * 0.6))), rx + 3, cy);
          } else {
            ctx.fillStyle = border;
            ctx.fillRect(rx + 2, cy - 0.5, Math.max(4, rw - 4), 1);
          }
        });
      }
      ctx.restore();
    });

    // Live Viewport Box
    if (containerSize.width > 0 && containerSize.height > 0) {
      const vx0 = -viewport.x / viewport.zoom;
      const vy0 = -viewport.y / viewport.zoom;
      const vw = containerSize.width / viewport.zoom;
      const vh = containerSize.height / viewport.zoom;
      const mx = vx0 * scale + offX;
      const my = vy0 * scale + offY;
      const mw = vw * scale;
      const mh = vh * scale;
      ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.10)' : 'rgba(5, 150, 105, 0.10)';
      ctx.fillRect(mx, my, mw, mh);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(mx, my, mw, mh);
    }
  }, [model, diffState, theme, hiddenLayers, hiddenNodes, hideUnrelated, selectedNodeId, selectedCol, searchQuery, highlightState, viewport, containerSize, collapsed, nodeColModes]);

  const panToClientPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const tf = transformRef.current;
    if (!canvas || !tf || containerSize.width <= 0) return;
    const r = canvas.getBoundingClientRect();
    const mx = clientX - r.left;
    const my = clientY - r.top;
    const worldX = (mx - tf.offX) / tf.scale;
    const worldY = (my - tf.offY) / tf.scale;
    setViewport(
      {
        x: containerSize.width / 2 - worldX * viewport.zoom,
        y: containerSize.height / 2 - worldY * viewport.zoom,
        zoom: viewport.zoom
      },
      { duration: 0 }
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-hud)] shadow-xl backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-1 text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)]">
        <span>OVERVIEW</span>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          title={collapsed ? 'Expand minimap' : 'Collapse minimap'}
        >
          {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>
      {!collapsed && (
        <canvas
          ref={canvasRef}
          style={{ width: cssW, height: cssH }}
          className="block cursor-crosshair"
          onMouseDown={e => {
            draggingRef.current = true;
            panToClientPoint(e.clientX, e.clientY);
          }}
          onMouseMove={e => {
            if (draggingRef.current) panToClientPoint(e.clientX, e.clientY);
          }}
          onMouseUp={() => {
            draggingRef.current = false;
          }}
          onMouseLeave={() => {
            draggingRef.current = false;
          }}
        />
      )}
    </div>
  );
}
