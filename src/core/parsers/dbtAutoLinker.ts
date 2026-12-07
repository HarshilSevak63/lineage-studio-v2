import { getLayerTier } from '../layers';
import { normalizeColumn, parseEndpoint } from './helpers';
import type { ColumnDef, RawEdgeInput, RawTableInput, TableNode } from '../types';

type LinkableTable = TableNode | RawTableInput;

function getTableCols(tbl: LinkableTable): ColumnDef[] {
  const raw =
    'cols' in tbl && Array.isArray(tbl.cols)
      ? tbl.cols
      : 'columns' in tbl && Array.isArray(tbl.columns)
        ? tbl.columns
        : [];
  return raw.map(normalizeColumn).filter(c => c.name);
}

function getTableId(tbl: LinkableTable, fallback = ''): string {
  return String(tbl.id ?? tbl.name ?? fallback);
}

function getTableName(tbl: LinkableTable, fallback = ''): string {
  return String(tbl.name ?? tbl.id ?? fallback);
}

export function inferDbtCrossLayerEdges(
  tables: LinkableTable[],
  edges: RawEdgeInput[]
): number {
  if (!Array.isArray(tables) || tables.length < 2) return 0;

  const tblIds = new Set(tables.map((t, i) => getTableId(t, `table_${i}`)));
  const byId = new Map<string, LinkableTable>();
  const byLowName = new Map<string, LinkableTable>();
  tables.forEach((t, i) => {
    const tid = getTableId(t, `table_${i}`);
    const tname = getTableName(t, tid);
    byId.set(tid, t);
    byLowName.set(tid.toLowerCase(), t);
    if (tname) byLowName.set(tname.toLowerCase(), t);
  });

  const firstCol = (tbl: LinkableTable): string => getTableCols(tbl)[0]?.name || '';

  const edgeSet = new Set<string>();
  const pairSet = new Set<string>();
  const hasLowerTierPred = new Set<string>();

  edges.forEach(ed => {
    const f = ed.fromNode ? { node: ed.fromNode, col: ed.fromCol || '' } : parseEndpoint(ed.from, tblIds);
    const to = ed.toNode ? { node: ed.toNode, col: ed.toCol || '' } : parseEndpoint(ed.to, tblIds);
    edgeSet.add(`${f.node}.${f.col}->${to.node}.${to.col}`);
    pairSet.add(`${f.node}->${to.node}`);
    const st = byId.get(f.node);
    const dt = byId.get(to.node);
    if (st && dt) {
      const ts = getLayerTier(st.layer);
      const td = getLayerTier(dt.layer);
      if (ts !== null && td !== null && ts < td) {
        hasLowerTierPred.add(getTableId(dt));
      }
    }
  });

  let added = 0;
  const addInferred = (
    srcTbl: LinkableTable | undefined,
    sCol: string,
    dstTbl: LinkableTable | undefined,
    dCol: string,
    note: string
  ): boolean => {
    if (!srcTbl || !dstTbl) return false;
    const srcId = getTableId(srcTbl);
    const dstId = getTableId(dstTbl);
    if (!srcId || !dstId || srcId === dstId) return false;
    const fc = sCol || firstCol(srcTbl);
    const tc = dCol || firstCol(dstTbl);
    const key = `${srcId}.${fc}->${dstId}.${tc}`;
    if (edgeSet.has(key) || pairSet.has(`${srcId}->${dstId}`)) return false;
    edgeSet.add(key);
    pairSet.add(`${srcId}->${dstId}`);
    edges.push({
      from: fc ? `${srcId}.${fc}` : srcId,
      to: tc ? `${dstId}.${tc}` : dstId,
      dotted: true,
      note
    });
    added++;
    return true;
  };

  // 1. Parse any "FK to ..." or "Foreign key to ..." hints in column notes
  tables.forEach(dst => {
    const dstId = getTableId(dst);
    getTableCols(dst).forEach(col => {
      const m = col.note.match(/\b(?:FK|Foreign\s+key)\s+(?:to|referencing)\s+([a-zA-Z_][\w.]*)/i);
      if (!m) return;
      const targetName = m[1].split('.').pop()?.trim().toLowerCase() || '';
      const src = byLowName.get(targetName);
      if (src && getTableId(src) !== dstId) {
        const sHas = getTableCols(src).some(sc => sc.name === col.name);
        addInferred(src, sHas ? col.name : firstCol(src), dst, col.name, col.note);
      }
    });
  });

  const textOf = (tbl: LinkableTable): string =>
    `${getTableName(tbl)} ${tbl.meaning || ''}`.toLowerCase();

  const mentionsEntity = (dstText: string, srcName: string): boolean => {
    const stem = srcName
      .toLowerCase()
      .replace(/^(raw_|src_|stg_|staging_|int_|dim_|fct_|fin_|mkt_)/, '');
    if (!stem) return false;
    if (dstText.includes(stem.replace(/_/g, ' ')) || dstText.includes(stem)) return true;
    const generic = new Set([
      'customer',
      'customers',
      'order',
      'orders',
      'product',
      'products',
      'website',
      'events',
      'items'
    ]);
    const distinctive = stem.split('_').filter(w => w.length >= 4 && !generic.has(w));
    return distinctive.some(w => {
      const root = w.replace(/(ies|s)$/, '');
      return root.length >= 4 && new RegExp(`\\b${root}`, 'i').test(dstText);
    });
  };

  // 2. source (tier 0) -> staging (tier 1): 1:1 raw_<entity> -> stg_<entity>
  const srcTables = tables.filter(t => getLayerTier(t.layer) === 0);
  const stgTables = tables.filter(t => getLayerTier(t.layer) === 1);
  stgTables.forEach(dst => {
    const dstId = getTableId(dst);
    const dRoot = getTableName(dst).toLowerCase().replace(/^(stg_|staging_)/, '');
    const dstCols = getTableCols(dst).map(c => c.name);
    srcTables.forEach(src => {
      const sName = getTableName(src);
      const sRoot = sName.toLowerCase().replace(/^(raw_|src_)/, '');
      if (sRoot !== dRoot) return;
      const srcCols = new Set(getTableCols(src).map(c => c.name));
      const sharedKey =
        dstCols.find(c => (c.endsWith('_id') || c.endsWith('_key')) && srcCols.has(c)) ||
        dstCols.find(c => srcCols.has(c)) ||
        '';
      if (addInferred(src, sharedKey, dst, sharedKey, `dbt source → staging (${sName})`)) {
        hasLowerTierPred.add(dstId);
      }
    });
  });

  const sharedIdCols = (src: LinkableTable, dst: LinkableTable): string[] => {
    const sSet = new Set(getTableCols(src).map(c => c.name));
    return getTableCols(dst)
      .map(c => c.name)
      .filter(c => (c.endsWith('_id') || c.endsWith('_key')) && sSet.has(c));
  };

  // 3. staging (tier 1) -> intermediate (tier 2)
  const intTables = tables.filter(t => getLayerTier(t.layer) === 2);
  intTables.forEach(dst => {
    const dstId = getTableId(dst);
    if (hasLowerTierPred.has(dstId)) return;
    const dText = textOf(dst);
    const dstPrimary = firstCol(dst);
    stgTables.forEach(src => {
      const sName = getTableName(src);
      const shared = sharedIdCols(src, dst);
      const entMatch = mentionsEntity(dText, sName);
      if (shared.length) {
        const pk = shared.includes(dstPrimary) ? dstPrimary : shared[0];
        if (addInferred(src, pk, dst, pk, `dbt inferred key link (${pk})`)) {
          hasLowerTierPred.add(dstId);
        }
      } else if (entMatch) {
        if (addInferred(src, firstCol(src), dst, dstPrimary, `dbt inferred upstream (${sName})`)) {
          hasLowerTierPred.add(dstId);
        }
      }
    });
  });

  // 4. intermediate (tier 2) & staging (tier 1) -> mart folders (tier 3)
  const martTables = tables.filter(t => getLayerTier(t.layer) === 3);
  martTables.forEach(dst => {
    const dstId = getTableId(dst);
    if (hasLowerTierPred.has(dstId)) return;
    const dText = textOf(dst);
    const dstCols = getTableCols(dst).map(c => c.name);
    const dstPrimary = firstCol(dst);
    if (/date_key/.test(dstPrimary) && !dstCols.some(c => c.endsWith('_id'))) return;

    const coveredKeys = new Set<string>();
    intTables.forEach(src => {
      const sName = getTableName(src);
      const shared = sharedIdCols(src, dst);
      const srcText = textOf(src);
      const semanticOrderRev = /\b(revenue|order|payment|cohort)\b/.test(dText) && /\border\b/.test(srcText);
      const semanticCust = /\b(customer|cohort|segment|clv|lifetime)\b/.test(dText) && /\bcustomer\b/.test(srcText);
      const semanticProd = /\bproduct\b/.test(dText) && /\bproduct\b/.test(srcText);
      if (shared.length) {
        shared.forEach(k => coveredKeys.add(k));
        const pk = shared.includes(dstPrimary) ? dstPrimary : shared[0];
        if (addInferred(src, pk, dst, pk, `dbt inferred intermediate → mart (${pk})`)) {
          hasLowerTierPred.add(dstId);
        }
      } else if (semanticOrderRev || semanticCust || semanticProd) {
        if (addInferred(src, firstCol(src), dst, dstPrimary, `dbt inferred domain link (${sName})`)) {
          hasLowerTierPred.add(dstId);
        }
      }
    });

    stgTables.forEach(src => {
      const sName = getTableName(src);
      const shared = sharedIdCols(src, dst).filter(k => !coveredKeys.has(k));
      const entMatch = mentionsEntity(dText, sName);
      if (shared.length) {
        const pk = shared.includes(dstPrimary) ? dstPrimary : shared[0];
        if (addInferred(src, pk, dst, pk, `dbt inferred staging → mart (${pk})`)) {
          hasLowerTierPred.add(dstId);
        }
      } else if (entMatch) {
        if (addInferred(src, firstCol(src), dst, dstPrimary, `dbt inferred upstream (${sName})`)) {
          hasLowerTierPred.add(dstId);
        }
      }
    });
  });

  return added;
}
