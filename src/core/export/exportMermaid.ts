import type { HighlightState, LineageModel, TableNode } from '../types';

export interface MermaidExportResult {
  code: string;
  tableCount: number;
  edgeCount: number;
}

export function buildMermaidCode(
  model: LineageModel,
  hs: HighlightState,
  hiddenLayers: Set<string>,
  hideUnrelated: boolean
): MermaidExportResult {
  const visibleTables = model.tables.filter(
    t => !hiddenLayers.has(t.layer) && !(hideUnrelated && hs.mode !== 'all' && !hs.nodes.has(t.id))
  );
  const visibleIds = new Set(visibleTables.map(t => t.id));
  const safeId = (id: string) => 'n_' + String(id).replace(/[^a-zA-Z0-9_]/g, '_');
  const safeLabel = (s: unknown) => String(s ?? '').replace(/"/g, "'");

  const lines: string[] = ['flowchart LR'];
  const byLayer = new Map<string, TableNode[]>();
  visibleTables.forEach(t => {
    const lk = t.layer || 'core';
    if (!byLayer.has(lk)) byLayer.set(lk, []);
    byLayer.get(lk)!.push(t);
  });

  byLayer.forEach((tbls, lk) => {
    const layerInfo = model.layers[lk] || { label: lk };
    lines.push(`  subgraph ${safeId('layer_' + lk)}["${safeLabel(layerInfo.label)}"]`);
    tbls.forEach(t => {
      const sub = t.schema ? `<br/><small>${safeLabel(t.schema)}</small>` : '';
      lines.push(`    ${safeId(t.id)}["${safeLabel(t.name)}${sub}"]`);
    });
    lines.push('  end');
  });

  let edgeCount = 0;
  model.edges.forEach((ed, idx) => {
    if (!visibleIds.has(ed.fromNode) || !visibleIds.has(ed.toNode)) return;
    if (hideUnrelated && (hs.mode === 'node' || hs.mode === 'col' || hs.mode === 'search')) {
      if (!hs.upEdges.has(idx) && !hs.downEdges.has(idx)) return;
    }
    const arrow = ed.dotted ? '-.->' : '-->';
    const lbl =
      ed.fromCol || ed.toCol
        ? `|"${safeLabel(ed.fromCol || '*')} → ${safeLabel(ed.toCol || '*')}"|`
        : '';
    lines.push(`  ${safeId(ed.fromNode)} ${arrow}${lbl} ${safeId(ed.toNode)}`);
    edgeCount++;
  });

  return { code: lines.join('\n'), tableCount: visibleTables.length, edgeCount };
}
