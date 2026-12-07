import { inferLayerFromName, pickLayersForTables, type DbtItemMetaHint } from '../layers';
import { inferDbtCrossLayerEdges } from './dbtAutoLinker';
import { buildExistingTableLookup } from './helpers';
import type { ColumnInput, RawEdgeInput, RawLineageData, RawTableInput, TableNode } from '../types';

export function isDbtSchemaObj(obj: unknown): obj is Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const o = obj as Record<string, unknown>;
  if (Array.isArray(o.tables)) return false;
  return (
    Array.isArray(o.models) ||
    Array.isArray(o.sources) ||
    Array.isArray(o.snapshots) ||
    Array.isArray(o.seeds) ||
    Array.isArray(o.exposures)
  );
}

export function extractDbtRefName(refStr: unknown): string {
  const s = String(refStr || '').trim();
  if (!s) return '';
  const refM = s.match(/ref\(\s*['"]([^'"]+)['"]\s*(?:,\s*['"]([^'"]+)['"]\s*)?\)/i);
  if (refM) return (refM[2] || refM[1]).trim();
  const srcM = s.match(/source\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]\s*\)/i);
  if (srcM) return srcM[1].trim();
  return s.split('.').pop()?.trim() || '';
}

interface PendingRelEdge {
  fromName: string;
  fromCol: string;
  toId: string;
  toCol: string;
  dotted: boolean;
  note: string;
}

