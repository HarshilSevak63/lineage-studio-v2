import { inferLayerFromName, inferPlatform, pickLayersForTables } from '../layers';
import { buildExistingTableLookup } from './helpers';
import { parseSqlToLineage } from './sqlParser';
import type {
  ColumnInput,
  RawEdgeInput,
  RawLineageData,
  RawTableInput,
  TableNode
} from '../types';

export interface StaticCatalogRow {
  platform?: string;
  schema_name?: string;
  schema?: string;
  table_name?: string;
  table?: string;
  table_type?: string;
  materialization?: string;
  column_name?: string;
  column?: string;
  data_type?: string;
  dataType?: string;
  is_nullable?: string | boolean;
  key_type?: string;
  tags?: string;
  description?: string;
  upstream_ref?: string;
  upstream?: string;
  view_sql?: string;
  view_definition?: string;
}

const KNOWN_HEADERS = new Set([
  'platform',
  'schema_name',
  'schema',
  'table_name',
  'table',
  'table_type',
  'materialization',
  'column_name',
  'column',
  'data_type',
  'datatype',
  'is_nullable',
  'key_type',
  'tags',
  'description',
  'upstream_ref',
  'upstream',
  'view_sql',
  'view_definition'
]);

function splitCsvLine(line: string, delim = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const KNOWN_PLATFORMS = new Set([
  'ssms',
  'snowflake',
  'postgres',
  'postgresql',
  'databricks',
  'redshift',
  'bigquery',
  'dbt'
]);

const KNOWN_TABLE_TYPES = new Set([
  'BASE TABLE',
  'VIEW',
  'TABLE',
  'MATERIALIZED VIEW',
  'EXTERNAL TABLE',
  'LOCAL TEMPORARY'
]);

function hasCatalogHeader(cols: string[]): boolean {
  const lower = cols.map(c => c.toLowerCase());
  const hasTable = lower.includes('table_name') || lower.includes('table');
  const hasColOrType = lower.includes('column_name') || lower.includes('column') || lower.includes('schema_name');
  return hasTable && hasColOrType && lower.some(c => KNOWN_HEADERS.has(c));
}

function looksLikeHeaderlessCatalogRow(cols: string[]): boolean {
  if (cols.length < 6) return false;
  const plat = cols[0].toLowerCase();
  const tableType = (cols[3] || '').toUpperCase();
  return KNOWN_PLATFORMS.has(plat) || KNOWN_TABLE_TYPES.has(tableType);
}

export function looksLikeCatalogCsv(txt: string): boolean {
  const firstLine = String(txt || '').trim().split(/\r?\n/)[0] || '';
  if (!firstLine.includes(',') && !firstLine.includes('\t')) return false;
  const delim = firstLine.includes('\t') ? '\t' : ',';
  const cols = splitCsvLine(firstLine, delim);
  return hasCatalogHeader(cols) || looksLikeHeaderlessCatalogRow(cols);
}

export function isCatalogRowArray(obj: unknown): obj is StaticCatalogRow[] {
  if (!Array.isArray(obj) || obj.length === 0) return false;
  const first = obj[0];
  if (!first || typeof first !== 'object') return false;
  const keys = Object.keys(first).map(k => k.toLowerCase());
  return (keys.includes('table_name') || keys.includes('table')) &&
    (keys.includes('column_name') || keys.includes('column') || keys.includes('schema_name'));
}

function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        cur += ch;
      }
    } else if (!inQuotes && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (cur.trim().length > 0) records.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim().length > 0) records.push(cur);
  return records;
}

