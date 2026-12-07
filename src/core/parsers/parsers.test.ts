import { describe, expect, it } from 'vitest';
import {
  mergeParsedIntoExisting,
  normalizeModel,
  parseDbtManifest,
  parseImportTextToRaw,
  parseSource,
  parseSqlToLineage
} from '../index';

describe('SQL & dbt Jinja parsers', () => {
  it('parses DDL, VIEW, INSERT, and joins with expressions', () => {
    const sql = `
      CREATE TABLE raw.orders (order_id INT, customer_id INT, subtotal DECIMAL, tax DECIMAL);
      CREATE TABLE raw.customers (customer_id INT, region VARCHAR);
      CREATE VIEW analytics.fct_orders AS
      SELECT o.order_id AS order_id, c.region AS customer_region, o.subtotal + o.tax AS total_amount
      FROM raw.orders o
      JOIN raw.customers c ON o.customer_id = c.customer_id;
    `;
    const raw = parseSqlToLineage(sql);
    const model = normalizeModel(raw);
    expect(model.tables.map(t => t.id)).toEqual(['orders', 'customers', 'fct_orders']);
    expect(model.edges.some(e => e.fromNode === 'orders' && e.toCol === 'total_amount')).toBe(true);
    expect(model.edges.some(e => e.fromNode === 'customers' && e.toCol === 'customer_region')).toBe(true);
  });

  it('parses dbt Jinja SQL with {{ config }}, {{ ref }}, {{ source }}, and target model name', () => {
    const sql = `
      {{ config(materialized='view') }}
      WITH base AS (
        SELECT o.order_id, c.customer_id
        FROM {{ ref('int_orders_enriched') }} o
        JOIN {{ source('crm', 'raw_customers') }} c ON o.order_id = c.customer_id
      )
      SELECT b.customer_id AS customer_id FROM base b
    `;
    const raw = parseImportTextToRaw(sql, null, 'fin_exec_revenue');
    const fin = raw.tables?.find(t => t.id === 'fin_exec_revenue');
    expect(fin?.layer).toBe('finance');
    expect(raw.tables?.some(t => t.id === 'int_orders_enriched')).toBe(true);
    expect(raw.tables?.some(t => t.id === 'raw_customers')).toBe(true);
    expect(raw.tables?.some(t => t.id === 'base')).toBe(false);
    expect(raw.edges?.some(e => String(e.from).startsWith('int_orders_enriched'))).toBe(true);
  });
});