export function parseDbtSchemaYaml(
  obj: Record<string, unknown>,
  existingTables: Array<TableNode | RawTableInput> | null = null
): RawLineageData {
  const existingByKey = buildExistingTableLookup(existingTables);
  const tableMap = new Map<string, RawTableInput>();
  const byName = new Map<string, RawTableInput>();
  const pendingRelEdges: PendingRelEdge[] = [];

  const registerTable = (
    rawItem: unknown,
    layerOverride: string | null = null,
    schemaOverride = ''
  ) => {
    if (!rawItem || typeof rawItem !== 'object') return;
    const item = rawItem as Record<string, unknown> & DbtItemMetaHint;
    if (!item.name) return;
    const name = String(item.name).trim();
    const schema = schemaOverride || String(item.schema || '').trim();
    const id = name;
    const layer = layerOverride || inferLayerFromName(name, schema, item);
    const rawCols = Array.isArray(item.columns) ? item.columns : [];
    const cols: ColumnInput[] = [];
    const colNames = new Set<string>();

    rawCols.forEach(c => {
      if (!c) return;
      if (typeof c === 'string') {
        if (!colNames.has(c)) {
          colNames.add(c);
          cols.push(c);
        }
        return;
      }
      if (typeof c !== 'object') return;
      const colObj = c as Record<string, unknown>;
      const cname = String(colObj.name || '').trim();
      if (!cname) return;
      const desc = String(colObj.description || '').trim();
      const tests: unknown[] = [
        ...(Array.isArray(colObj.data_tests) ? colObj.data_tests : []),
        ...(Array.isArray(colObj.tests) ? colObj.tests : [])
      ];
      const testNames: string[] = [];

      tests.forEach(t => {
        if (typeof t === 'string') {
          testNames.push(t);
        } else if (t && typeof t === 'object') {
          const to = t as Record<string, unknown>;
          const argsObj = to.arguments as Record<string, unknown> | undefined;
          const rel =
            (to.relationships as Record<string, unknown> | undefined) ||
            (argsObj && (argsObj.to || argsObj.field) ? argsObj : null);
          if (rel && typeof rel === 'object') {
            const args = (rel.arguments as Record<string, unknown> | undefined) || rel;
            const toRef = extractDbtRefName(args.to || rel.to);
            const field = String(args.field || rel.field || cname).trim();
            if (toRef) {
              pendingRelEdges.push({
                fromName: toRef,
                fromCol: field,
                toId: id,
                toCol: cname,
                dotted: false,
                note: 'dbt relationship test'
              });
            }
            testNames.push('relationships');
          } else {
            Object.keys(to).forEach(k => testNames.push(k));
          }
        }
      });

      const fkMatch = desc.match(/\b(?:FK|Foreign\s+key)\s+(?:to|referencing)\s+([a-zA-Z_][\w.]*)/i);
      if (fkMatch) {
        const targetTbl = fkMatch[1].split('.').pop()?.trim() || '';
        if (targetTbl) {
          pendingRelEdges.push({
            fromName: targetTbl,
            fromCol: cname,
            toId: id,
            toCol: cname,
            dotted: true,
            note: desc
          });
        }
      }

      const noteParts: string[] = [];
      if (desc) noteParts.push(desc);
      else if (testNames.length) noteParts.push(`Tests: ${testNames.join(', ')}`);
      const note = noteParts.join(' ');
      const dataType = String(colObj.data_type || colObj.dataType || colObj.type || '').trim();
      const colTags = Array.isArray(colObj.tags) ? colObj.tags.map(String).filter(Boolean) : [];
      const isPk = testNames.includes('unique') && /primary\s*key|^pk\b/i.test(desc);
      const isFk = testNames.includes('relationships') || Boolean(fkMatch);

      if (!colNames.has(cname)) {
        colNames.add(cname);
        cols.push(
          note || dataType || colTags.length || isPk || isFk
            ? {
                name: cname,
                ...(note ? { note } : {}),
                ...(dataType ? { dataType } : {}),
                ...(isPk ? { isPk: true } : {}),
                ...(isFk ? { isFk: true } : {}),
                ...(colTags.length ? { tags: colTags } : {})
              }
            : cname
        );
      }
    });

    const cfgObj = item.config as Record<string, unknown> | undefined;
    const metaObj = item.meta as Record<string, unknown> | undefined;
    const tblTags = Array.isArray(item.tags) ? item.tags.map(String).filter(Boolean) : [];
    const owner = metaObj?.owner ? String(metaObj.owner) : undefined;
    const mat = cfgObj?.materialized ? String(cfgObj.materialized) : undefined;

    const tbl: RawTableInput = {
      id,
      name,
      schema,
      layer,
      platform: 'dbt',
      ...(tblTags.length ? { tags: tblTags } : {}),
      ...(owner ? { owner } : {}),
      ...(mat ? { materialization: mat } : {}),
      meaning: String(item.description || name).trim(),
      columns: cols
    };
    tableMap.set(id, tbl);
    byName.set(name.toLowerCase(), tbl);
  };

  (Array.isArray(obj.sources) ? obj.sources : []).forEach(src => {
    if (!src || typeof src !== 'object') return;
    const sObj = src as Record<string, unknown>;
    const srcSchema = String(sObj.schema || sObj.name || 'source');
    (Array.isArray(sObj.tables) ? sObj.tables : []).forEach(t =>
      registerTable(t, 'source', srcSchema)
    );
  });
  (Array.isArray(obj.seeds) ? obj.seeds : []).forEach(s => registerTable(s, 'staging'));
  (Array.isArray(obj.snapshots) ? obj.snapshots : []).forEach(s => registerTable(s, 'staging'));
  (Array.isArray(obj.models) ? obj.models : []).forEach(m => registerTable(m, null));
  (Array.isArray(obj.exposures) ? obj.exposures : []).forEach(ex => {
    if (!ex || typeof ex !== 'object') return;
    const exObj = ex as Record<string, unknown>;
    registerTable(ex, 'final', String(exObj.type || 'exposure'));
    const deps = Array.isArray(exObj.depends_on) ? exObj.depends_on : [];
    deps.forEach(d => {
      const refName = extractDbtRefName(d);
      if (refName && exObj.name) {
        pendingRelEdges.push({
          fromName: refName,
          fromCol: '',
          toId: String(exObj.name),
          toCol: '',
          dotted: true,
          note: 'dbt exposure dependency'
        });
      }
    });
  });

  if (!tableMap.size) {
    throw new Error('No models, sources, seeds, snapshots, or exposures found in dbt YAML.');
  }

  const edges: RawEdgeInput[] = [];
  const edgeSet = new Set<string>();
  const firstColName = (tbl: { columns?: ColumnInput[] }): string => {
    const c0 = tbl.columns?.[0];
    if (!c0) return '';
    return typeof c0 === 'string' ? c0 : c0.name || '';
  };

  pendingRelEdges.forEach(pe => {
    const srcTbl =
      tableMap.get(pe.fromName) ||
      byName.get(pe.fromName.toLowerCase()) ||
      existingByKey.get(pe.fromName) ||
      existingByKey.get(pe.fromName.toLowerCase());
    const dstTbl =
      tableMap.get(pe.toId) ||
      byName.get(String(pe.toId).toLowerCase()) ||
      existingByKey.get(pe.toId) ||
      existingByKey.get(String(pe.toId).toLowerCase());
    if (!srcTbl || !dstTbl) return;
    const srcId = String(srcTbl.id ?? srcTbl.name ?? '');
    const dstId = String(dstTbl.id ?? dstTbl.name ?? '');
    if (!srcId || !dstId || srcId === dstId) return;
    const fromCol = pe.fromCol || firstColName(srcTbl);
    const toCol = pe.toCol || firstColName(dstTbl);
    const key = `${srcId}.${fromCol}->${dstId}.${toCol}`;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      edges.push({
        from: fromCol ? `${srcId}.${fromCol}` : srcId,
        to: toCol ? `${dstId}.${toCol}` : dstId,
        dotted: Boolean(pe.dotted),
        note: pe.note || ''
      });
    }
  });

  const outTables = Array.from(tableMap.values());
  if (!existingTables || !existingTables.length) {
    inferDbtCrossLayerEdges(outTables, edges);
  }

  return {
    title: `dbt Schema (${tableMap.size} models)`,
    description: `Imported ${tableMap.size} dbt model(s) and ${edges.length} relationship edge(s) from schema YAML`,
    layers: pickLayersForTables(outTables),
    tables: outTables,
    edges
  };
}
