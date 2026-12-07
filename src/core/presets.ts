import { DEFAULT_LAYERS } from './layers';
import type { RawLineageData } from './types';

export type PresetKey = 'ecommerce' | 'saas';

export function getEcommerceDataset(): RawLineageData {
  return {
    title: 'E-Commerce Revenue Pipeline',
    description: 'Column-level flow from operational orders & FX rates to the Executive Revenue Dashboard',
    layers: DEFAULT_LAYERS,
    tables: [
      {
        id: 'src_orders',
        name: 'raw_orders',
        schema: 'postgres.public',
        layer: 'source',
        platform: 'postgres',
        materialization: 'TABLE',
        tags: ['transactional', 'core'],
        rank: 0,
        meaning: 'Transactional Order Header',
        notes: 'Operational PostgreSQL table capturing checkout orders.',
        columns: [
          { name: 'order_id', dataType: 'UUID', isPk: true, note: 'Primary key UUID' },
          { name: 'customer_id', dataType: 'BIGINT', isFk: true, note: 'FK to customers' },
          { name: 'currency_code', dataType: 'CHAR(3)', note: 'ISO 4217 currency' },
          { name: 'gross_amount', dataType: 'DECIMAL(18,2)', note: 'Pre-discount total' },
          { name: 'discount_amount', dataType: 'DECIMAL(18,2)', note: 'Promo code deduction' },
          { name: 'created_at', dataType: 'TIMESTAMPTZ', note: 'UTC checkout timestamp' }
        ]
      },
      {
        id: 'src_items',
        name: 'raw_order_items',
        schema: 'postgres.public',
        layer: 'source',
        rank: 0,
        meaning: 'Order Line Items',
        notes: 'Line-level SKU quantities and unit prices.',
        columns: [
          { name: 'item_id', note: 'Line item PK' },
          { name: 'order_id', note: 'FK to raw_orders' },
          { name: 'sku', note: 'Product SKU' },
          { name: 'quantity', note: 'Units purchased' },
          { name: 'unit_price', note: 'Price per unit' }
        ]
      },
      {
        id: 'src_fx',
        name: 'fx_rates_daily',
        schema: 's3.reference',
        layer: 'source',
        rank: 0,
        meaning: 'Daily FX Exchange Rates',
        notes: 'ECB daily closing rates normalized to USD.',
        columns: ['rate_date', 'currency_code', { name: 'usd_rate', note: 'Multiplier to USD' }]
      },
      {
        id: 'stg_orders',
        name: 'stg_orders',
        schema: 'analytics.staging',
        layer: 'staging',
        platform: 'dbt',
        materialization: 'VIEW',
        tags: ['cleaned'],
        rank: 1,
        meaning: 'Cleaned & Deduplicated Orders',
        notes: 'dbt staging model casting types and filtering test orders.',
        columns: [
          { name: 'order_id', dataType: 'VARCHAR', isPk: true },
          { name: 'customer_id', dataType: 'BIGINT', isFk: true },
          { name: 'currency_code', dataType: 'VARCHAR(3)' },
          { name: 'net_amount_local', dataType: 'DECIMAL(18,2)', note: 'gross_amount - discount_amount' },
          { name: 'order_date', dataType: 'DATE', note: 'DATE(created_at)' }
        ]
      },
      {
        id: 'stg_items',
        name: 'stg_order_items',
        schema: 'analytics.staging',
        layer: 'staging',
        rank: 1,
        meaning: 'Cleaned Order Line Items',
        notes: 'Computes extended line revenue before tax.',
        columns: ['order_id', 'sku', { name: 'line_revenue_local', note: 'quantity * unit_price' }]
      },
      {
        id: 'fct_orders',
        name: 'fct_orders',
        schema: 'analytics.core',
        layer: 'core',
        platform: 'snowflake',
        materialization: 'INCREMENTAL',
        tags: ['gold', 'finance'],
        rank: 2,
        meaning: 'Core Orders Fact Table',
        notes: 'Joins stg_orders with fx_rates_daily and aggregates item counts.',
        columns: [
          { name: 'order_id', dataType: 'VARCHAR', isPk: true },
          { name: 'customer_id', dataType: 'NUMBER(38,0)', isFk: true },
          { name: 'order_date', dataType: 'DATE' },
          { name: 'net_revenue_usd', dataType: 'NUMBER(18,2)', note: 'net_amount_local * usd_rate' },
          { name: 'total_units', dataType: 'NUMBER(18,0)', note: 'SUM(quantity) per order' }
        ]
      },
      {
        id: 'mart_rev',
        name: 'mart_daily_revenue',
        schema: 'analytics.marts',
        layer: 'mart',
        rank: 3,
        meaning: 'Daily Revenue & AOV Mart',
        notes: 'Aggregates daily USD revenue, order volume, and average order value.',
        columns: [
          'order_date',
          { name: 'total_revenue_usd', note: 'SUM(net_revenue_usd)' },
          { name: 'order_count', note: 'COUNT(DISTINCT order_id)' },
          { name: 'avg_order_value_usd', note: 'total_revenue_usd / order_count' },
          { name: 'units_sold', note: 'SUM(total_units)' }
        ]
      },
      {
        id: 'bi_exec',
        name: 'exec_revenue_dashboard',
        schema: 'bi.looker',
        layer: 'final',
        rank: 4,
        meaning: 'Executive Revenue Dashboard',
        notes: 'Primary KPI tiles for finance & leadership.',
        columns: ['report_date', 'net_revenue_usd', 'orders', 'aov_usd', 'units_sold']
      }
    ],
    edges: [
      { from: 'src_orders.order_id', to: 'stg_orders.order_id', note: 'Direct 1:1 primary key mapping' },
      { from: 'src_orders.customer_id', to: 'stg_orders.customer_id' },
      { from: 'src_orders.currency_code', to: 'stg_orders.currency_code' },
      { from: 'src_orders.gross_amount', to: 'stg_orders.net_amount_local', note: 'gross_amount - COALESCE(discount_amount, 0)' },
      { from: 'src_orders.discount_amount', to: 'stg_orders.net_amount_local', note: 'Subtracted from gross_amount' },
      { from: 'src_orders.created_at', to: 'stg_orders.order_date', note: 'CAST(created_at AS DATE)' },
      { from: 'src_items.order_id', to: 'stg_items.order_id' },
      { from: 'src_items.sku', to: 'stg_items.sku' },
      { from: 'src_items.quantity', to: 'stg_items.line_revenue_local', note: 'quantity * unit_price' },
      { from: 'src_items.unit_price', to: 'stg_items.line_revenue_local', note: 'quantity * unit_price' },
      { from: 'stg_orders.order_id', to: 'fct_orders.order_id' },
      { from: 'stg_orders.customer_id', to: 'fct_orders.customer_id' },
      { from: 'stg_orders.order_date', to: 'fct_orders.order_date' },
      { from: 'stg_orders.net_amount_local', to: 'fct_orders.net_revenue_usd', note: 'net_amount_local * fx_rates_daily.usd_rate' },
      { from: 'src_fx.usd_rate', to: 'fct_orders.net_revenue_usd', dotted: true, note: 'FX lookup on currency_code & order_date' },
      { from: 'stg_items.order_id', to: 'fct_orders.total_units', dotted: true, note: 'SUM(quantity) grouped by order_id' },
      { from: 'fct_orders.order_date', to: 'mart_rev.order_date' },
      { from: 'fct_orders.net_revenue_usd', to: 'mart_rev.total_revenue_usd', note: 'SUM(net_revenue_usd) per day' },
      { from: 'fct_orders.order_id', to: 'mart_rev.order_count', note: 'COUNT(DISTINCT order_id)' },
      { from: 'fct_orders.net_revenue_usd', to: 'mart_rev.avg_order_value_usd', note: 'SUM(net_revenue_usd) / COUNT(DISTINCT order_id)' },
      { from: 'fct_orders.order_id', to: 'mart_rev.avg_order_value_usd', dotted: true, note: 'Denominator: distinct order count' },
      { from: 'fct_orders.total_units', to: 'mart_rev.units_sold', note: 'SUM(total_units) per day' },
      { from: 'mart_rev.order_date', to: 'bi_exec.report_date' },
      { from: 'mart_rev.total_revenue_usd', to: 'bi_exec.net_revenue_usd' },
      { from: 'mart_rev.order_count', to: 'bi_exec.orders' },
      { from: 'mart_rev.avg_order_value_usd', to: 'bi_exec.aov_usd' },
      { from: 'mart_rev.units_sold', to: 'bi_exec.units_sold' }
    ]
  };
}

