import type { LayerSpec, TableNode } from './types';

export const NODE_W = 268;
export const COL_GAP = 440;
export const ROW_GAP = 40;
export const DEFAULT_VISIBLE_COLS = 10;

export interface TableVisibility {
  hiddenNodes: ReadonlySet<string>;
  hiddenLayers: ReadonlySet<string>;
  progressiveEnabled: boolean;
  revealedMaxTier: number;
}

export function isTableVisible(table: TableNode, view: TableVisibility): boolean {
  return !view.hiddenNodes.has(table.id) &&
    !view.hiddenLayers.has(table.layer) &&
    (!view.progressiveEnabled || getTableEffectiveTier(table) <= view.revealedMaxTier);
}

export interface PlatformBadgeMeta {
  id: string;
  label: string;
  color: string;
}

export const PLATFORM_META: Record<string, PlatformBadgeMeta> = {
  ssms: { id: 'ssms', label: 'SSMS', color: '#dc2626' },
  synapse: { id: 'synapse', label: 'SYNAPSE', color: '#0284c7' },
  snowflake: { id: 'snowflake', label: 'SNOWFLAKE', color: '#0ea5e9' },
  databricks: { id: 'databricks', label: 'DATABRICKS', color: '#ea580c' },
  adf: { id: 'adf', label: 'ADF', color: '#2563eb' },
  dbt: { id: 'dbt', label: 'dbt', color: '#f97316' },
  postgres: { id: 'postgres', label: 'POSTGRES', color: '#3b82f6' }
};

export function inferPlatform(schema = '', explicit?: string): string | undefined {
  if (explicit && explicit.trim()) return explicit.trim().toLowerCase();
  const s = schema.toLowerCase();
  if (s.includes('synapse')) return 'synapse';
  if (s.includes('snowflake')) return 'snowflake';
  if (s.includes('databricks') || s.includes('hive_metastore') || s.includes('unity')) return 'databricks';
  if (s.includes('adf') || s.includes('factory')) return 'adf';
  if (s.includes('dbo') || s.includes('mssql') || s.includes('sqlserver') || s.includes('ssms')) return 'ssms';
  if (s.includes('postgres')) return 'postgres';
  return undefined;
}

export const FALLBACK_PALETTE = [
  '#71717a',
  '#0ea5e9',
  '#8b5cf6',
  '#2563eb',
  '#d97706',
  '#e11d48',
  '#10b981'
];

export const DEFAULT_LAYERS: Record<string, LayerSpec> = {
  source: { label: 'Source Systems', color: '#71717a' },
  staging: { label: 'Staging', color: '#0ea5e9' },
  core: { label: 'Core Warehouse', color: '#8b5cf6' },
  mart: { label: 'Analytics Mart', color: '#2563eb' },
  final: { label: 'BI / Report', color: '#10b981' }
};

export interface LayerMeta extends LayerSpec {
  tier: number;
}

export const LAYER_META_CATALOG: Record<string, LayerMeta> = {
  source: { label: 'Source Systems', color: '#71717a', tier: 0 },
  staging: { label: 'Staging', color: '#0ea5e9', tier: 1 },
  intermediate: { label: 'Intermediate', color: '#8b5cf6', tier: 2 },
  core: { label: 'Core Marts', color: '#2563eb', tier: 3 },
  finance: { label: 'Finance', color: '#d97706', tier: 3 },
  marketing: { label: 'Marketing', color: '#e11d48', tier: 3 },
  mart: { label: 'Analytics Mart', color: '#06b6d4', tier: 3 },
  final: { label: 'BI / Report', color: '#10b981', tier: 4 }
};

export function getLayerTier(layerKey?: string | null): number | null {
  if (!layerKey) return null;
  const meta = LAYER_META_CATALOG[layerKey];
  return meta ? meta.tier : null;
}

export function getTableEffectiveTier(t: { _rank?: number; rank?: number | null; layer?: string }): number {
  if (typeof t._rank === 'number') return t._rank;
  const lt = getLayerTier(t.layer);
  if (lt !== null) return lt;
  if (typeof t.rank === 'number') return t.rank;
  return 0;
}

export interface DbtItemMetaHint {
  meta?: { layer?: unknown; owner?: unknown };
  config?: { meta?: { layer?: unknown; owner?: unknown }; schema?: unknown; tags?: unknown[]; materialized?: unknown };
  tags?: unknown[];
  fqn?: unknown[] | string;
  original_file_path?: string;
}