export function parseCsvToCatalogRows(csvText: string): StaticCatalogRow[] {
  const lines = splitCsvRecords(String(csvText || '').trim());
  if (!lines.length) throw new Error('Catalog CSV is empty.');
  const delim = lines[0].includes('\t') ? '\t' : ',';
  const firstCols = splitCsvLine(lines[0], delim);
  const headerPresent = hasCatalogHeader(firstCols);

  let headers: string[];
  let startIdx: number;
  if (headerPresent) {
    if (lines.length < 2) throw new Error('Catalog CSV must contain header and at least one row.');
    headers = firstCols.map(h => h.toLowerCase());
    startIdx = 1;
  } else {
    // Support headerless exports (e.g., SSMS default grid copy/CSV without column headers)
    const isSnowflakeNoHeader = firstCols[0].toLowerCase() === 'snowflake';
    headers = isSnowflakeNoHeader
      ? ['platform', 'schema_name', 'table_name', 'table_type', 'column_name', 'data_type', 'is_nullable', 'tags', 'description', 'upstream_ref', 'view_sql']
      : ['platform', 'schema_name', 'table_name', 'table_type', 'column_name', 'data_type', 'is_nullable', 'key_type', 'upstream_ref', 'tags', 'description'];
    startIdx = 0;
  }

  const rows: StaticCatalogRow[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const vals = splitCsvLine(lines[i], delim);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (vals[idx] !== undefined && vals[idx] !== '') row[h] = vals[idx];
    });
    rows.push(row as StaticCatalogRow);
  }
  return rows;
}

