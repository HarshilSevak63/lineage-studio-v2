import { inferLayerFromName, pickLayersForTables } from '../layers';
import { buildExistingTableLookup, parseEndpoint, type ExistingTableEntry } from './helpers';
import type { RawEdgeInput, RawLineageData, RawTableInput, TableNode } from '../types';

interface MutableSqlTable {
  id: string;
  name: string;
  schema: string;
  layer: string;
  meaning: string;
  columns: Map<string, { name: string; note: string; dataType?: string; isPk?: boolean; isFk?: boolean }>;
}

export function splitSqlTopLevel(str: string, sep = ','): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (ch === quote && str[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === sep) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function cleanSqlIdent(raw: string): string {
  return String(raw || '').trim().replace(/^[`"\[]|[`"\]]$/g, '');
}

export function preprocessDbtSql(sqlText: string): string {
  return String(sqlText || '')
    .replace(/\{\{\s*source\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*\}\}/gi, '$1.$2')
    .replace(/\{\{\s*ref\(\s*(?:['"][^'"]+['"]\s*,\s*)?['"]([^'"]+)['"]\s*\)\s*\}\}/gi, '$1')
    .replace(/\{\{[\s\S]*?\}\}/g, '')
    .replace(/\{%[\s\S]*?%\}/g, '');
}

function parseSqlSelectBlock(
  selectSql: string,
  targetMeta: MutableSqlTable | null,
  tableMap: Map<string, MutableSqlTable>,
  edgeSet: Set<string>,
  edges: RawEdgeInput[],
  existingByKey: Map<string, ExistingTableEntry> | null
): void {
  const m = selectSql.match(/\bSELECT\b([\s\S]*?)\bFROM\b([\s\S]*)$/i);
  if (!m) return;
  const projStr = m[1].trim();
  const rest = m[2].replace(/\b(WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|QUALIFY|UNION)\b[\s\S]*$/i, '').trim();

  const aliases = new Map<string, string>();
  const fromMatches = Array.from(
    rest.matchAll(/(?:^|\bJOIN\b|,)\s*([`"\w.]+)(?:\s+(?:AS\s+)?([a-zA-Z_][\w$]*))?/gi)
  );
  const reserved = new Set([
    'ON',
    'USING',
    'WHERE',
    'INNER',
    'LEFT',
    'RIGHT',
    'FULL',
    'CROSS',
    'OUTER',
    'JOIN',
    'GROUP',
    'ORDER',
    'HAVING',
    'LIMIT',
    'UNION',
    'AS'
  ]);
  let defaultSrcId: string | null = null;

  fromMatches.forEach(fm => {
    const fullRef = fm[1].split('.').map(cleanSqlIdent).join('.');
    const parts = fullRef.split('.');
    const tblName = parts[parts.length - 1];
    const tblSchema = parts.length > 1 ? parts.slice(0, -1).join('.') : '';
    const lowName = tblName.toLowerCase();
    const existingMatch = existingByKey ? existingByKey.get(lowName) : undefined;
    const srcId = existingMatch ? existingMatch.id : lowName;
    if (!tableMap.has(srcId)) {
      const colsMap = new Map<string, { name: string; note: string }>();
      if (existingMatch && Array.isArray(existingMatch.columns)) {
        existingMatch.columns.forEach(c => {
          const cn = typeof c === 'string' ? c : c?.name;
          if (cn) {
            colsMap.set(cn, {
              name: cn,
              note: typeof c === 'object' && c?.note ? c.note : ''
            });
          }
        });
      }
      tableMap.set(srcId, {
        id: srcId,
        name: existingMatch ? existingMatch.name : tblName,
        schema: existingMatch?.schema || tblSchema,
        layer: existingMatch?.layer || inferLayerFromName(tblName, tblSchema),
        meaning: existingMatch?.meaning || 'Imported SQL Source',
        columns: colsMap
      });
    }
    if (!defaultSrcId) defaultSrcId = srcId;
    aliases.set(lowName, srcId);
    aliases.set(srcId.toLowerCase(), srcId);
    const al = fm[2] ? cleanSqlIdent(fm[2]).toLowerCase() : '';
    if (al && !reserved.has(al.toUpperCase())) aliases.set(al, srcId);
  });

  if (!targetMeta) return;
  const exprs = splitSqlTopLevel(projStr, ',');
  exprs.forEach(exprRaw => {
    const expr = exprRaw.trim();
    if (!expr || expr === '*') return;
    let body = expr;
    let targetCol = '';
    const asMatch = expr.match(/^([\s\S]+?)\s+\bAS\b\s+([`"\w]+)\s*$/i);
    if (asMatch) {
      body = asMatch[1].trim();
      targetCol = cleanSqlIdent(asMatch[2]);
    } else {
      const tail = expr.match(/([`"\w]+)\s*$/);
      targetCol = tail ? cleanSqlIdent(tail[1]) : '';
    }
    if (!targetCol) return;
    if (!targetMeta.columns.has(targetCol)) {
      targetMeta.columns.set(targetCol, { name: targetCol, note: body !== targetCol ? body : '' });
    }

    const qualRefs = Array.from(body.matchAll(/\b([a-zA-Z_][\w$]*)\.([a-zA-Z_][\w$]*)\b/g));
    let linked = false;
    qualRefs.forEach(qr => {
      const al = qr[1].toLowerCase();
      const col = qr[2];
      const srcId = aliases.get(al);
      if (srcId && tableMap.has(srcId)) {
        const st = tableMap.get(srcId)!;
        if (!st.columns.has(col)) st.columns.set(col, { name: col, note: '' });
        const ek = `${srcId}.${col}->${targetMeta.id}.${targetCol}`;
        if (!edgeSet.has(ek)) {
          edgeSet.add(ek);
          edges.push({
            from: `${srcId}.${col}`,
            to: `${targetMeta.id}.${targetCol}`,
            note: body !== col ? body : ''
          });
        }
        linked = true;
      }
    });
    if (!linked && defaultSrcId && /^[a-zA-Z_][\w$]*$/.test(body)) {
      const st = tableMap.get(defaultSrcId);
      if (st && !st.columns.has(body)) st.columns.set(body, { name: body, note: '' });
      const ek = `${defaultSrcId}.${body}->${targetMeta.id}.${targetCol}`;
      if (!edgeSet.has(ek)) {
        edgeSet.add(ek);
        edges.push({ from: `${defaultSrcId}.${body}`, to: `${targetMeta.id}.${targetCol}` });
      }
    }
  });
}

export function parseSqlToLineage(
  sqlText: string,
  existingTables: Array<TableNode | RawTableInput> | null = null,
  defaultTargetName: string | null = null
): RawLineageData {
  const cleaned = preprocessDbtSql(sqlText)
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const stmts = splitSqlTopLevel(cleaned, ';');
  const existingByKey = buildExistingTableLookup(existingTables);
  const tableMap = new Map<string, MutableSqlTable>();
  const edges: RawEdgeInput[] = [];
  const edgeSet = new Set<string>();

  const ensureTable = (rawName: string, defaultLayer: string | null = null): MutableSqlTable => {
    const parts = rawName.split('.').map(cleanSqlIdent);
    const name = parts[parts.length - 1];
    const schema = parts.length > 1 ? parts.slice(0, -1).join('.') : '';
    const lowName = name.toLowerCase();
    const existingMatch = existingByKey.get(lowName);
    const id = existingMatch ? existingMatch.id : lowName;
    if (!tableMap.has(id)) {
      tableMap.set(id, {
        id,
        name: existingMatch ? existingMatch.name : name,
        schema: schema || existingMatch?.schema || '',
        layer: defaultLayer || existingMatch?.layer || inferLayerFromName(name, schema),
        meaning: existingMatch?.meaning || 'Imported SQL Table',
        columns: new Map()
      });
    } else if (schema && !tableMap.get(id)!.schema) {
      tableMap.get(id)!.schema = schema;
    }
    return tableMap.get(id)!;
  };

  stmts.forEach(stmt => {
    const s = stmt.trim();
    if (!s) return;

    const ctas = s.match(
      /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+|MATERIALIZED\s+)?(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\w.]+)\s+AS\s+([\s\S]+)$/i
    );
    if (ctas) {
      const target = ensureTable(ctas[1]);
      parseSqlSelectBlock(ctas[2], target, tableMap, edgeSet, edges, existingByKey);
      return;
    }

    const ins = s.match(
      /^INSERT\s+(?:INTO\s+|OVERWRITE\s+)?([`"\w.]+)\s*(?:\([^)]*\))?\s+(SELECT[\s\S]+)$/i
    );
    if (ins) {
      const target = ensureTable(ins[1]);
      parseSqlSelectBlock(ins[2], target, tableMap, edgeSet, edges, existingByKey);
      return;
    }

    const ddl = s.match(
      /^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\w.]+)\s*\(([\s\S]+)\)$/i
    );
      if (ddl) {
        const tbl = ensureTable(ddl[1]);
        const items = splitSqlTopLevel(ddl[2], ',');
        items.forEach(item => {
          if (/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT|INDEX|KEY)\b/i.test(item)) return;
          const cm = item.match(/^([`"\w]+)\s+([a-zA-Z0-9_().,\s]+?)(?:\s+(?:PRIMARY|NOT|NULL|DEFAULT|REFERENCES|CHECK|UNIQUE)|$)/i);
          if (cm) {
            const colName = cleanSqlIdent(cm[1]);
            const colType = cm[2].trim();
            const isPk = /\bPRIMARY\s+KEY\b/i.test(item);
            const isFk = /\bREFERENCES\b/i.test(item);
            if (!tbl.columns.has(colName)) {
              tbl.columns.set(colName, {
                name: colName,
                note: colType + (isPk ? ' · PK' : isFk ? ' · FK' : ''),
                dataType: colType,
                ...(isPk ? { isPk: true } : {}),
                ...(isFk ? { isFk: true } : {})
              });
            }
          }
        });
        return;
      }

    if (/^(WITH|SELECT)\b/i.test(s)) {
      const fallbackName = defaultTargetName ? String(defaultTargetName).trim() : 'query_result';
      const fallbackLayer = defaultTargetName ? inferLayerFromName(fallbackName, '') : 'final';
      const target = ensureTable(fallbackName, fallbackLayer);
      const beforeIds = new Set(tableMap.keys());
      const ctes = Array.from(
        s.matchAll(/\b([a-zA-Z_][\w$]*)\s+AS\s*\(\s*(SELECT[\s\S]*?)\)(?=\s*,\s*[a-zA-Z_]|\s*SELECT\b)/gi)
      );
      const cteIds = new Set<string>();
      ctes.forEach(cte => {
        const cteId = cleanSqlIdent(cte[1]).toLowerCase();
        cteIds.add(cteId);
        if (defaultTargetName) {
          parseSqlSelectBlock(cte[2], target, tableMap, edgeSet, edges, existingByKey);
        } else {
          const cteTbl = ensureTable(cte[1], 'staging');
          parseSqlSelectBlock(cte[2], cteTbl, tableMap, edgeSet, edges, existingByKey);
        }
      });
      const lastSelIdx = s.search(/\bSELECT\b(?![\s\S]*\bSELECT\b)/i);
      if (lastSelIdx >= 0) {
        parseSqlSelectBlock(s.slice(lastSelIdx), target, tableMap, edgeSet, edges, existingByKey);
      }
      if (defaultTargetName) {
        cteIds.forEach(cid => {
          if (cid !== target.id && !existingByKey.has(cid)) {
            tableMap.delete(cid);
          }
        });
        const validSet = new Set(tableMap.keys());
        for (let i = edges.length - 1; i >= 0; i--) {
          const fn = parseEndpoint(edges[i].from, validSet).node;
          const tn = parseEndpoint(edges[i].to, validSet).node;
          if (!tableMap.has(fn) || !tableMap.has(tn)) edges.splice(i, 1);
        }
        const linkedFrom = new Set(edges.map(e => parseEndpoint(e.from, validSet).node));
        tableMap.forEach((srcTbl, srcId) => {
          if (srcId === target.id || beforeIds.has(srcId)) return;
          if (!linkedFrom.has(srcId)) {
            const sCol = Array.from(srcTbl.columns.keys())[0] || '';
            const tCol = Array.from(target.columns.keys())[0] || '';
            const ek = `${srcId}.${sCol}->${target.id}.${tCol}`;
            if (!edgeSet.has(ek)) {
              edgeSet.add(ek);
              edges.push({
                from: sCol ? `${srcId}.${sCol}` : srcId,
                to: tCol ? `${target.id}.${tCol}` : target.id,
                dotted: true,
                note: 'dbt ref/source dependency'
              });
            }
          }
        });
      }
    }
  });

  if (!tableMap.size) {
    throw new Error('No CREATE TABLE, VIEW, INSERT, or SELECT statements recognized.');
  }

  const outTables: RawTableInput[] = Array.from(tableMap.values()).map(t => ({
    id: t.id,
    name: t.name,
    schema: t.schema,
    layer: t.layer,
    meaning: t.meaning,
    columns: Array.from(t.columns.values()).map(c =>
      c.note || c.dataType || c.isPk || c.isFk ? c : c.name
    )
  }));

  return {
    title: defaultTargetName ? `SQL: ${defaultTargetName}` : 'Imported SQL Lineage',
    description: `Parsed ${outTables.length} table(s) and ${edges.length} column edge(s) from SQL`,
    layers: pickLayersForTables(outTables),
    tables: outTables,
    edges
  };
}
