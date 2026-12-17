import type { RawColumnInput, RawEdgeInput, RawLineageData, RawTableInput } from '../types';
import { inferLayerFromName, pickLayersForTables } from '../layers';

const SECTION_PREFIXES = [
  'REFERENTIAL_CONSTRAINTS',
  'CONSTRAINT_COLUMN_USAGE',
  'CONSTRAINT_TABLE_USAGE',
  'VIEW_COLUMN_USAGE',
  'VIEW_TABLE_USAGE',
  'TABLE_CONSTRAINTS',
  'TABLE_PRIVILEGES',
  'KEY_COLUMN_USAGE',
  'CHECK_CONSTRAINTS',
  'ROUTINE_COLUMNS',
  'PARAMETERS',
  'SCHEMATA',
  'ROUTINES',
  'COLUMNS',
  'TABLES',
  'VIEWS'
] as const;

const SECTION_PREFIX_RE = new RegExp(`^(${SECTION_PREFIXES.join('|')})([A-Z][A-Z0-9_]*):\\s*(.*)$`, 's');
const FIELD_SPLIT_RE = /\s+\|\s+(?=[A-Z][A-Z0-9_]*:(?:\s|$))/;

interface SynapseRecord {
  section: string;
  fields: Record<string, string>;
}

function cleanNull(v: string | undefined): string {
  if (!v) return '';
  const trimmed = v.trim();
  return trimmed.toUpperCase() === 'NULL' ? '' : trimmed;
}

function normalizeInputLine(line: string): string {
  return line.replace(/[\uFEFF\u200B]/g, '').replace(/\u00A0/g, ' ');
}

function countQuotes(str: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '"') count++;
  }
  return count;
}

function readSynapseLogicalLines(text: string): string[] {
  const rawLines = normalizeInputLine(text).split(/\r?\n/);
  const logical: string[] = [];
  let buf = '';
  let quoteCount = 0;

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!buf) {
      if (!line) continue;
      if (line.startsWith('"')) {
        const q = countQuotes(line);
        if (q % 2 === 1) {
          buf = line;
          quoteCount = q;
          continue;
        }
      }
      logical.push(line);
    } else {
      buf += '\n' + raw;
      quoteCount += countQuotes(raw);
      if (quoteCount % 2 === 0) {
        logical.push(buf);
        buf = '';
        quoteCount = 0;
      }
    }
  }
  if (buf) logical.push(buf);
  return logical;
}

function unwrapCsvLine(line: string): string {
  const trimmed = line.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

function parseSynapseRecord(logicalLine: string): SynapseRecord | null {
  const unwrapped = unwrapCsvLine(logicalLine);
  const firstMatch = unwrapped.match(SECTION_PREFIX_RE);
  if (!firstMatch) return null;

  const section = firstMatch[1];
  const firstKey = firstMatch[2];
  const rest = firstMatch[3];

  const segments = rest.split(FIELD_SPLIT_RE);
  const fields: Record<string, string> = {};
  fields[firstKey] = cleanNull(segments[0]);

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    const colonIdx = seg.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = seg.slice(0, colonIdx).trim();
    const val = cleanNull(seg.slice(colonIdx + 1));
    if (key) fields[key] = val;
  }

  return { section, fields };
}

/**
 * Detect Azure Synapse / SQL Server `Source_ViewRow_Data` (`INFORMATION_SCHEMA` pipe-separated dump).
 */
export function looksLikeSynapseInfoSchemaDump(txt: string): boolean {
  const sample = normalizeInputLine(String(txt || '').slice(0, 24000));
  const lines = sample
    .split(/\r?\n/)
    .map(l => unwrapCsvLine(l).trim())
    .filter(Boolean);
  if (!lines.length) return false;

  const hasHeader = /^source_viewrow_data$/i.test(lines[0]);
  let validRows = 0;
  const maxCheck = Math.min(lines.length, 30);
  for (let i = hasHeader ? 1 : 0; i < maxCheck; i++) {
    const rec = parseSynapseRecord(lines[i]);
    if (rec && Object.keys(rec.fields).length >= 3) {
      validRows++;
      if ((hasHeader && validRows >= 1) || validRows >= 2) return true;
    }
  }
  return false;
}

