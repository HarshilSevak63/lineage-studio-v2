import { beforeEach, describe, expect, it } from 'vitest';
import { getPresetSource } from '../core';
import { useLineageStore } from './useLineageStore';

describe('useLineageStore & Zundo Undo/Redo', () => {
  beforeEach(() => {
    useLineageStore.setState({ initialized: false });
    useLineageStore.getState().loadPreset('ecommerce');
    useLineageStore.temporal.getState().clear();
  });

  it('loads ecommerce and saas presets cleanly', () => {
    expect(useLineageStore.getState().model.tables).toHaveLength(8);
    expect(useLineageStore.getState().model.edges).toHaveLength(27);

    useLineageStore.getState().loadPreset('saas');
    expect(useLineageStore.getState().model.title).toBe('SaaS Customer 360');
    expect(useLineageStore.getState().model.tables).toHaveLength(8);
  });

  it('supports visual mutations (add/connect/delete) with full Undo/Redo history', () => {
    const store = useLineageStore.getState();
    const tid = store.addTable({
      name: 'fin_audit_log',
      schema: 'dw.finance',
      layer: 'finance',
      meaning: 'Audit trail',
      columns: ['audit_id', 'order_id']
    });
    expect(tid).toBe('fin_audit_log');
    expect(useLineageStore.getState().model.tables).toHaveLength(9);

    const addedCol = useLineageStore.getState().addColumn('fin_audit_log', 'amount_usd');
    expect(addedCol).toBe(true);
    expect(useLineageStore.getState().model.byId.get('fin_audit_log')?.cols).toHaveLength(3);

    const connected = useLineageStore.getState().connectEdge({
      fromNode: 'fct_orders',
      fromCol: 'order_id',
      toNode: 'fin_audit_log',
      toCol: 'order_id',
      note: 'Audit FK'
    });
    expect(connected).toBe(true);
    expect(useLineageStore.getState().model.edges).toHaveLength(28);

    // Delete table removes edges too
    useLineageStore.getState().deleteTable('fin_audit_log');
    expect(useLineageStore.getState().model.tables).toHaveLength(8);
    expect(useLineageStore.getState().model.edges).toHaveLength(27);

    // Undo restores fin_audit_log + its columns + connected edge
    useLineageStore.temporal.getState().undo();
    expect(useLineageStore.getState().model.tables).toHaveLength(9);
    expect(useLineageStore.getState().model.edges).toHaveLength(28);
    expect(useLineageStore.getState().model.byId.get('fin_audit_log')?.cols).toHaveLength(3);

    // Redo re-deletes cleanly
    useLineageStore.temporal.getState().redo();
    expect(useLineageStore.getState().model.tables).toHaveLength(8);
    expect(useLineageStore.getState().model.edges).toHaveLength(27);
  });

  it('customizes layer color, toggles filters, and runs diff mode', () => {
    useLineageStore.getState().setLayerColor('staging', '#14b8a6');
    expect(useLineageStore.getState().model.layers.staging.color).toBe('#14b8a6');

    useLineageStore.getState().toggleLayerHidden('final');
    expect(useLineageStore.getState().hiddenLayers.has('final')).toBe(true);
    useLineageStore.getState().showAllLayers();
    expect(useLineageStore.getState().hiddenLayers.size).toBe(0);

    const baseline = getPresetSource('saas');
    useLineageStore.getState().enterDiffMode(baseline);
    expect(useLineageStore.getState().diffState).not.toBeNull();
    useLineageStore.getState().exitDiffMode();
    expect(useLineageStore.getState().diffState).toBeNull();
  });

  it('steps progressively through layer tiers and preserves platform/tags/dataTypes', () => {
    const srcOrders = useLineageStore.getState().model.byId.get('src_orders');
    expect(srcOrders?.platform).toBe('postgres');
    expect(srcOrders?.tags).toContain('transactional');
    expect(srcOrders?.cols[0].dataType).toBe('UUID');
    expect(srcOrders?.cols[0].isPk).toBe(true);

    useLineageStore.getState().setProgressiveMode(true);
    expect(useLineageStore.getState().progressiveEnabled).toBe(true);
    expect(useLineageStore.getState().revealedMaxTier).toBe(0);

    useLineageStore.getState().revealNextTier();
    expect(useLineageStore.getState().revealedMaxTier).toBe(1);

    useLineageStore.getState().revealNextTier();
    expect(useLineageStore.getState().revealedMaxTier).toBe(2);

    useLineageStore.getState().collapseToFirstTier();
    expect(useLineageStore.getState().revealedMaxTier).toBe(0);
  });

  it('reflows lower tables when expanding tables with >10 columns without polluting undo history', () => {
    const manyCols = Array.from({ length: 18 }, (_, i) => `col_${i + 1}`);
    useLineageStore.getState().importReplace({
      tables: [
        { id: 't_top', name: 't_top', layer: 'source', columns: manyCols },
        { id: 't_bottom', name: 't_bottom', layer: 'source', columns: ['id', 'val'] }
      ],
      edges: []
    });
    useLineageStore.temporal.getState().clear();

    const yBefore = useLineageStore.getState().model.byId.get('t_bottom')?.y ?? 0;
    useLineageStore.getState().toggleNodeExpanded('t_top');
    const yExpanded = useLineageStore.getState().model.byId.get('t_bottom')?.y ?? 0;
    expect(useLineageStore.getState().expandedNodes.has('t_top')).toBe(true);
    expect(yExpanded).toBeGreaterThan(yBefore + 180);
    expect(useLineageStore.temporal.getState().pastStates).toHaveLength(0);

    useLineageStore.getState().collapseAllColumns();
    const yCollapsed = useLineageStore.getState().model.byId.get('t_bottom')?.y ?? 0;
    expect(useLineageStore.getState().expandedNodes.size).toBe(0);
    expect(yCollapsed).toBe(yBefore);
  });
});
