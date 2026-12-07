import type { ColumnDef, ColumnInput, RawTableInput, TableNode } from '../types';

export function normalizeColumn(c: ColumnInput | null | undefined): ColumnDef {
  if (typeof c === 'string') return { name: c, note: '' };
  if (c && typeof c === 'object') {
    const dt = c.dataType || c.data_type || c.type;
    return {
      name: String(c.name || ''),
      note: String(c.note || ''),
      ...(dt ? { dataType: String(dt) } : {}),
      ...(typeof c.nullable === 'boolean' ? { nullable: c.nullable } : {}),
      ...(c.isPk ? { isPk: true } : {}),
      ...(c.isFk ? { isFk: true } : {}),
      ...(Array.isArray(c.tags) && c.tags.length ? { tags: c.tags.map(String) } : {})
    };
  }
  return { name: '', note: '' };
}

export function parseEndpoint(
  ep: unknown,
  tableIdSet: Set<string>
): { node: string; col: string } {
  const s = String(ep || '').trim();
  if (!s) return { node: '', col: '' };
  if (tableIdSet.has(s)) return { node: s, col: '' };
  const lastDot = s.lastIndexOf('.');
  if (lastDot > 0) {
    const maybeNode = s.slice(0, lastDot).trim();
    if (tableIdSet.has(maybeNode)) {
      return { node: maybeNode, col: s.slice(lastDot + 1).trim() };
    }
  }
  const dot = s.indexOf('.');
  if (dot > 0) return { node: s.slice(0, dot).trim(), col: s.slice(dot + 1).trim() };
  return { node: s, col: '' };
}

export interface ExistingTableEntry {
  id: string;
  name: string;
  schema: string;
  layer: string;
  platform?: string;
  meaning: string;
  columns: ColumnInput[];
}

export function buildExistingTableLookup(
  existingTables: Array<TableNode | RawTableInput> | null | undefined
): Map<string, ExistingTableEntry> {
  const map = new Map<string, ExistingTableEntry>();
  if (!Array.isArray(existingTables)) return map;
  for (const t of existingTables) {
    if (!t) continue;
    const cols =
      'cols' in t && Array.isArray(t.cols)
        ? t.cols
        : 'columns' in t && Array.isArray(t.columns)
          ? t.columns
          : [];
    const entry: ExistingTableEntry = {
      id: String(t.id ?? t.name ?? ''),
      name: String(t.name ?? t.id ?? ''),
      schema: String(t.schema || ''),
      layer: t.layer || 'core',
      ...(t.platform ? { platform: String(t.platform) } : {}),
      meaning: String(t.meaning || ''),
      columns: cols
    };
    if (entry.id) {
      map.set(entry.id, entry);
      map.set(entry.id.toLowerCase(), entry);
    }
    if (entry.name) {
      map.set(entry.name.toLowerCase(), entry);
    }
  }
  return map;
}
