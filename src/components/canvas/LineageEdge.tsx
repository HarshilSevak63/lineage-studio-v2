import { memo } from 'react';
import { BaseEdge, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react';
import { useLineageStore } from '../../store/useLineageStore';

export interface LineageEdgeData extends Record<string, unknown> {
  edgeIdx: number;
  fromNode: string;
  fromCol: string;
  toNode: string;
  toCol: string;
  dotted: boolean;
  note: string;
  traceState: 'muted' | 'up' | 'down' | 'unrelated';
  diffStatus?: 'added' | 'removed' | null;
  bundleCount?: number;
}

export type LineageFlowEdge = Edge<LineageEdgeData, 'lineageEdge'>;

export const LineageEdgePath = memo(function LineageEdgePath(props: EdgeProps<LineageFlowEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected } = props;
  const setHoveredEdge = useLineageStore(s => s.setHoveredEdge);
  const selectEdge = useLineageStore(s => s.selectEdge);

  const edgeIdx = data?.edgeIdx ?? -1;
  const isSelected = useLineageStore(
    s => Boolean(selected) || (edgeIdx >= 0 && s.selectedEdgeIdx === edgeIdx)
  );
  const isHovered = useLineageStore(s => edgeIdx >= 0 && s.hoveredEdge?.idx === edgeIdx);

  let path: string;
  if (targetX < sourceX - 24) {
    // Route same-column or backward edges through the gap / overhead arch instead of cutting across cards
    if (Math.abs(sourceY - targetY) < 40) {
      const span = Math.max(120, Math.abs(sourceX - targetX));
      const arch = Math.min(110, 68 + span * 0.05);
      const topY = Math.min(sourceY, targetY) - arch;
      path = `M ${sourceX} ${sourceY} C ${sourceX + 48} ${topY}, ${targetX - 48} ${topY}, ${targetX} ${targetY}`;
    } else {
      const midY = (sourceY + targetY) / 2;
      const out = Math.min(72, Math.max(46, Math.abs(sourceX - targetX) * 0.2));
      path = `M ${sourceX} ${sourceY} C ${sourceX + out} ${midY}, ${targetX - out} ${midY}, ${targetX} ${targetY}`;
    }
  } else if (targetX - sourceX > 360 && Math.abs(targetY - sourceY) < 48) {
    // Arch horizontal skip-column edges cleanly over intermediate column cards
    const dx = targetX - sourceX;
    const arch = Math.min(120, 96 + (dx - 360) * 0.03);
    const ctrlY = Math.min(sourceY, targetY) - arch;
    path = `M ${sourceX} ${sourceY} C ${sourceX + dx * 0.25} ${ctrlY}, ${targetX - dx * 0.25} ${ctrlY}, ${targetX} ${targetY}`;
  } else {
    path = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      curvature: 0.42
    })[0];
  }

  const traceState = data?.traceState || 'muted';
  let stroke = 'var(--text-muted)';
  let strokeWidth = 1.5;
  let opacity = 0.68;
  let marker = 'url(#arrow-muted)';

  if (data?.diffStatus === 'added') {
    stroke = '#10b981';
    strokeWidth = 2.2;
    opacity = 0.95;
    marker = 'url(#arrow-added)';
  } else if (data?.diffStatus === 'removed') {
    stroke = '#ef4444';
    strokeWidth = 2.0;
    opacity = 0.85;
    marker = 'url(#arrow-removed)';
  } else if (traceState === 'up') {
    stroke = 'var(--trace-up)';
    strokeWidth = 2.1;
    opacity = 0.96;
    marker = 'url(#arrow-up)';
  } else if (traceState === 'down') {
    stroke = 'var(--trace-down)';
    strokeWidth = 2.1;
    opacity = 0.96;
    marker = 'url(#arrow-down)';
  } else if (traceState === 'unrelated') {
    opacity = 0.11;
  }

  if (isHovered || isSelected) {
    stroke = isSelected ? 'var(--accent)' : 'var(--trace-down)';
    strokeWidth = 2.6;
    opacity = 1;
    marker = isSelected ? 'url(#arrow-selected)' : 'url(#arrow-down)';
  }

  return (
    <g
      onMouseMove={ev => {
        if (edgeIdx >= 0) {
          setHoveredEdge({
            idx: edgeIdx,
            x: ev.clientX,
            y: ev.clientY,
            bundleCount: data?.bundleCount
          });
        }
      }}
      onMouseLeave={() => {
        if (isHovered) setHoveredEdge(null);
      }}
      onClick={ev => {
        ev.stopPropagation();
        if (edgeIdx >= 0) selectEdge(edgeIdx);
      }}
      className="cursor-pointer"
    >
      <BaseEdge
        id={id}
        path={path}
        markerEnd={marker}
        style={{
          stroke,
          strokeWidth,
          opacity,
          strokeDasharray: data?.dotted ? '5 4' : undefined,
          transition: 'stroke 0.14s, opacity 0.14s, stroke-width 0.14s'
        }}
      />
      {/* Invisible wide hit path for smooth hover & click */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
    </g>
  );
});