export function getSaasDataset(): RawLineageData {
  return {
    title: 'SaaS Customer 360',
    description: 'Unifying CRM accounts, Stripe subscriptions, and product telemetry into a Customer Health Score',
    layers: DEFAULT_LAYERS,
    tables: [
      {
        id: 'crm_acct',
        name: 'salesforce_accounts',
        schema: 'fivetran.crm',
        layer: 'source',
        rank: 0,
        meaning: 'CRM Account Master',
        columns: ['account_id', 'account_name', 'industry', 'csm_owner']
      },
      {
        id: 'stripe_sub',
        name: 'stripe_subscriptions',
        schema: 'fivetran.billing',
        layer: 'source',
        rank: 0,
        meaning: 'Active & Churned Subscriptions',
        columns: ['subscription_id', 'account_id', 'plan_tier', 'mrr_cents', 'status']
      },
      {
        id: 'app_events',
        name: 'product_events',
        schema: 'segment.prod',
        layer: 'source',
        rank: 0,
        meaning: 'Application Telemetry Events',
        columns: ['event_id', 'account_id', 'user_id', 'event_ts']
      },
      {
        id: 'stg_billing',
        name: 'stg_account_mrr',
        schema: 'dw.staging',
        layer: 'staging',
        rank: 1,
        meaning: 'Normalized Account MRR',
        columns: ['account_id', 'plan_tier', { name: 'mrr_usd', note: 'mrr_cents / 100.0' }, 'is_active']
      },
      {
        id: 'stg_usage',
        name: 'stg_weekly_active_users',
        schema: 'dw.staging',
        layer: 'staging',
        rank: 1,
        meaning: 'Weekly Active Users per Account',
        columns: ['account_id', { name: 'wau_count', note: 'COUNT(DISTINCT user_id) last 7d' }, 'last_active_ts']
      },
      {
        id: 'dim_c360',
        name: 'dim_customer_360',
        schema: 'dw.core',
        layer: 'core',
        rank: 2,
        meaning: 'Unified Customer 360 Dimension',
        columns: ['account_id', 'account_name', 'csm_owner', 'plan_tier', 'mrr_usd', 'wau_count']
      },
      {
        id: 'mart_health',
        name: 'mart_customer_health',
        schema: 'dw.marts',
        layer: 'mart',
        rank: 3,
        meaning: 'Customer Health & Churn Risk',
        columns: [
          'account_id',
          'account_name',
          'mrr_usd',
          { name: 'health_score', note: 'Weighted score from WAU & active billing' },
          { name: 'risk_tier', note: 'Healthy / Watch / At Risk' }
        ]
      },
      {
        id: 'cs_alerts',
        name: 'cs_renewal_alerts',
        schema: 'bi.alerts',
        layer: 'final',
        rank: 4,
        meaning: 'CSM Slack & Dashboard Alerts',
        columns: ['account_name', 'csm_owner', 'mrr_usd', 'health_score', 'risk_tier']
      }
    ],
    edges: [
      { from: 'stripe_sub.account_id', to: 'stg_billing.account_id' },
      { from: 'stripe_sub.plan_tier', to: 'stg_billing.plan_tier' },
      { from: 'stripe_sub.mrr_cents', to: 'stg_billing.mrr_usd', note: 'mrr_cents / 100.0' },
      { from: 'stripe_sub.status', to: 'stg_billing.is_active', note: "status IN ('active', 'trialing')" },
      { from: 'app_events.account_id', to: 'stg_usage.account_id' },
      { from: 'app_events.user_id', to: 'stg_usage.wau_count', note: 'COUNT(DISTINCT user_id) over 7d window' },
      { from: 'app_events.event_ts', to: 'stg_usage.last_active_ts', note: 'MAX(event_ts)' },
      { from: 'crm_acct.account_id', to: 'dim_c360.account_id' },
      { from: 'crm_acct.account_name', to: 'dim_c360.account_name' },
      { from: 'crm_acct.csm_owner', to: 'dim_c360.csm_owner' },
      { from: 'stg_billing.plan_tier', to: 'dim_c360.plan_tier' },
      { from: 'stg_billing.mrr_usd', to: 'dim_c360.mrr_usd' },
      { from: 'stg_usage.wau_count', to: 'dim_c360.wau_count' },
      { from: 'dim_c360.account_id', to: 'mart_health.account_id' },
      { from: 'dim_c360.account_name', to: 'mart_health.account_name' },
      { from: 'dim_c360.mrr_usd', to: 'mart_health.mrr_usd' },
      { from: 'dim_c360.wau_count', to: 'mart_health.health_score', note: 'Normalized WAU usage component (70% weight)' },
      { from: 'stg_billing.is_active', to: 'mart_health.health_score', dotted: true, note: 'Active billing multiplier (30% weight)' },
      { from: 'mart_health.health_score', to: 'mart_health.risk_tier', dotted: true, note: 'CASE WHEN >=75 Healthy WHEN >=45 Watch ELSE At Risk' },
      { from: 'dim_c360.account_name', to: 'cs_alerts.account_name' },
      { from: 'dim_c360.csm_owner', to: 'cs_alerts.csm_owner' },
      { from: 'mart_health.mrr_usd', to: 'cs_alerts.mrr_usd' },
      { from: 'mart_health.health_score', to: 'cs_alerts.health_score' },
      { from: 'mart_health.risk_tier', to: 'cs_alerts.risk_tier' }
    ]
  };
}

export function getPresetSource(key: PresetKey): string {
  const ds = key === 'saas' ? getSaasDataset() : getEcommerceDataset();
  return JSON.stringify(ds, null, 2);
}