describe('dbt schema.yml, manifest.json & incremental merge', () => {
  const STAGING_YML = `
version: 2
models:
  - name: stg_customers
    description: "Cleaned customers"
    columns:
      - name: customer_id
        data_tests: [unique, not_null]
  - name: stg_orders
    description: "Cleaned orders"
    columns:
      - name: order_id
        data_tests: [unique]
      - name: customer_id
        description: "Foreign key to stg_customers"
        data_tests:
          - relationships:
              to: ref('stg_customers')
              field: customer_id
`;

  const INTERMEDIATE_YML = `
version: 2
models:
  - name: int_orders_enriched
    description: "Enriched order records"
    columns:
      - name: order_id
        data_tests:
          - relationships:
              to: ref('stg_orders')
              field: order_id
      - name: customer_id
        description: "FK to stg_customers"
`;

  it('parses staging.yml directly and preserves cross-file refs on merge', () => {
    const m1 = parseSource(STAGING_YML);
    expect(m1.tables).toHaveLength(2);
    expect(m1.edges).toHaveLength(1);

    const parsedInt = parseImportTextToRaw(INTERMEDIATE_YML, m1.tables);
    const merged = mergeParsedIntoExisting(m1, parsedInt);
    expect(merged.addedTables).toBe(1);
    expect(merged.totalTables).toBe(3);

    const m2 = normalizeModel(merged.mergedRaw);
    expect(m2.byId.get('int_orders_enriched')?.layer).toBe('intermediate');
    expect(
      m2.edges.some(e => e.fromNode === 'stg_orders' && e.toNode === 'int_orders_enriched')
    ).toBe(true);
    expect(
      m2.edges.some(e => e.fromNode === 'stg_customers' && e.toNode === 'int_orders_enriched')
    ).toBe(true);
  });

  it('parses dbt manifest.json with sources, models, and exposures', () => {
    const raw = parseDbtManifest({
      metadata: { project_name: 'analytics_dbt', dbt_schema_version: 'v11' },
      sources: {
        'source.a.raw_users': {
          resource_type: 'source',
          name: 'raw_users',
          schema: 'raw',
          columns: { id: { name: 'id' } }
        }
      },
      nodes: {
        'model.a.stg_users': {
          resource_type: 'model',
          name: 'stg_users',
          schema: 'staging',
          depends_on: { nodes: ['source.a.raw_users'] },
          columns: { id: { name: 'id' } }
        },
        'model.a.fin_rev': {
          resource_type: 'model',
          name: 'fin_rev',
          schema: 'finance',
          depends_on: { nodes: ['model.a.stg_users'] },
          columns: { id: { name: 'id' } }
        }
      }
    });
    expect(raw.tables).toHaveLength(3);
    expect(raw.tables?.find(t => t.name === 'fin_rev')?.layer).toBe('finance');
    expect(raw.edges).toHaveLength(2);
  });

  it('auto-upgrades stale single-core dbt JSON into separate domain layers and cross-layer links', () => {
    const stale = {
      title: 'dbt Schema',
      layers: {
        source: { label: 'Source Systems', color: '#64748b' },
        staging: { label: 'Staging', color: '#0ea5e9' },
        core: { label: 'Core Warehouse', color: '#24eba8' }
      },
      tables: [
        { id: 'raw_orders', name: 'raw_orders', layer: 'source', columns: ['order_id', { name: 'customer_id', note: 'Foreign key to raw_customers' }] },
        { id: 'raw_customers', name: 'raw_customers', layer: 'source', columns: ['customer_id'] },
        { id: 'stg_orders', name: 'stg_orders', layer: 'staging', columns: ['order_id', 'customer_id'] },
        { id: 'stg_customers', name: 'stg_customers', layer: 'staging', columns: ['customer_id'] },
        { id: 'int_orders_enriched', name: 'int_orders_enriched', layer: 'core', meaning: 'Enriched orders', columns: ['order_id'] },
        { id: 'fct_orders', name: 'fct_orders', layer: 'core', columns: ['order_id'] },
        { id: 'fin_daily_revenue', name: 'fin_daily_revenue', layer: 'core', meaning: 'Daily order revenue', columns: ['order_date'] },
        { id: 'mkt_customer_segments', name: 'mkt_customer_segments', layer: 'core', meaning: 'Customer RFM segments', columns: ['customer_id'] }
      ],
      edges: []
    };
    const m = normalizeModel(stale);
    expect(m._autoUpgradedDbt).toBe(true);
    expect(m.byId.get('int_orders_enriched')?.layer).toBe('intermediate');
    expect(m.byId.get('fin_daily_revenue')?.layer).toBe('finance');
    expect(m.byId.get('mkt_customer_segments')?.layer).toBe('marketing');
    expect(m.byId.get('fct_orders')?.layer).toBe('core');
    expect(m.layers.core.color).toBe('#24eba8');
    expect(m.layers.finance.color).not.toBe(m.layers.core.color);
    expect(m.layers.marketing.color).not.toBe(m.layers.finance.color);
    expect(m.edges.some(e => e.fromNode === 'raw_orders' && e.toNode === 'stg_orders')).toBe(true);
    expect(m.edges.some(e => e.fromNode === 'raw_customers' && e.toNode === 'raw_orders')).toBe(true);
    expect(m.edges.some(e => e.fromNode === 'stg_orders' && e.toNode === 'int_orders_enriched')).toBe(true);
    expect(m.edges.some(e => e.fromNode === 'int_orders_enriched' && e.toNode === 'fct_orders')).toBe(true);
  });
});