export function inferLayerFromName(
  name: string,
  schema = '',
  item: DbtItemMetaHint | null = null
): string {
  const metaLayer = item?.meta?.layer ?? item?.config?.meta?.layer;
  if (typeof metaLayer === 'string' && metaLayer.trim()) {
    return metaLayer.trim().toLowerCase();
  }
  const cfgSchema = item?.config?.schema ? String(item.config.schema) : '';
  const allTags = [
    ...(Array.isArray(item?.tags) ? item.tags : []),
    ...(Array.isArray(item?.config?.tags) ? item.config.tags : [])
  ];
  const tagStr = allTags.join('.');
  const filePath = item?.original_file_path ? String(item.original_file_path).replace(/[/\\]/g, '.') : '';
  const fqn =
    item && (item.fqn || filePath)
      ? `${Array.isArray(item.fqn) ? item.fqn.join('.') : String(item.fqn || '')}.${filePath}`
      : '';
  const nm = String(name || '').toLowerCase();
  const ctx = `${schema}.${cfgSchema}.${tagStr}.${fqn}`.toLowerCase();
  const s = `${ctx}.${nm}`;

  if (/^(raw|src)_/.test(nm) || /(^|\.|_)(raw|src|source|landing)(\.|_|$)/.test(ctx)) {
    return 'source';
  }
  if (/^(stg|staging)_/.test(nm) || /(^|\.|_)(stg|staging|clean)(\.|_|$)/.test(ctx)) {
    return 'staging';
  }
  if (/^(int|inter|intermediate)_/.test(nm) || /(^|\.|_)(int|inter|intermediate)(\.|_|$)/.test(ctx)) {
    return 'intermediate';
  }
  if (/^(fin|finance|acct|rev)_/.test(nm) || /(^|\.|_)(fin|finance|accounting)(\.|_|$)/.test(ctx)) {
    return 'finance';
  }
  if (/^(mkt|mktg|marketing|growth)_/.test(nm) || /(^|\.|_)(mkt|mktg|marketing)(\.|_|$)/.test(ctx)) {
    return 'marketing';
  }
  if (/^(bi|vw|rpt|report|exec|dash)_/.test(nm) || /(^|\.|_)(bi|dash|dashboard|report|alert|exec|exposure|vw_)(\.|_|$)/.test(s)) {
    return 'final';
  }
  if (/^(dim|fct)_/.test(nm) || /(^|\.|_)core(\.|_|$)/.test(ctx)) {
    return 'core';
  }
  if (/^mart_/.test(nm) || /(^|\.|_)(mart|marts|agg|kpi|summary)(\.|_|$)/.test(s)) {
    return 'mart';
  }
  return 'core';
}

export function pickLayersForTables(
  tables: Array<{ layer?: string }>,
  existingLayers: Record<string, Partial<LayerSpec> & { badge?: string }> | null = null
): Record<string, LayerSpec> {
  const out: Record<string, LayerSpec> = {};
  const present = new Set((tables || []).map(t => String(t?.layer || 'core')));
  const orderedKeys = [
    ...Object.keys(LAYER_META_CATALOG),
    ...Object.keys(existingLayers || {}),
    ...present
  ];

  for (const k of orderedKeys) {
    if (!present.has(k) && !(existingLayers && existingLayers[k] && present.size === 0)) continue;
    if (out[k]) continue;
    const ex = existingLayers?.[k];
    const cat = LAYER_META_CATALOG[k];
    if (ex && typeof ex === 'object') {
      out[k] = {
        label:
          (cat && k === 'core' && ex.label === 'Core Warehouse' ? cat.label : ex.label) ||
          cat?.label ||
          k,
        color: ex.color || ex.badge || cat?.color || '#71717a'
      };
    } else if (cat) {
      out[k] = { label: cat.label, color: cat.color };
    } else {
      const nIdx = Object.keys(out).length;
      out[k] = { label: k, color: FALLBACK_PALETTE[nIdx % FALLBACK_PALETTE.length] };
    }
  }
  return Object.keys(out).length ? out : { ...DEFAULT_LAYERS };
}

export function toHex6(color: string): string {
  const s = String(color || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return '#71717a';
}

export function parseColorRgb(color: string): [number, number, number] | null {
  const s = String(color || '').trim();
  const hexMatch = s.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgbMatch = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3]))
    ];
  }
  return null;
}

export function mixHex(c1: string, c2: string, pct1: number): string {
  const a = parseColorRgb(c1);
  const b = parseColorRgb(c2);
  if (!a || !b) return c2;
  const t = pct1 / 100;
  return `rgb(${Math.round(a[0] * t + b[0] * (1 - t))},${Math.round(a[1] * t + b[1] * (1 - t))},${Math.round(a[2] * t + b[2] * (1 - t))})`;
}

export function getRelativeLuminance(color: string): number {
  const rgb = parseColorRgb(color);
  if (!rgb) return 0;
  const toLinear = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function getContrastRatio(fgColor: string, bgColor: string): number {
  const l1 = getRelativeLuminance(fgColor);
  const l2 = getRelativeLuminance(bgColor);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getContrastFontColor(
  bgColor: string,
  lightText = '#f4f4f5',
  darkText = '#09090b'
): string {
  return getContrastRatio(lightText, bgColor) >= getContrastRatio(darkText, bgColor)
    ? lightText
    : darkText;
}

export function ensureReadableColor(
  fgColor: string,
  bgColor: string,
  minRatio = 4.5
): string {
  if (getContrastRatio(fgColor, bgColor) >= minRatio) return fgColor;
  const target = getContrastFontColor(bgColor, '#ffffff', '#09090b');
  for (let step = 15; step <= 100; step += 15) {
    const candidate = mixHex(target, fgColor, step);
    if (getContrastRatio(candidate, bgColor) >= minRatio) return candidate;
  }
  return target;
}

export interface CardContrastPalette {
  isLightBg: boolean;
  primary: string;
  secondary: string;
  muted: string;
  accent: string;
}

export function getCardContrastPalette(
  bgColor: string,
  preferredAccent?: string
): CardContrastPalette {
  const isLightBg = getContrastRatio('#09090b', bgColor) > getContrastRatio('#f4f4f5', bgColor);
  const primary = isLightBg ? '#09090b' : '#f4f4f5';
  const secondary = ensureReadableColor(isLightBg ? '#3f3f46' : '#d4d4d8', bgColor, 4.5);
  const muted = ensureReadableColor(isLightBg ? '#52525b' : '#a1a1aa', bgColor, 3.2);
  const accent = preferredAccent
    ? ensureReadableColor(preferredAccent, bgColor, 4.5)
    : primary;
  return { isLightBg, primary, secondary, muted, accent };
}