export function parseCatalogRowsToLineage(
  rows: StaticCatalogRow[],
  existingTables: Array<TableNode | RawTableInput> | null = null,
  platformOverride?: string
): RawLineageData {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('No catalog metadata rows found.');
  }
  const existingByKey = buildExistingTableLookup(existingTables);
  const tableMap = new Map<string, RawTableInput>();
  const colSets = new Map<string, Set<string>>();
  const lookup = new Map<string, string>();
  const pendingUpstreams: Array<{ fromRef: string; toId: string; toCol: string }> = [];
  const viewSqlByTable = new Map<string, string>();

  rows.forEach(rawRow => {
    // Normalize lowercase keys
    const r: Record<string, unknown> = {};
    Object.entries(rawRow).forEach(([k, v]) => {
      r[k.toLowerCase()] = v;
    });
    const tname = String(r.table_name || r.table || '').trim();
    if (!tname) return;
    const schema = String(r.schema_name || r.schema || '').trim();
    const tid = schema ? `${schema}.${tname}` : tname;
    const plat = inferPlatform(schema, platformOverride || (r.platform ? String(r.platform) : undefined));
    const ttype = String(r.table_type || r.materialization || '').toUpperCase();
    const mat = ttype.includes('VIEW') ? 'VIEW' : ttype ? 'TABLE' : undefined;

    if (!tableMap.has(tid)) {
      const tags = String(r.tags || '')
        .split(/[|;]+/)
        .map(s => s.trim())
        .filter(Boolean);
      if (mat && !tags.includes(mat.toLowerCase())) tags.push(mat.toLowerCase());
      tableMap.set(tid, {
        id: tid,
        name: tname,
        schema,
        layer: inferLayerFromName(tname, schema),
        ...(plat ? { platform: plat } : {}),
        ...(mat ? { materialization: mat } : {}),
        ...(tags.length ? { tags } : {}),
        meaning: String(r.description || `${plat ? plat.toUpperCase() + ' ' : ''}${schema ? schema + '.' : ''}${tname}`),
        columns: []
      });
      colSets.set(tid, new Set());
      lookup.set(tid.toLowerCase(), tid);
      lookup.set(tname.toLowerCase(), tid);
    }

    const colName = String(r.column_name || r.column || '').trim();
    if (colName && !colSets.get(tid)!.has(colName)) {
      colSets.get(tid)!.add(colName);
      const dt = String(r.data_type || r.datatype || '').trim();
      const kt = String(r.key_type || '').toUpperCase();
      const isPk = kt.includes('PK') || kt.includes('PRIMARY');
      const isFk = kt.includes('FK') || kt.includes('FOREIGN');
      const nullable =
        typeof r.is_nullable === 'boolean'
          ? r.is_nullable
          : String(r.is_nullable || '').toUpperCase() === 'YES' ||
            String(r.is_nullable || '').toUpperCase() === 'TRUE';

      const colObj: ColumnInput = {
        name: colName,
        ...(dt ? { dataType: dt } : {}),
        ...(r.is_nullable !== undefined ? { nullable } : {}),
        ...(isPk ? { isPk: true } : {}),
        ...(isFk ? { isFk: true } : {})
      };
      tableMap.get(tid)!.columns!.push(colObj);
    }

    const upRef = String(r.upstream_ref || r.upstream || '').trim();
    if (upRef) {
      upRef
        .split(/[|;]+/)
        .map(s => s.trim())
        .filter(Boolean)
        .forEach(ref => pendingUpstreams.push({ fromRef: ref, toId: tid, toCol: colName }));
    }

    const viewSql = String(r.view_sql || r.view_definition || '').trim();
    if (viewSql && !viewSqlByTable.has(tid)) {
      viewSqlByTable.set(tid, viewSql);
    }
  });

  if (!tableMap.size) {
    throw new Error('Could not find valid table/column rows in catalog extract.');
  }

  const tables = Array.from(tableMap.values());
  const edges: RawEdgeInput[] = [];
  const seen = new Set<string>();
  const viewLinkedPairs = new Set<string>();

  if (viewSqlByTable.size > 0) {
    const sqlChunks: string[] = [];
    viewSqlByTable.forEach((vsql, tid) => {
      const normalizedSql = /^\s*CREATE\b/i.test(vsql)
        ? vsql
        : `CREATE VIEW ${tid} AS\n${vsql};`;
      sqlChunks.push(normalizedSql.endsWith(';') ? normalizedSql : `${normalizedSql};`);
    });
    try {
      const combinedExisting = [...(existingTables || []), ...tables];
      const sqlLineage = parseSqlToLineage(sqlChunks.join('\n\n'), combinedExisting);
      (sqlLineage.edges || []).forEach(ed => {
        const key = `${ed.from}->${ed.to}`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push(ed);
          const fromTbl = String(ed.from).split('.').slice(0, -1).join('.') || String(ed.from);
          const toTbl = String(ed.to).split('.').slice(0, -1).join('.') || String(ed.to);
          viewLinkedPairs.add(`${fromTbl.toLowerCase()}->${toTbl.toLowerCase()}`);
        }
      });
    } catch {
      // Fall back gracefully to upstream_ref table dependencies if view SQL fails to parse
    }
  }

  pendingUpstreams.forEach(pu => {
    // upRef can be schema.table.col OR table.col OR schema.table OR table
    const parts = pu.fromRef.split('.').map(s => s.trim()).filter(Boolean);
    let srcId: string | undefined;
    let srcCol = '';
    if (parts.length >= 3) {
      const schemaTbl = parts.slice(0, -1).join('.').toLowerCase();
      const tblOnly = parts[parts.length - 2].toLowerCase();
      srcId = lookup.get(schemaTbl) || existingByKey.get(schemaTbl)?.id || lookup.get(tblOnly) || existingByKey.get(tblOnly)?.id;
      srcCol = parts[parts.length - 1];
    } else if (parts.length === 2) {
      const full = parts.join('.').toLowerCase();
      const p0 = parts[0].toLowerCase();
      srcId = lookup.get(full) || existingByKey.get(full)?.id;
      if (!srcId) {
        srcId = lookup.get(p0) || existingByKey.get(p0)?.id;
        srcCol = parts[1];
      }
    } else if (parts.length === 1) {
      const p0 = parts[0].toLowerCase();
      srcId = lookup.get(p0) || existingByKey.get(p0)?.id;
    }

    if (srcId && srcId !== pu.toId) {
      if (!srcCol && viewLinkedPairs.has(`${srcId.toLowerCase()}->${pu.toId.toLowerCase()}`)) {
        return;
      }
      const from = srcCol ? `${srcId}.${srcCol}` : srcId;
      const to = srcCol && pu.toCol ? `${pu.toId}.${pu.toCol}` : srcCol ? pu.toId : pu.toId;
      const key = `${from}->${to}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push({ from, to, note: 'Catalog metadata dependency' });
      }
    }
  });

  const firstPlat = tables[0]?.platform?.toUpperCase();
  return {
    title: firstPlat ? `${firstPlat} Catalog (${tables.length} objects)` : `Catalog Extract (${tables.length} objects)`,
    description: `Parsed ${tables.length} tables/views & ${edges.length} links from catalog extract`,
    layers: pickLayersForTables(tables),
    tables,
    edges
  };
}

export const STATIC_EXTRACTOR_QUERIES: Record<
  'ssms' | 'snowflake' | 'postgres' | 'databricks',
  { title: string; subtitle: string; sql: string }
> = {
  ssms: {
    title: 'SQL Server (SSMS) Catalog + Dependencies Query',
    subtitle: 'Run in SSMS and export Results -> Save as CSV (or JSON), then paste/upload below',
    sql: `SELECT
  'ssms' AS platform,
  t.TABLE_SCHEMA AS schema_name,
  t.TABLE_NAME AS table_name,
  t.TABLE_TYPE AS table_type,
  c.COLUMN_NAME AS column_name,
  c.DATA_TYPE + CASE
    WHEN c.CHARACTER_MAXIMUM_LENGTH > 0 THEN '(' + CAST(c.CHARACTER_MAXIMUM_LENGTH AS VARCHAR) + ')'
    WHEN c.NUMERIC_PRECISION IS NOT NULL AND c.DATA_TYPE IN ('decimal','numeric') THEN '(' + CAST(c.NUMERIC_PRECISION AS VARCHAR) + ',' + CAST(ISNULL(c.NUMERIC_SCALE,0) AS VARCHAR) + ')'
    ELSE '' END AS data_type,
  c.IS_NULLABLE AS is_nullable,
  CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 'PK'
       WHEN fk.parent_column_id IS NOT NULL THEN 'FK' ELSE '' END AS key_type,
  COALESCE(rs.name + '.' + rt.name + '.' + rc.name,
           d.referenced_schema_name + '.' + d.referenced_entity_name, '') AS upstream_ref
FROM INFORMATION_SCHEMA.TABLES t
JOIN INFORMATION_SCHEMA.COLUMNS c
  ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
LEFT JOIN (
  SELECT kcu.TABLE_SCHEMA, kcu.TABLE_NAME, kcu.COLUMN_NAME
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
  WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
) pk ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA AND pk.TABLE_NAME = c.TABLE_NAME AND pk.COLUMN_NAME = c.COLUMN_NAME
LEFT JOIN sys.tables pt ON pt.name = t.TABLE_NAME AND SCHEMA_NAME(pt.schema_id) = t.TABLE_SCHEMA
LEFT JOIN sys.columns pc ON pc.object_id = pt.object_id AND pc.name = c.COLUMN_NAME
LEFT JOIN sys.foreign_key_columns fk ON fk.parent_object_id = pt.object_id AND fk.parent_column_id = pc.column_id
LEFT JOIN sys.tables rt ON fk.referenced_object_id = rt.object_id
LEFT JOIN sys.schemas rs ON rt.schema_id = rs.schema_id
LEFT JOIN sys.columns rc ON fk.referenced_object_id = rc.object_id AND fk.referenced_column_id = rc.column_id
LEFT JOIN sys.sql_expression_dependencies d ON d.referencing_id = OBJECT_ID(QUOTENAME(t.TABLE_SCHEMA)+'.'+QUOTENAME(t.TABLE_NAME))
ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION;`
  },
  snowflake: {
    title: 'Snowflake Catalog, Dependencies & Views Query',
    subtitle: 'Run in Snowsight and download CSV/JSON, then paste or drop into Lineage Studio',
    sql: `SELECT
  'snowflake' AS platform,
  c.TABLE_SCHEMA AS schema_name,
  c.TABLE_NAME AS table_name,
  t.TABLE_TYPE AS table_type,
  c.COLUMN_NAME AS column_name,
  c.DATA_TYPE AS data_type,
  c.IS_NULLABLE AS is_nullable,
  COALESCE(LISTAGG(DISTINCT tr.TAG_NAME || ':' || tr.TAG_VALUE, '|'), '') AS tags,
  COALESCE(c.COMMENT, t.COMMENT, '') AS description,
  COALESCE(LISTAGG(DISTINCT od.REFERENCED_SCHEMA || '.' || od.REFERENCED_OBJECT_NAME, '|'), '') AS upstream_ref,
  COALESCE(MAX(v.VIEW_DEFINITION), '') AS view_sql
FROM INFORMATION_SCHEMA.TABLES t
JOIN INFORMATION_SCHEMA.COLUMNS c
  ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
LEFT JOIN INFORMATION_SCHEMA.VIEWS v
  ON v.TABLE_SCHEMA = t.TABLE_SCHEMA AND v.TABLE_NAME = t.TABLE_NAME
LEFT JOIN SNOWFLAKE.ACCOUNT_USAGE.OBJECT_DEPENDENCIES od
  ON od.REFERENCING_DATABASE = CURRENT_DATABASE()
  AND od.REFERENCING_SCHEMA = t.TABLE_SCHEMA
  AND od.REFERENCING_OBJECT_NAME = t.TABLE_NAME
LEFT JOIN SNOWFLAKE.ACCOUNT_USAGE.TAG_REFERENCES tr
  ON tr.OBJECT_SCHEMA = t.TABLE_SCHEMA AND tr.OBJECT_NAME = t.TABLE_NAME AND tr.DOMAIN = 'TABLE'
WHERE t.TABLE_SCHEMA != 'INFORMATION_SCHEMA'
GROUP BY 1,2,3,4,5,6,7,9
ORDER BY 2,3;`
  },
  postgres: {
    title: 'PostgreSQL Catalog + Foreign Keys Query',
    subtitle: 'Run in psql or pgAdmin and export Results as CSV (or JSON), then paste/upload below',
    sql: `SELECT
  'postgres' AS platform,
  t.table_schema AS schema_name,
  t.table_name AS table_name,
  t.table_type AS table_type,
  c.column_name AS column_name,
  c.data_type || CASE
    WHEN c.character_maximum_length IS NOT NULL THEN '(' || c.character_maximum_length || ')'
    WHEN c.numeric_precision IS NOT NULL AND c.data_type IN ('numeric','decimal') THEN '(' || c.numeric_precision || ',' || COALESCE(c.numeric_scale, 0) || ')'
    ELSE '' END AS data_type,
  c.is_nullable AS is_nullable,
  CASE WHEN pk.column_name IS NOT NULL THEN 'PK'
       WHEN fk.column_name IS NOT NULL THEN 'FK' ELSE '' END AS key_type,
  COALESCE(fk.ref_schema || '.' || fk.ref_table || '.' || fk.ref_col, '') AS upstream_ref
FROM information_schema.tables t
JOIN information_schema.columns c
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
LEFT JOIN (
  SELECT kcu.table_schema, kcu.table_name, kcu.column_name
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  WHERE tc.constraint_type = 'PRIMARY KEY'
) pk ON pk.table_schema = c.table_schema AND pk.table_name = c.table_name AND pk.column_name = c.column_name
LEFT JOIN (
  SELECT kcu.table_schema, kcu.table_name, kcu.column_name,
         ccu.table_schema AS ref_schema, ccu.table_name AS ref_table, ccu.column_name AS ref_col
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu
    ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
  WHERE tc.constraint_type = 'FOREIGN KEY'
) fk ON fk.table_schema = c.table_schema AND fk.table_name = c.table_name AND fk.column_name = c.column_name
WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY t.table_schema, t.table_name, c.ordinal_position;`
  },
  databricks: {
    title: 'Databricks Unity Catalog + Column Lineage Query',
    subtitle: 'Run in Databricks SQL Editor and export CSV/JSON',
    sql: `SELECT
  'databricks' AS platform,
  c.table_schema AS schema_name,
  c.table_name AS table_name,
  t.table_type AS table_type,
  c.column_name AS column_name,
  c.full_data_type AS data_type,
  c.is_nullable AS is_nullable,
  COALESCE(l.source_table_full_name || '.' || l.source_column_name, '') AS upstream_ref
FROM system.information_schema.columns c
JOIN system.information_schema.tables t
  ON c.table_catalog = t.table_catalog AND c.table_schema = t.table_schema AND c.table_name = t.table_name
LEFT JOIN system.access.column_lineage l
  ON l.target_table_schema = c.table_schema AND l.target_table_name = c.table_name AND l.target_column_name = c.column_name
WHERE c.table_schema != 'information_schema'
LIMIT 5000;`
  }
};
