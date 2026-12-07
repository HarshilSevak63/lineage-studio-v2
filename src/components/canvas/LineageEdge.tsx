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
}

export type LineageFlowEdge = Edge<LineageEdgeData, 'lineageEdge'>;

export const LineageEdgePath = memo(function LineageEdgePath(props: EdgeProps<LineageFlowEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected } = props;
  const setHoveredEdge = useLineageStore(s => s.setHoveredEdge);
  const selectEdge = useLineageStore(s => s.selectEdge);
  const selectedEdgeIdx = useLineageStore(s => s.selectedEdgeIdx);
  const hoveredEdge = useLineageStore(s => s.hoveredEdge);

  const edgeIdx = data?.edgeIdx ?? -1;
  const isHovered = hoveredEdge?.idx === edgeIdx;
  const isSelected = selected || selectedEdgeIdx === edgeIdx;

  // Bow same-column / backward FK arcs cleanly into the right gutter instead of cutting across cards
  const sameOrBackCol = targetX < sourceX - 24 && Math.abs(sourceX - targetX) < 320;
  const path = sameOrBackCol
    ? `M ${sourceX} ${sourceY} C ${sourceX + 46} ${sourceY}, ${targetX + 46} ${targetY}, ${targetX} ${targetY}`
    : getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        curvature: 0.42
      })[0];

  const traceState = data?.traceState || 'muted';
  let stroke = 'var(--text-muted)';
  let strokeWidth = 1.4;
  let opacity = 0.48;
  let marker = 'url(#arrow-muted)';

  if (data?.diffStatus === 'added') {
    stroke = '#10b981';
    strokeWidth = 2.2;
    opacity = 0.95;
    marker = 'url(#arrow-down)';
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
    marker = 'url(#arrow-down)';
  }

  return (
    <g
      onMouseMove={ev => {
        if (edgeIdx >= 0) setHoveredEdge({ idx: edgeIdx, x: ev.clientX, y: ev.clientY });
      }}
      onMouseLeave={() => {
        if (hoveredEdge?.idx === edgeIdx) setHoveredEdge(null);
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