function formatSqlDataType(fields: Record<string, string>): string {
  const base = fields.DATA_TYPE || '';
  if (!base) return '';
  const lower = base.toLowerCase();
  const charLen = fields.CHARACTER_MAXIMUM_LENGTH;
  if (
    charLen &&
    (lower === 'varchar' ||
      lower === 'nvarchar' ||
      lower === 'char' ||
      lower === 'nchar' ||
      lower === 'varbinary' ||
      lower === 'binary')
  ) {
    return `${base}(${charLen === '-1' ? 'max' : charLen})`;
  }
  const numPrec = fields.NUMERIC_PRECISION;
  const numScale = fields.NUMERIC_SCALE;
  if (numPrec && (lower === 'decimal' || lower === 'numeric')) {
    return numScale ? `${base}(${numPrec},${numScale})` : `${base}(${numPrec})`;
  }
  return base;
}

function inferSynapseLayer(schema: string, tableName: string, tableType: string): string {
  const s = schema.toUpperCase();
  const n = tableName.toUpperCase();
  if (/_S$/.test(s) || /^STG[_$]/i.test(n) || /STAGING/i.test(s)) return 'staging';
  if (/_W$/.test(s) || /^(INT|WORK|SILVER)/i.test(s) || /^(INT|WRK)_/i.test(n)) {
    return 'intermediate';
  }
  if (/_T$/.test(s) || /^(RAW|SRC|LANDING|BRONZE)/i.test(s)) return 'source';
  if (/^SCMAIN_S?V$/.test(s) || /^(CORE|DWH|DW|MAIN)/i.test(s)) return 'core';
  if (/_V$/.test(s) || /^(MART|GOLD|RPT|REPORT|BI)/i.test(s)) {
    return /REPORT|RPT|_DM|_FCT|_FACT|SUMMARY|DASH/i.test(n) ? 'final' : 'mart';
  }
  const inf = inferLayerFromName(tableName, schema);
  if (inf !== 'core') return inf;
  return tableType.toUpperCase() === 'BASE TABLE' ? 'source' : 'core';
}

