import { describe, expect, it } from 'vitest';
import {
  autoLayout,
  buildExportSvg,
  buildMermaidCode,
  computeFocusedFlowPositions,
  computeHighlightState,
  computeModelDiff,
  decodeShareHash,
  encodeSharePayload,
  getColGraph,
  getNodeGraph,
  getLineageEndpoints,
  getDownstreamImpact,
  getEcommerceDataset,
  isTableVisible,
  normalizeModel
} from '../index';

describe('Domain autoLayout, traversal, diff & exporters', () => {
  it('aligns intra-layer FK siblings in same tier and puts core/finance/marketing in mart column', () => {
    const m = normalizeModel({
      tables: [
        { id: 'raw_customers', name: 'raw_customers', layer: 'source', columns: ['customer_id'] },
        { id: 'raw_orders', name: 'raw_orders', layer: 'source', columns: ['order_id', { name: 'customer_id', note: 'Foreign key to raw_customers' }] },
        { id: 'stg_customers', name: 'stg_customers', layer: 'staging', columns: ['customer_id'] },
        { id: 'stg_orders', name: 'stg_orders', layer: 'staging', columns: ['order_id', 'customer_id'] },
        { id: 'int_orders_enriched', name: 'int_orders_enriched', layer: 'intermediate', columns: ['order_id'] },
        { id: 'fct_orders', name: 'fct_orders', layer: 'core', columns: ['order_id'] },
        { id: 'fin_rev', name: 'fin_rev', layer: 'finance', meaning: 'Daily order revenue', columns: ['order_date'] },
        { id: 'mkt_seg', name: 'mkt_seg', layer: 'marketing', columns: ['customer_id'] }
      ],
      edges: [{ from: 'stg_customers.customer_id', to: 'stg_orders.customer_id' }]
    });
    autoLayout(m, true);
    expect(m.byId.get('raw_customers')?._rank).toBe(0);
    expect(m.byId.get('raw_orders')?._rank).toBe(0);
    expect(m.byId.get('stg_orders')?._rank).toBe(1);
    expect(m.byId.get('int_orders_enriched')?._rank).toBe(2);
    expect(m.byId.get('fct_orders')?._rank).toBe(3);
    expect(m.byId.get('fin_rev')?._rank).toBe(3);
    expect(m.byId.get('mkt_seg')?._rank).toBe(3);
    expect(m.byId.get('fin_rev')?.x).toBe(m.byId.get('fct_orders')?.x);
    expect(m.byId.get('mkt_seg')?.x).toBe(m.byId.get('fct_orders')?.x);
  });

  it('places downstream same-layer views in the next column with clear horizontal gap', () => {
    const m = normalizeModel({
      tables: [
        { id: 'vw_base', name: 'vw_base', layer: 'final', materialization: 'VIEW', columns: ['id'] },
        { id: 'vw_top', name: 'vw_top', layer: 'final', materialization: 'VIEW', columns: ['id'] }
      ],
      edges: [{ from: 'vw_base.id', to: 'vw_top.id' }]
    });
    autoLayout(m, true);
    const base = m.byId.get('vw_base')!;
    const top = m.byId.get('vw_top')!;
    expect(top._rank).toBe((base._rank ?? 0) + 1);
    expect(top.x! - base.x!).toBeGreaterThanOrEqual(400);
  });

  it('places downstream same-layer dbt models (including matching columns) in the next column', () => {
    const m = normalizeModel({
      tables: [
        { id: 'stg_events', name: 'stg_events', layer: 'staging', platform: 'dbt', columns: ['event_id'] },
        { id: 'int_quality', name: 'int_quality', layer: 'intermediate', platform: 'dbt', columns: ['event_id'] },
        { id: 'int_accepted', name: 'int_accepted', layer: 'intermediate', platform: 'dbt', columns: ['event_id'] }
      ],
      edges: [
        { from: 'stg_events.event_id', to: 'int_quality.event_id' },
        { from: 'stg_events.event_id', to: 'int_accepted.event_id' },
        { from: 'int_quality.event_id', to: 'int_accepted.event_id' }
      ]
    });
    autoLayout(m, true);
    const stg = m.byId.get('stg_events')!;
    const quality = m.byId.get('int_quality')!;
    const accepted = m.byId.get('int_accepted')!;
    expect(quality._rank).toBe(2);
    expect(accepted._rank).toBe(3);
    expect(accepted.x! - quality.x!).toBeGreaterThanOrEqual(400);
    expect(quality.x!).toBeGreaterThan(stg.x!);
  });

  it('places mart downstream of fct_orders left-to-right even without explicit rank hints', () => {
    const m = normalizeModel({
      tables: [
        { id: 'raw_orders', name: 'raw_orders', layer: 'source', columns: ['order_id'] },
        { id: 'stg_orders', name: 'stg_orders', layer: 'staging', columns: ['order_id'] },
        { id: 'fct_orders', name: 'fct_orders', layer: 'core', columns: ['order_id'] },
        { id: 'mart_daily_revenue', name: 'mart_daily_revenue', layer: 'mart', columns: ['order_id'] },
        { id: 'exec_revenue_dashboard', name: 'exec_revenue_dashboard', layer: 'final', columns: ['order_id'] }
      ],
      edges: [
        { from: 'raw_orders.order_id', to: 'stg_orders.order_id' },
        { from: 'stg_orders.order_id', to: 'fct_orders.order_id' },
        { from: 'fct_orders.order_id', to: 'mart_daily_revenue.order_id' },
        { from: 'mart_daily_revenue.order_id', to: 'exec_revenue_dashboard.order_id' }
      ]
    });
    autoLayout(m, true);
    expect((m.byId.get('fct_orders')?.x ?? 0)).toBeGreaterThan(m.byId.get('stg_orders')?.x ?? 0);
    expect((m.byId.get('mart_daily_revenue')?.x ?? 0)).toBeGreaterThan(m.byId.get('fct_orders')?.x ?? 0);
    expect((m.byId.get('exec_revenue_dashboard')?.x ?? 0)).toBeGreaterThan(m.byId.get('mart_daily_revenue')?.x ?? 0);
  });

  it('bounds column lineage by hop depth and calculates downstream impact', () => {
    const m = normalizeModel(getEcommerceDataset());
    const all = getColGraph(m, 'fct_orders', 'net_revenue_usd', Infinity);
    const hop1 = getColGraph(m, 'fct_orders', 'net_revenue_usd', 1);
    expect(all.nodes.size).toBeGreaterThan(hop1.nodes.size);
    expect(hop1.upEdges.size).toBe(2);
    expect(hop1.downEdges.size).toBe(2);

    const impact = getDownstreamImpact(m, 'src_orders', 'gross_amount');
    expect(impact.tableCount).toBe(4);
    expect(impact.colCount).toBe(6);
    expect(impact.maxDepth).toBe(4);
    expect(impact.terminals).toHaveLength(2);
  });

  it('lists distinct direct neighbors by table or by column for the lineage footer', () => {
    const { edges } = normalizeModel(getEcommerceDataset());
    const table = getLineageEndpoints(edges, 'fct_orders');
    const column = getLineageEndpoints(edges, 'fct_orders', 'net_revenue_usd');
    expect(table.down.map(item => item.node)).toEqual(['mart_rev']);
    expect(column.up).toEqual([
      { node: 'stg_orders', column: 'net_amount_local' },
      { node: 'src_fx', column: 'usd_rate' }
    ]);
    expect(column.down).toEqual([
      { node: 'mart_rev', column: 'total_revenue_usd' },
      { node: 'mart_rev', column: 'avg_order_value_usd' }
    ]);
    expect(getLineageEndpoints(edges, null, undefined, 0).up).toEqual([
      { node: edges[0].fromNode, column: edges[0].fromCol }
    ]);
  });

  it('excludes isolated tables and cycles from the overview endpoints', () => {
    const { edges } = normalizeModel({
      tables: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, columns: ['id'] })),
      edges: [{ from: 'a.id', to: 'b.id' }, { from: 'c.id', to: 'd.id' }, { from: 'd.id', to: 'c.id' }]
    });
    expect(getLineageEndpoints(edges, null)).toEqual({ up: [{ node: 'a' }], down: [{ node: 'b' }] });
  });

  it('computes structural diff between baseline and updated diagram', () => {
    const base = normalizeModel(getEcommerceDataset());
    const curRaw = getEcommerceDataset();
    curRaw.tables = curRaw.tables!.filter(t => t.id !== 'src_fx');
    curRaw.tables!.push({ id: 'bi_finance', name: 'bi_finance', layer: 'final', columns: ['net_revenue_usd'] });
    curRaw.edges!.push({ from: 'mart_rev.total_revenue_usd', to: 'bi_finance.net_revenue_usd' });
    const cur = normalizeModel(curRaw);

    const diff = computeModelDiff(cur, base);
    expect(diff.addedNodes.has('bi_finance')).toBe(true);
    expect(diff.removedNodes.has('src_fx')).toBe(true);
    expect(diff.mergedModel.byId.has('src_fx')).toBe(true);
    expect(diff.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'Table', status: 'Removed', node: 'src_fx' }),
      expect.objectContaining({ kind: 'Connection', status: 'Added', node: 'bi_finance', column: 'net_revenue_usd' })
    ]));
  });

  it('reports changed column metadata with both versions and ignores diagram positions', () => {
    const table = { id: 'payments', columns: [{ name: 'amount', dataType: 'INT' }] };
    const before = normalizeModel({ tables: [table] });
    const after = normalizeModel({ tables: [{ ...table, columns: [{ name: 'amount', dataType: 'DECIMAL' }] }] });
    after.tables[0].x = 500;
    const diff = computeModelDiff(after, before);
    expect(diff.changes).toEqual([{
      kind: 'Column', status: 'Modified', node: 'payments', column: 'amount', label: 'payments.amount',
      details: [{ field: 'dataType', before: 'INT', after: 'DECIMAL' }]
    }]);
    expect(computeModelDiff(after, after).changes).toEqual([]);
  });

  it('generates SVG, Mermaid, and share URL payloads in both themes', async () => {
    const m = normalizeModel(getEcommerceDataset());
    autoLayout(m, true);
    const hs = computeHighlightState(m, {
      selectedCol: null,
      selectedNodeId: null,
      hoveredNodeId: null,
      searchQuery: '',
      hiddenLayers: new Set(),
      maxHops: Infinity
    });

    const mmd = buildMermaidCode(m, hs, new Set(), false);
    expect(mmd.code.startsWith('flowchart LR')).toBe(true);
    expect(mmd.tableCount).toBe(8);

    const svgDark = buildExportSvg(m, hs, new Set(), false, 'dark');
    const svgLight = buildExportSvg(m, hs, new Set(), false, 'light');
    expect(svgDark.svgString).toContain('#12151A');
    expect(svgLight.svgString).toContain('#F6F7F9');

    const payload = JSON.stringify({ ok: true, name: 'lineage' });
    const encoded = await encodeSharePayload(payload);
    const decoded = await decodeShareHash('#d=' + encoded);
    expect(decoded).toBe(payload);

    // Regression test for >64 KB payloads that previously deadlocked CompressionStream
    const largePayload = JSON.stringify({
      tables: Array.from({ length: 400 }, (_, i) => ({
        id: `tbl_${i}`,
        name: `table_with_many_columns_${i}`,
        columns: Array.from({ length: 12 }, (_, c) => `column_${c}_${i}`)
      }))
    });
    expect(largePayload.length).toBeGreaterThan(80_000);
    const largeEncoded = await encodeSharePayload(largePayload);
    const largeDecoded = await decodeShareHash('#d=' + largeEncoded);
    expect(largeDecoded).toBe(largePayload);
  });

  it('traces full upstream and downstream column lineage when searching a column name', () => {
    const m = normalizeModel({
      tables: [
        { id: 'src_tbl', name: 'src_tbl', layer: 'source', columns: ['raw_title', 'other_col'] },
        { id: 'mid_tbl', name: 'mid_tbl', layer: 'staging', columns: ['movie_title', 'unused'] },
        { id: 'rpt_tbl', name: 'rpt_tbl', layer: 'final', columns: ['headline', 'extra'] },
        { id: 'unrelated_tbl', name: 'unrelated_tbl', layer: 'source', columns: ['foo'] }
      ],
      edges: [
        { from: 'src_tbl.raw_title', to: 'mid_tbl.movie_title' },
        { from: 'mid_tbl.movie_title', to: 'rpt_tbl.headline' }
      ]
    });

    const hs = computeHighlightState(m, {
      selectedCol: null,
      selectedNodeId: null,
      hoveredNodeId: null,
      searchQuery: 'movie_title',
      hiddenLayers: new Set(),
      maxHops: Infinity
    });

    expect(hs.mode).toBe('search');
    expect(hs.nodes).toEqual(new Set(['src_tbl', 'mid_tbl', 'rpt_tbl']));
    expect(hs.upKeys.has('src_tbl::raw_title')).toBe(true);
    expect(hs.downKeys.has('rpt_tbl::headline')).toBe(true);
    expect(hs.upEdges.has(0)).toBe(true);
    expect(hs.downEdges.has(1)).toBe(true);

    const visible = m.tables.filter(t => hs.nodes.has(t.id));
    const focused = computeFocusedFlowPositions(visible, m.edges, hs);
    const srcPos = focused.get('src_tbl')!;
    const midPos = focused.get('mid_tbl')!;
    const rptPos = focused.get('rpt_tbl')!;
    expect(srcPos.x).toBeLessThan(midPos.x);
    expect(midPos.x).toBeLessThan(rptPos.x);
    expect(srcPos.y).toBe(midPos.y);
    expect(midPos.y).toBe(rptPos.y);
  });

  it('combines neighboring matches in a 235-table search at each hop limit', () => {
    const model = normalizeModel({
      tables: Array.from({ length: 235 }, (_, i) => ({
        id: 't' + i, name: 'table_' + i, layer: i === 120 ? 'hidden' : 'core',
        columns: ['field', 'other']
      })),
      edges: Array.from({ length: 234 }, (_, i) => ({ from: 't' + i + '.field', to: 't' + (i + 1) + '.field' }))
    });
    const hiddenLayers = new Set(['hidden']);
    for (const maxHops of [1, 3, Infinity]) {
      for (const searchQuery of ['table_11', 'field']) {
        const hs = computeHighlightState(model, {
          selectedCol: null, selectedNodeId: null, hoveredNodeId: null, searchQuery, maxHops, hiddenLayers
        });
        const matches = model.tables.filter(t => !hiddenLayers.has(t.layer) &&
          (searchQuery === 'field' || t.name.includes(searchQuery)));
        const paths = matches.map(t => searchQuery === 'field'
          ? getColGraph(model, t.id, 'field', maxHops, hiddenLayers)
          : getNodeGraph(model, t.id, maxHops, hiddenLayers));
        expect(hs.nodes).toEqual(new Set(paths.flatMap(g => [...g.nodes])));
        expect(hs.upEdges).toEqual(new Set(paths.flatMap(g => [...g.upEdges])));
        expect(hs.downEdges).toEqual(new Set(paths.flatMap(g => [...g.downEdges])));
        expect(hs.nodes.has('t120')).toBe(false);
      }
    }
  });

  it('preserves a focused search on hover and exports only matching edges', () => {
    const model = normalizeModel(getEcommerceDataset());
    const hs = computeHighlightState(model, {
      selectedCol: null,
      selectedNodeId: null,
      hoveredNodeId: 'fct_orders',
      searchQuery: 'gross_amount',
      hiddenLayers: new Set(),
      maxHops: Infinity
    });
    expect(hs.mode).toBe('search');
    const mmd = buildMermaidCode(model, hs, new Set(), true);
    expect(mmd.tableCount).toBe(5);
    expect(mmd.edgeCount).toBe(7);
    expect(mmd.code).not.toContain('customer_id');
    expect(buildMermaidCode(model, hs, new Set(), false).edgeCount).toBe(27);
  });

  it('uses progressive tiers and branch visibility consistently', () => {
    const model = normalizeModel(getEcommerceDataset());
    autoLayout(model, true);
    const view = {
      hiddenNodes: new Set(['src_fx']),
      hiddenLayers: new Set<string>(),
      progressiveEnabled: true,
      revealedMaxTier: 0
    };
    const visible = () => model.tables.filter(t => isTableVisible(t, view)).map(t => t.id);
    expect(visible()).toEqual(['src_orders', 'src_items']);
    view.revealedMaxTier = 1;
    expect(visible()).toContain('stg_orders');
    view.hiddenLayers.add('staging');
    expect(visible()).toEqual(['src_orders', 'src_items']);
  });

  it('spaces exported rows by their expanded height without mutating canvas positions', () => {
    const model = normalizeModel(getEcommerceDataset());
    autoLayout(model, true);
    const before = model.tables.map(t => t.y);
    const hs = computeHighlightState(model, {
      selectedCol: null, selectedNodeId: null, hoveredNodeId: null,
      searchQuery: '', hiddenLayers: new Set(), maxHops: Infinity
    });
    const { svgString } = buildExportSvg(model, hs, new Set(), true, 'dark');
    const cards = [...svgString.matchAll(/<g opacity="[^"]+"><rect x="([\d.]+)" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g)];
    expect(cards).toHaveLength(8);
    const bottom = new Map<string, number>();
    for (const [, x, y, height] of cards) {
      expect(Number(y)).toBeGreaterThan(bottom.get(x) ?? 0);
      bottom.set(x, Number(y) + Number(height));
    }
    expect(model.tables.map(t => t.y)).toEqual(before);
  });
});