function stripSqlCommentsAndStrings(sql: string): string {
  let out = '';
  let i = 0;
  const len = sql.length;
  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      while (i < len && sql[i] !== '\n') i++;
      out += ' ';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
    } else if (ch === "'") {
      i++;
      while (i < len) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      out += ' ';
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function unquoteIdent(raw: string): string {
  return raw.replace(/^[\["`]+|[\]"`]+$/g, '').trim();
}

function splitTopLevelComma(listSql: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < listSql.length; i++) {
    const ch = listSql[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(listSql.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(listSql.slice(start));
  return parts;
}

function findMatchingKeywordTopLevel(sql: string, regex: RegExp, fromIdx = 0): number {
  let depth = 0;
  let i = fromIdx;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0) {
      const slice = sql.slice(i);
      const m = slice.match(regex);
      if (m && m.index === 0) return i;
    }
    i++;
  }
  return -1;
}

interface ViewProjectionResult {
  hasSelectStar: boolean;
  /** targetColUpper -> Array<{ srcTableUpper?: string; srcColUpper: string }> */
  explicitMappings: Map<string, Array<{ srcTableUpper?: string; srcColUpper: string }>>;
}

const IDENT_RE = /(?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_$#]*)/;
const SQL_KEYWORDS_SKIP = new Set([
  'SELECT',
  'DISTINCT',
  'TOP',
  'ALL',
  'FROM',
  'WHERE',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'OUTER',
  'ON',
  'AND',
  'OR',
  'NOT',
  'IS',
  'NULL',
  'IN',
  'AS',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'CAST',
  'CONVERT',
  'COALESCE',
  'ISNULL',
  'NULLIF',
  'SUM',
  'COUNT',
  'MIN',
  'MAX',
  'AVG',
  'OVER',
  'PARTITION',
  'BY',
  'ORDER',
  'GROUP',
  'HAVING',
  'UNION',
  'ASC',
  'DESC',
  'BETWEEN',
  'LIKE',
  'EXISTS',
  'TRUE',
  'FALSE'
]);

function extractFromJoinAliases(clause: string, knownTablesByName: Map<string, string>): Map<string, string> {
  const aliasMap = new Map<string, string>();
  const refRe = new RegExp(
    `\\b(?:FROM|JOIN)\\s+((?:${IDENT_RE.source}\\.)?${IDENT_RE.source})(?:\\s+(?:AS\\s+)?(${IDENT_RE.source}))?`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = refRe.exec(clause)) !== null) {
    const rawTable = m[1]
      .split('.')
      .map(unquoteIdent)
      .join('.');
    const tblUpper = rawTable.toUpperCase();
    const shortUpper = rawTable.includes('.') ? rawTable.split('.').pop()!.toUpperCase() : tblUpper;
    const resolvedId = knownTablesByName.get(tblUpper) || knownTablesByName.get(shortUpper);
    if (!resolvedId) continue;
    aliasMap.set(shortUpper, resolvedId);
    const aliasRaw = m[2] ? unquoteIdent(m[2]).toUpperCase() : '';
    if (aliasRaw && !SQL_KEYWORDS_SKIP.has(aliasRaw)) {
      aliasMap.set(aliasRaw, resolvedId);
    }
  }
  return aliasMap;
}

function parseViewDefinitionProjections(
  viewDef: string,
  knownTablesByName: Map<string, string>,
  validSrcColsUpper: Set<string>,
  targetColsUpper: Set<string>
): ViewProjectionResult {
  const result: ViewProjectionResult = {
    hasSelectStar: false,
    explicitMappings: new Map()
  };
  if (!viewDef) return result;

  const cleaned = stripSqlCommentsAndStrings(viewDef);

  // Scan top-level and subquery SELECT blocks iteratively
  const selectRe = /\bSELECT\b(?:\s+DISTINCT|\s+ALL)?(?:\s+TOP\s*\([^)]*\)|\s+TOP\s+\d+)?\s+/gi;
  let m: RegExpExecArray | null;
  while ((m = selectRe.exec(cleaned)) !== null) {
    const projStart = m.index + m[0].length;
    const fromIdx = findMatchingKeywordTopLevel(cleaned, /^(?:FROM|UNION|EXCEPT|INTERSECT|;|\))/i, projStart);
    const projEnd = fromIdx >= 0 ? fromIdx : cleaned.length;
    const projText = cleaned.slice(projStart, projEnd).trim();
    if (!projText) continue;

    // Extract following FROM/JOIN block up to WHERE/GROUP/HAVING/ORDER/UNION/);
    let aliasMap = new Map<string, string>();
    if (fromIdx >= 0 && /^FROM\b/i.test(cleaned.slice(fromIdx))) {
      const clauseEnd = findMatchingKeywordTopLevel(
        cleaned,
        /^(?:WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|UNION|EXCEPT|INTERSECT|;|\))/i,
        fromIdx + 4
      );
      const fromClause = cleaned.slice(fromIdx, clauseEnd >= 0 ? clauseEnd : cleaned.length);
      aliasMap = extractFromJoinAliases(fromClause, knownTablesByName);
    }

    const items = splitTopLevelComma(projText);
    for (const rawItem of items) {
      const item = rawItem.trim();
      if (!item) continue;
      if (item === '*' || /\.\*$/.test(item)) {
        result.hasSelectStar = true;
        continue;
      }

      let expr = item;
      let targetCol = '';

      // 1) "expr AS alias" at top level
      const asMatch = item.match(new RegExp(`^([\\s\\S]+?)\\s+AS\\s+(${IDENT_RE.source})\\s*$`, 'i'));
      if (asMatch) {
        expr = asMatch[1].trim();
        targetCol = unquoteIdent(asMatch[2]).toUpperCase();
      } else {
        // 2) "alias = expr" (T-SQL style)
        const eqMatch = item.match(new RegExp(`^(${IDENT_RE.source})\\s*=\\s*([\\s\\S]+)$`));
        if (eqMatch && !/[<>!]$/.test(eqMatch[1])) {
          targetCol = unquoteIdent(eqMatch[1]).toUpperCase();
          expr = eqMatch[2].trim();
        } else {
          // 3) Simple "table.col" or "col"
          const simpleMatch = item.match(new RegExp(`^(?:(${IDENT_RE.source})\\.)?(${IDENT_RE.source})$`));
          if (simpleMatch) {
            targetCol = unquoteIdent(simpleMatch[2]).toUpperCase();
          } else {
            // 4) Trailing bare alias "expr alias"
            const trailingMatch = item.match(new RegExp(`^([\\s\\S]+[\\)\\]A-Za-z0-9_])\\s+(${IDENT_RE.source})\\s*$`));
            if (trailingMatch) {
              const cand = unquoteIdent(trailingMatch[2]).toUpperCase();
              if (targetColsUpper.has(cand) && !SQL_KEYWORDS_SKIP.has(cand)) {
                expr = trailingMatch[1].trim();
                targetCol = cand;
              }
            }
          }
        }
      }

      if (!targetCol || !targetColsUpper.has(targetCol)) continue;

      const refs: Array<{ srcTableUpper?: string; srcColUpper: string }> = [];
      const tokenRe = new RegExp(`(?:(${IDENT_RE.source})\\.)?(${IDENT_RE.source})(?!\\s*\\()`, 'g');
      let tm: RegExpExecArray | null;
      while ((tm = tokenRe.exec(expr)) !== null) {
        const qualRaw = tm[1] ? unquoteIdent(tm[1]).toUpperCase() : '';
        const colUpper = unquoteIdent(tm[2]).toUpperCase();
        if (SQL_KEYWORDS_SKIP.has(colUpper) || /^\d+$/.test(colUpper)) continue;
        if (!validSrcColsUpper.has(colUpper)) continue;
        const resolvedTbl = qualRaw ? (aliasMap.get(qualRaw) || knownTablesByName.get(qualRaw)) : undefined;
        refs.push({
          ...(resolvedTbl ? { srcTableUpper: resolvedTbl.toUpperCase() } : {}),
          srcColUpper: colUpper
        });
      }

      if (refs.length) {
        const existing = result.explicitMappings.get(targetCol) || [];
        existing.push(...refs);
        result.explicitMappings.set(targetCol, existing);
      }
    }
  }

  return result;
}

/**
 * Parse an Azure Synapse / SQL Server `Source_ViewRow_Data` INFORMATION_SCHEMA dump
 * into normalized `RawLineageData` with tables, typed columns, PK/FK keys, and column-level edges.
 */
export function parseSynapseInfoSchemaDump(txt: string): RawLineageData {
  const lines = readSynapseLogicalLines(txt);
  const tablesMap = new Map<
    string,
    {
      id: string;
      catalog: string;
      schema: string;
      name: string;
      tableType: string;
    }
  >();
  const colsByTable = new Map<
    string,
    Array<{
      ordinal: number;
      name: string;
      dataType: string;
      nullable: boolean;
      isPk: boolean;
      isFk: boolean;
    }>
  >();
  const constraintTypes = new Map<string, string>();
  const keyCols: Array<{
    tableId: string;
    colName: string;
    constraintKey: string;
  }> = [];
  const viewDefs = new Map<string, string>();
  const viewColUsage: Array<{ viewId: string; srcTableId: string; srcCol: string }> = [];
  const viewTableUsage: Array<{ viewId: string; srcTableId: string }> = [];
  const catalogs = new Set<string>();

  for (const line of lines) {
    if (/^source_viewrow_data$/i.test(unwrapCsvLine(line).trim())) continue;
    const rec = parseSynapseRecord(line);
    if (!rec) continue;
    const f = rec.fields;

    if (rec.section === 'TABLES') {
      const schema = f.TABLE_SCHEMA || '';
      const name = f.TABLE_NAME || '';
      if (!schema || !name) continue;
      if (f.TABLE_CATALOG) catalogs.add(f.TABLE_CATALOG);
      const id = `${schema}.${name}`;
      tablesMap.set(id.toUpperCase(), {
        id,
        catalog: f.TABLE_CATALOG || '',
        schema,
        name,
        tableType: f.TABLE_TYPE || 'BASE TABLE'
      });
    } else if (rec.section === 'COLUMNS') {
      const schema = f.TABLE_SCHEMA || '';
      const name = f.TABLE_NAME || '';
      const colName = f.COLUMN_NAME || '';
      if (!schema || !name || !colName) continue;
      if (f.TABLE_CATALOG) catalogs.add(f.TABLE_CATALOG);
      const tblKey = `${schema}.${name}`.toUpperCase();
      const arr = colsByTable.get(tblKey) || [];
      arr.push({
        ordinal: Number(f.ORDINAL_POSITION || arr.length + 1) || arr.length + 1,
        name: colName,
        dataType: formatSqlDataType(f),
        nullable: (f.IS_NULLABLE || '').toUpperCase() === 'YES',
        isPk: false,
        isFk: false
      });
      colsByTable.set(tblKey, arr);
    } else if (rec.section === 'TABLE_CONSTRAINTS') {
      const cSchema = f.CONSTRAINT_SCHEMA || f.TABLE_SCHEMA || '';
      const cName = f.CONSTRAINT_NAME || '';
      const cType = (f.CONSTRAINT_TYPE || '').toUpperCase();
      if (cSchema && cName && cType) {
        constraintTypes.set(`${cSchema}.${cName}`.toUpperCase(), cType);
      }
    } else if (rec.section === 'KEY_COLUMN_USAGE') {
      const schema = f.TABLE_SCHEMA || '';
      const table = f.TABLE_NAME || '';
      const colName = f.COLUMN_NAME || '';
      const cSchema = f.CONSTRAINT_SCHEMA || schema;
      const cName = f.CONSTRAINT_NAME || '';
      if (schema && table && colName && cSchema && cName) {
        keyCols.push({
          tableId: `${schema}.${table}`.toUpperCase(),
          colName,
          constraintKey: `${cSchema}.${cName}`.toUpperCase()
        });
      }
    } else if (rec.section === 'VIEWS') {
      const schema = f.TABLE_SCHEMA || '';
      const name = f.TABLE_NAME || '';
      if (!schema || !name) continue;
      const id = `${schema}.${name}`;
      const upperKey = id.toUpperCase();
      if (f.VIEW_DEFINITION) {
        viewDefs.set(upperKey, f.VIEW_DEFINITION);
      }
      if (!tablesMap.has(upperKey)) {
        tablesMap.set(upperKey, {
          id,
          catalog: f.TABLE_CATALOG || '',
          schema,
          name,
          tableType: 'VIEW'
        });
      }
    } else if (rec.section === 'VIEW_COLUMN_USAGE') {
      const vSchema = f.VIEW_SCHEMA || '';
      const vName = f.VIEW_NAME || '';
      const tSchema = f.TABLE_SCHEMA || '';
      const tName = f.TABLE_NAME || '';
      const cName = f.COLUMN_NAME || '';
      if (vSchema && vName && tSchema && tName && cName) {
        viewColUsage.push({
          viewId: `${vSchema}.${vName}`,
          srcTableId: `${tSchema}.${tName}`,
          srcCol: cName
        });
      }
    } else if (rec.section === 'VIEW_TABLE_USAGE') {
      const vSchema = f.VIEW_SCHEMA || '';
      const vName = f.VIEW_NAME || '';
      const tSchema = f.TABLE_SCHEMA || '';
      const tName = f.TABLE_NAME || '';
      if (vSchema && vName && tSchema && tName) {
        viewTableUsage.push({
          viewId: `${vSchema}.${vName}`,
          srcTableId: `${tSchema}.${tName}`
        });
      }
    }
  }

  // Fallback if dump omitted TABLES section: synthesize from COLUMNS
  if (tablesMap.size === 0) {
    for (const tblKey of colsByTable.keys()) {
      const dot = tblKey.indexOf('.');
      const schema = dot >= 0 ? tblKey.slice(0, dot) : '';
      const name = dot >= 0 ? tblKey.slice(dot + 1) : tblKey;
      tablesMap.set(tblKey, {
        id: tblKey,
        catalog: '',
        schema,
        name,
        tableType: viewDefs.has(tblKey) ? 'VIEW' : 'BASE TABLE'
      });
    }
  }

  if (tablesMap.size === 0) {
    throw new Error('No TABLES or COLUMNS rows found in Synapse INFORMATION_SCHEMA dump.');
  }

  // Apply PK / FK flags from TABLE_CONSTRAINTS + KEY_COLUMN_USAGE
  for (const kc of keyCols) {
    const cType = constraintTypes.get(kc.constraintKey);
    const cols = colsByTable.get(kc.tableId);
    if (!cType || !cols) continue;
    const col = cols.find(c => c.name.toUpperCase() === kc.colName.toUpperCase());
    if (!col) continue;
    if (cType === 'PRIMARY KEY') col.isPk = true;
    else if (cType === 'FOREIGN KEY') col.isFk = true;
  }

  const tables: RawTableInput[] = [];
  const colLookupByTableUpper = new Map<string, Map<string, string>>();
  const tableIdByUpper = new Map<string, string>();
  const knownTablesByName = new Map<string, string>();

  for (const [upperKey, t] of tablesMap.entries()) {
    tableIdByUpper.set(upperKey, t.id);
    if (!knownTablesByName.has(upperKey)) knownTablesByName.set(upperKey, t.id);
    const shortUpper = t.name.toUpperCase();
    if (!knownTablesByName.has(shortUpper)) knownTablesByName.set(shortUpper, t.id);

    const rawCols = (colsByTable.get(upperKey) || []).sort((a, b) => a.ordinal - b.ordinal);
    const colMap = new Map<string, string>();
    const columns: RawColumnInput[] = rawCols.map(c => {
      colMap.set(c.name.toUpperCase(), c.name);
      return {
        name: c.name,
        ...(c.dataType ? { dataType: c.dataType } : {}),
        nullable: c.nullable,
        ...(c.isPk ? { isPk: true } : {}),
        ...(c.isFk ? { isFk: true } : {})
      };
    });
    colLookupByTableUpper.set(upperKey, colMap);

    const mat = t.tableType.toUpperCase() === 'VIEW' ? 'VIEW' : 'TABLE';
    tables.push({
      id: t.id,
      name: t.name,
      schema: t.schema,
      layer: inferSynapseLayer(t.schema, t.name, t.tableType),
      platform: 'synapse',
      materialization: mat,
      tags: [t.schema, mat.toLowerCase()],
      columns
    });
  }

  // Group VIEW_COLUMN_USAGE by viewUpper -> srcTableUpper -> Map<colUpper, colExact>
  const vcuByView = new Map<string, Map<string, Map<string, string>>>();
  for (const row of viewColUsage) {
    const viewUpper = row.viewId.toUpperCase();
    const srcUpper = row.srcTableId.toUpperCase();
    if (!tableIdByUpper.has(viewUpper) || !tableIdByUpper.has(srcUpper) || viewUpper === srcUpper) continue;
    let bySrc = vcuByView.get(viewUpper);
    if (!bySrc) {
      bySrc = new Map();
      vcuByView.set(viewUpper, bySrc);
    }
    let colMap = bySrc.get(srcUpper);
    if (!colMap) {
      colMap = new Map();
      bySrc.set(srcUpper, colMap);
    }
    const exactSrcCol = colLookupByTableUpper.get(srcUpper)?.get(row.srcCol.toUpperCase()) || row.srcCol;
    colMap.set(row.srcCol.toUpperCase(), exactSrcCol);
  }

  const edges: RawEdgeInput[] = [];
  const edgeKeys = new Set<string>();
  const connectedTablePairs = new Set<string>();

  const addEdge = (fromNode: string, fromCol: string | undefined, toNode: string, toCol: string | undefined, dotted = false, note?: string) => {
    const key = `${fromNode}.${fromCol || ''}->${toNode}.${toCol || ''}:${dotted ? '1' : '0'}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      fromNode,
      ...(fromCol ? { fromCol } : {}),
      toNode,
      ...(toCol ? { toCol } : {}),
      ...(dotted ? { dotted: true } : {}),
      ...(note ? { note } : {})
    });
    connectedTablePairs.add(`${fromNode.toUpperCase()}->${toNode.toUpperCase()}`);
  };

  for (const [viewUpper, bySrc] of vcuByView.entries()) {
    const viewId = tableIdByUpper.get(viewUpper)!;
    const viewCols = colLookupByTableUpper.get(viewUpper) || new Map<string, string>();
    const targetColsUpper = new Set(viewCols.keys());
    const validSrcColsUpper = new Set<string>();
    for (const colMap of bySrc.values()) {
      for (const cUpper of colMap.keys()) validSrcColsUpper.add(cUpper);
    }

    const viewDef = viewDefs.get(viewUpper) || '';
    const proj = viewDef
      ? parseViewDefinitionProjections(viewDef, knownTablesByName, validSrcColsUpper, targetColsUpper)
      : { hasSelectStar: true, explicitMappings: new Map() };

    const matchedTargets = new Set<string>();

    // 1. Explicit column mappings parsed from SELECT projection expressions / aliases
    for (const [targetColUpper, refs] of proj.explicitMappings.entries()) {
      const targetColExact = viewCols.get(targetColUpper);
      if (!targetColExact) continue;
      for (const ref of refs) {
        if (ref.srcTableUpper) {
          const srcCols = bySrc.get(ref.srcTableUpper);
          const srcColExact = srcCols?.get(ref.srcColUpper);
          if (srcColExact) {
            const srcTableId = tableIdByUpper.get(ref.srcTableUpper)!;
            addEdge(srcTableId, srcColExact, viewId, targetColExact);
            matchedTargets.add(targetColUpper);
          }
        } else {
          for (const [srcUpper, srcCols] of bySrc.entries()) {
            const srcColExact = srcCols.get(ref.srcColUpper);
            if (srcColExact) {
              const srcTableId = tableIdByUpper.get(srcUpper)!;
              addEdge(srcTableId, srcColExact, viewId, targetColExact);
              matchedTargets.add(targetColUpper);
            }
          }
        }
      }
    }

    // 2. Same-name column matches from VIEW_COLUMN_USAGE (for SELECT *, unaliased passthrough, or CTE-renames)
    for (const [srcUpper, srcCols] of bySrc.entries()) {
      const srcTableId = tableIdByUpper.get(srcUpper)!;
      for (const [srcColUpper, srcColExact] of srcCols.entries()) {
        const targetColExact = viewCols.get(srcColUpper);
        if (!targetColExact) continue;
        if (!matchedTargets.has(srcColUpper) || proj.hasSelectStar) {
          addEdge(srcTableId, srcColExact, viewId, targetColExact);
        }
      }
    }
  }

  // 3. Table-level fallback for VIEW_TABLE_USAGE (and any remaining VIEW_COLUMN_USAGE) pairs with no column edge
  for (const row of viewTableUsage) {
    const viewUpper = row.viewId.toUpperCase();
    const srcUpper = row.srcTableId.toUpperCase();
    const viewId = tableIdByUpper.get(viewUpper);
    const srcId = tableIdByUpper.get(srcUpper);
    if (!viewId || !srcId || viewUpper === srcUpper) continue;
    if (!connectedTablePairs.has(`${srcUpper}->${viewUpper}`)) {
      addEdge(srcId, undefined, viewId, undefined, true, 'VIEW_TABLE_USAGE');
    }
  }
  for (const [viewUpper, bySrc] of vcuByView.entries()) {
    const viewId = tableIdByUpper.get(viewUpper)!;
    for (const srcUpper of bySrc.keys()) {
      const srcId = tableIdByUpper.get(srcUpper)!;
      if (!connectedTablePairs.has(`${srcUpper}->${viewUpper}`)) {
        addEdge(srcId, undefined, viewId, undefined, true, 'VIEW_COLUMN_USAGE');
      }
    }
  }

  const catalogLabel = catalogs.size === 1 ? Array.from(catalogs)[0] : 'Synapse Catalog';
  return {
    title: `${catalogLabel} (Synapse Lineage)`,
    description: `${tables.length} tables & views · ${edges.length} lineage edges`,
    layers: pickLayersForTables(tables),
    tables,
    edges
  };
}
