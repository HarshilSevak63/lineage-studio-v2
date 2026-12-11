import yaml from 'js-yaml';
import {
  FALLBACK_PALETTE,
  LAYER_META_CATALOG,
  inferLayerFromName,
  inferPlatform,
  pickLayersForTables
} from '../layers';
import { isAdfObj, parseAdfJson } from './adfParser';
import { inferDbtCrossLayerEdges } from './dbtAutoLinker';
import { isDbtManifestObj, parseDbtManifest } from './dbtManifestParser';
import { isDbtSchemaObj, parseDbtSchemaYaml } from './dbtSchemaParser';
import { normalizeColumn, parseEndpoint } from './helpers';
import {
  isCatalogRowArray,
  looksLikeCatalogCsv,
  parseCatalogRowsToLineage,
  parseCsvToCatalogRows
} from './platformExtractParser';
import { parseSqlToLineage } from './sqlParser';
import type {
  ColumnInput,
  LayerSpec,
  LineageEdge,
  LineageModel,
  MergeSummary,
  RawLineageData,
  RawTableInput,
  TableNode
} from '../types';

export function normalizeModel(rawInput: unknown): LineageModel {
  if (!rawInput || typeof rawInput !== 'object') {
    throw new Error('Root must be a JSON/YAML object.');
  }
  let raw = rawInput as RawLineageData;
  let isAuthoritativeDbtManifest = false;
  if (isCatalogRowArray(rawInput)) {
    raw = parseCatalogRowsToLineage(rawInput);
  } else if (isAdfObj(raw)) {
    raw = parseAdfJson(raw);
  } else if (isDbtSchemaObj(raw)) {
    raw = parseDbtSchemaYaml(raw);
  } else if (isDbtManifestObj(raw)) {
    raw = parseDbtManifest(raw);
    isAuthoritativeDbtManifest = true;
  }

  const rawTables = Array.isArray(raw.tables)
    ? raw.tables
    : Array.isArray(raw.nodes)
      ? raw.nodes
      : null;
  if (!rawTables) {
    throw new Error('JSON must contain a "tables" (or "nodes") array.');
  }

  const tableInfo = raw.tableInfo && typeof raw.tableInfo === 'object' ? raw.tableInfo : {};
  const layers: Record<string, LayerSpec> = {};
  if (raw.layers && typeof raw.layers === 'object') {
    Object.entries(raw.layers).forEach(([k, v], idx) => {
      layers[k] = {
        label: v?.label || k,
        color: v?.color || v?.badge || FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length]
      };
    });
  }

  const tables: TableNode[] = rawTables.map((t, idx) => {
    const id = String(t.id ?? t.name ?? `table_${idx}`);
    const layer = String(t.layer || 'core');
    if (!layers[layer]) {
      const cat = LAYER_META_CATALOG[layer];
      const nIdx = Object.keys(layers).length;
      layers[layer] = cat
        ? { label: cat.label, color: cat.color }
        : { label: layer, color: FALLBACK_PALETTE[nIdx % FALLBACK_PALETTE.length] };
    }
    const rawCols = Array.isArray(t.columns) ? t.columns : Array.isArray(t.cols) ? t.cols : [];
    const cols = rawCols.map(normalizeColumn).filter(c => c.name);
    const ti = tableInfo[id] || {};
    const hasCoords =
      typeof t.x === 'number' && !Number.isNaN(t.x) && typeof t.y === 'number' && !Number.isNaN(t.y);
    const rankHint =
      typeof t.rank === 'number' ? t.rank : typeof t.tier === 'number' ? t.tier : null;

    const platform = inferPlatform(String(t.schema ?? ''), t.platform);
    const tags = Array.isArray(t.tags) ? t.tags.map(String).filter(Boolean) : [];
    const owner = t.owner ? String(t.owner) : undefined;
    const materialization = t.materialization ? String(t.materialization) : undefined;
    const meta = t.meta && typeof t.meta === 'object' ? { ...t.meta } : undefined;

    return {
      id,
      name: String(t.name ?? id),
      schema: String(t.schema ?? ''),
      layer,
      ...(platform ? { platform } : {}),
      tags,
      ...(owner ? { owner } : {}),
      ...(materialization ? { materialization } : {}),
      ...(meta ? { meta } : {}),
      meaning: String(t.meaning ?? ti.meaning ?? ''),
      notes: String(t.notes ?? t.note ?? t.usage ?? ti.usage ?? ''),
      cols,
      rank: rankHint,
      x: hasCoords ? t.x! : null,
      y: hasCoords ? t.y! : null,
      _manual: hasCoords
    };
  });

  const byId = new Map<string, TableNode>(tables.map(t => [t.id, t]));
  const tableIdSet = new Set(byId.keys());
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];
  const edges: LineageEdge[] = [];
  let skippedEdges = 0;

  rawEdges.forEach(ed => {
    if (!ed || typeof ed !== 'object') return;
    let fromNode: string;
    let fromCol: string;
    let toNode: string;
    let toCol: string;
    if (ed.fromNode !== undefined || ed.toNode !== undefined) {
      fromNode = String(ed.fromNode || '');
      fromCol = String(ed.fromCol || '');
      toNode = String(ed.toNode || '');
      toCol = String(ed.toCol || '');
    } else {
      const f = parseEndpoint(ed.from, tableIdSet);
      const to = parseEndpoint(ed.to, tableIdSet);
      fromNode = f.node;
      fromCol = f.col;
      toNode = to.node;
      toCol = to.col;
    }
    if (!byId.has(fromNode) || !byId.has(toNode)) {
      skippedEdges++;
      return;
    }
    if (fromCol) {
      const ft = byId.get(fromNode)!;
      if (!ft.cols.some(c => c.name === fromCol)) ft.cols.push({ name: fromCol, note: '' });
    }
    if (toCol) {
      const tt = byId.get(toNode)!;
      if (!tt.cols.some(c => c.name === toCol)) tt.cols.push({ name: toCol, note: '' });
    }
    edges.push({
      idx: edges.length,
      fromNode,
      fromCol,
      toNode,
      toCol,
      dotted: Boolean(ed.dotted),
      note: String(ed.note || '')
    });
  });

  // Automatically upgrade stale unseparated dbt JSON/drafts (e.g., cached single-'core' dbt projects)
  let finalLayers = layers;
  let autoUpgradedDbt = false;
  const hasExplicitRanks = rawTables.some(
    t => typeof t.rank === 'number' || typeof t.tier === 'number'
  );
  const isSerializedDbtManifest =
    edges.length > 0 &&
    tables.length > 0 &&
    tables.every(t => t.platform === 'dbt');
  if (!isAuthoritativeDbtManifest && !isSerializedDbtManifest && !hasExplicitRanks && tables.length >= 2) {
    const hasUnseparatedDbt = tables.some(t => {
      const inf = inferLayerFromName(t.name, t.schema);
      return (
        t.layer === 'core' && (inf === 'intermediate' || inf === 'finance' || inf === 'marketing')
      );
    });
    const hasRawAndStg =
      tables.some(t => /^raw_/i.test(t.name)) && tables.some(t => /^stg_/i.test(t.name));
    const hasRawToStgEdge = edges.some(e => {
      const fn = byId.get(e.fromNode)?.name || e.fromNode;
      const tn = byId.get(e.toNode)?.name || e.toNode;
      return /^raw_/i.test(fn) && /^stg_/i.test(tn);
    });
    if (hasUnseparatedDbt || (hasRawAndStg && !hasRawToStgEdge)) {
      tables.forEach(t => {
        if (t.layer === 'core') {
          const inf = inferLayerFromName(t.name, t.schema);
          if (inf !== 'core') t.layer = inf;
        }
      });
      const tempEdges = edges.map(ed => ({
        from: ed.fromCol ? `${ed.fromNode}.${ed.fromCol}` : ed.fromNode,
        to: ed.toCol ? `${ed.toNode}.${ed.toCol}` : ed.toNode,
        dotted: ed.dotted,
        note: ed.note
      }));
      const prevCount = tempEdges.length;
      inferDbtCrossLayerEdges(tables, tempEdges);
      for (let i = prevCount; i < tempEdges.length; i++) {
        const ed = tempEdges[i];
        const f = parseEndpoint(ed.from, tableIdSet);
        const to = parseEndpoint(ed.to, tableIdSet);
        if (!byId.has(f.node) || !byId.has(to.node)) continue;
        edges.push({
          idx: edges.length,
          fromNode: f.node,
          fromCol: f.col,
          toNode: to.node,
          toCol: to.col,
          dotted: Boolean(ed.dotted),
          note: String(ed.note || '')
        });
      }
      finalLayers = pickLayersForTables(tables, layers);
      autoUpgradedDbt = true;
    }
  }

  return {
    title: String(raw.title || 'Column Lineage Diagram'),
    description: String(raw.description || ''),
    layers: finalLayers,
    tables,
    edges,
    byId,
    skippedEdges,
    _autoUpgradedDbt: autoUpgradedDbt
  };
}

export function parseSource(text: string): LineageModel {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('Input is empty. Paste JSON or YAML lineage data.');

  let raw: unknown;
  let fmt: 'JSON' | 'YAML' = 'JSON';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    raw = JSON.parse(trimmed);
  } else if (looksLikeCatalogCsv(trimmed)) {
    raw = parseCsvToCatalogRows(trimmed);
  } else {
    raw = yaml.load(trimmed);
    fmt = 'YAML';
  }
  const m = normalizeModel(raw);
  m._format = fmt;
  return m;
}

export function parseImportTextToRaw(
  txt: string,
  existingTables: Array<TableNode | RawTableInput> | null = null,
  defaultTargetName: string | null = null
): RawLineageData {
  let trimmed = String(txt || '').trim();
  if (!trimmed) {
    throw new Error('Paste SQL, dbt manifest.json, dbt schema.yml, or Lineage JSON/YAML first.');
  }
  const fenceMatch = trimmed.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```\s*$/);
  if (fenceMatch) {
    trimmed = fenceMatch[1].trim();
  }
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[') && trimmed.endsWith('}')) {
    const firstBrace = trimmed.indexOf('{');
    if (firstBrace > 0 && firstBrace < 160) {
      const candidate = trimmed.slice(firstBrace);
      try {
        const parsed = JSON.parse(candidate) as unknown;
        if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          Object.keys(parsed as Record<string, unknown>).length > 0
        ) {
          trimmed = candidate;
        }
      } catch {
        // Leave trimmed untouched if prefix-stripped candidate is not valid JSON
      }
    }
  }
  if (
    !trimmed.startsWith('{{') &&
    !trimmed.startsWith('{%') &&
    (trimmed.startsWith('{') || trimmed.startsWith('['))
  ) {
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed) as unknown;
    } catch (err) {
      throw new Error(
        `Invalid or truncated JSON (${(err as Error).message}). Paste the full JSON or use "Load File(s)".`
      );
    }
    if (isCatalogRowArray(obj)) return parseCatalogRowsToLineage(obj, existingTables);
    if (isAdfObj(obj)) return parseAdfJson(obj, existingTables);
    if (isDbtSchemaObj(obj)) return parseDbtSchemaYaml(obj, existingTables);
    if (isDbtManifestObj(obj)) return parseDbtManifest(obj);
    const rec = obj as RawLineageData;
    if (rec && (Array.isArray(rec.tables) || Array.isArray(rec.nodes))) return rec;
    throw new Error('JSON must contain "tables", "nodes", ADF pipelines/datasets, catalog rows, or dbt schema keys.');
  }
  if (
    /"(?:dbt_schema_version|resource_type|depends_on|parent_map|original_file_path)"\s*:/.test(trimmed) ||
    (/^\s*["}\]]/.test(trimmed) && /"\s*:\s*[\[{"0-9tfn]/i.test(trimmed))
  ) {
    const preview = trimmed.slice(0, 40).replace(/\s+/g, ' ');
    throw new Error(
      `Input looks like a truncated JSON fragment (starts with "${preview}..." instead of "{"). Use "Load File(s)" or drag & drop manifest.json instead of copy-pasting.`
    );
  }
  if (looksLikeCatalogCsv(trimmed)) {
    return parseCatalogRowsToLineage(parseCsvToCatalogRows(trimmed), existingTables);
  }
  if (/^\s*(version|models|sources|snapshots|seeds|exposures|tables|nodes|layers|title)\s*:/m.test(trimmed)) {
    const obj = yaml.load(trimmed) as unknown;
    if (isDbtSchemaObj(obj)) return parseDbtSchemaYaml(obj, existingTables);
    const rec = obj as RawLineageData;
    if (rec && typeof rec === 'object' && (Array.isArray(rec.tables) || Array.isArray(rec.nodes))) {
      return rec;
    }
  }
  return parseSqlToLineage(trimmed, existingTables, defaultTargetName);
}

export function serializeModelToRaw(model: LineageModel): RawLineageData {
  return {
    title: model.title,
    description: model.description,
    layers: model.layers,
    tables: model.tables.map(t => {
      const out: RawTableInput = {
        id: t.id,
        name: t.name,
        schema: t.schema || '',
        layer: t.layer,
        ...(t.platform ? { platform: t.platform } : {}),
        ...(t.tags?.length ? { tags: t.tags } : {}),
        ...(t.owner ? { owner: t.owner } : {}),
        ...(t.materialization ? { materialization: t.materialization } : {}),
        ...(t.meta ? { meta: t.meta } : {}),
        meaning: t.meaning || '',
        columns: t.cols.map(c =>
          c.note || c.dataType || c.isPk || c.isFk || c.tags?.length
            ? {
                name: c.name,
                ...(c.note ? { note: c.note } : {}),
                ...(c.dataType ? { dataType: c.dataType } : {}),
                ...(typeof c.nullable === 'boolean' ? { nullable: c.nullable } : {}),
                ...(c.isPk ? { isPk: true } : {}),
                ...(c.isFk ? { isFk: true } : {}),
                ...(c.tags?.length ? { tags: c.tags } : {})
              }
            : c.name
        )
      };
      if (t.notes) out.notes = t.notes;
      if (t._manual && typeof t.x === 'number' && typeof t.y === 'number') {
        out.x = Math.round(t.x);
        out.y = Math.round(t.y);
      }
      return out;
    }),
    edges: model.edges.map(ed => {
      const out: {
        from: string;
        to: string;
        dotted?: boolean;
        note?: string;
      } = {
        from: ed.fromCol ? `${ed.fromNode}.${ed.fromCol}` : ed.fromNode,
        to: ed.toCol ? `${ed.toNode}.${ed.toCol}` : ed.toNode
      };
      if (ed.dotted) out.dotted = true;
      if (ed.note) out.note = ed.note;
      return out;
    })
  };
}

export function mergeParsedIntoExisting(
  currentModel: LineageModel,
  parsed: RawLineageData
): MergeSummary {
  const incomingTables: RawTableInput[] = Array.isArray(parsed.tables)
    ? parsed.tables
    : Array.isArray(parsed.nodes)
      ? parsed.nodes
      : [];
  const incomingEdges = Array.isArray(parsed.edges) ? parsed.edges : [];

  if (!currentModel || !Array.isArray(currentModel.tables) || currentModel.tables.length === 0) {
    const fresh = normalizeModel(parsed);
    return {
      addedTables: fresh.tables.length,
      updatedTables: 0,
      addedEdges: fresh.edges.length,
      totalTables: fresh.tables.length,
      totalEdges: fresh.edges.length,
      mergedRaw: serializeModelToRaw(fresh)
    };
  }

  const tblMap = new Map<string, RawTableInput>();
  const byLowerId = new Map<string, string>();
  const byLowerName = new Map<string, string>();

  const mergedTables: RawTableInput[] = currentModel.tables.map(t => {
    const cleanTbl: RawTableInput = {
      id: t.id,
      name: t.name,
      schema: t.schema || '',
      layer: t.layer || 'core',
      ...(t.platform ? { platform: t.platform } : {}),
      ...(t.tags?.length ? { tags: [...t.tags] } : {}),
      ...(t.owner ? { owner: t.owner } : {}),
      ...(t.materialization ? { materialization: t.materialization } : {}),
      meaning: t.meaning || '',
      columns: t.cols.map(c =>
        c.note || c.dataType || c.isPk || c.isFk || c.tags?.length
          ? {
              name: c.name,
              ...(c.note ? { note: c.note } : {}),
              ...(c.dataType ? { dataType: c.dataType } : {}),
              ...(typeof c.nullable === 'boolean' ? { nullable: c.nullable } : {}),
              ...(c.isPk ? { isPk: true } : {}),
              ...(c.isFk ? { isFk: true } : {}),
              ...(c.tags?.length ? { tags: c.tags } : {})
            }
          : c.name
      )
    };
    if (t.notes) cleanTbl.notes = t.notes;
    if (t._manual && typeof t.x === 'number' && typeof t.y === 'number') {
      cleanTbl.x = Math.round(t.x);
      cleanTbl.y = Math.round(t.y);
    }
    tblMap.set(String(cleanTbl.id), cleanTbl);
    byLowerId.set(String(cleanTbl.id).toLowerCase(), String(cleanTbl.id));
    byLowerName.set(String(cleanTbl.name).toLowerCase(), String(cleanTbl.id));
    return cleanTbl;
  });

  const idRemap = new Map<string, string>();
  let addedTables = 0;
  let updatedTables = 0;
  const isGenericMeaning = (m: unknown, name: string) =>
    !m || m === name || m === 'Imported SQL Source' || m === 'Imported SQL Table';

  incomingTables.forEach((nt, idx) => {
    if (!nt || typeof nt !== 'object') return;
    const rawId = String(nt.id ?? nt.name ?? `imported_${idx}`);
    const rawName = String(nt.name ?? rawId);
    const existingId =
      (tblMap.has(rawId) ? rawId : null) ||
      byLowerId.get(rawId.toLowerCase()) ||
      byLowerName.get(rawName.toLowerCase());
    const rawCols = Array.isArray(nt.columns) ? nt.columns : Array.isArray(nt.cols) ? nt.cols : [];
    const normCols = rawCols.map(normalizeColumn).filter(c => c.name);

    if (existingId) {
      idRemap.set(rawId, existingId);
      const ex = tblMap.get(existingId)!;
      let changed = false;
      if (!ex.schema && nt.schema) {
        ex.schema = String(nt.schema);
        changed = true;
      }
      if (
        isGenericMeaning(ex.meaning, String(ex.name)) &&
        nt.meaning &&
        !isGenericMeaning(nt.meaning, rawName)
      ) {
        ex.meaning = String(nt.meaning);
        changed = true;
      }
      if (!ex.platform && nt.platform) {
        ex.platform = nt.platform;
        changed = true;
      }
      if (Array.isArray(nt.tags) && nt.tags.length) {
        const mergedTags = Array.from(new Set([...(ex.tags || []), ...nt.tags.map(String)]));
        ex.tags = mergedTags;
        changed = true;
      }
      if (!ex.owner && nt.owner) {
        ex.owner = nt.owner;
        changed = true;
      }
      if (!ex.materialization && nt.materialization) {
        ex.materialization = nt.materialization;
        changed = true;
      }
      if ((!ex.layer || ex.layer === 'core') && nt.layer && nt.layer !== 'core') {
        ex.layer = String(nt.layer);
        changed = true;
      }
      const exCols: ColumnInput[] = Array.isArray(ex.columns) ? [...ex.columns] : [];
      const colIdxByName = new Map<string, number>();
      exCols.forEach((c, ci) => {
        const cn = typeof c === 'string' ? c : String(c?.name || '');
        if (cn) colIdxByName.set(cn, ci);
      });
      normCols.forEach(nc => {
        if (!colIdxByName.has(nc.name)) {
          exCols.push(nc.note ? { name: nc.name, note: nc.note } : nc.name);
          colIdxByName.set(nc.name, exCols.length - 1);
          changed = true;
        } else if (nc.note) {
          const ci = colIdxByName.get(nc.name)!;
          const cur = exCols[ci];
          if (typeof cur === 'string') {
            exCols[ci] = { name: cur, note: nc.note };
            changed = true;
          } else if (cur && !cur.note) {
            cur.note = nc.note;
            changed = true;
          }
        }
      });
      ex.columns = exCols;
      if (changed) updatedTables++;
    } else {
      const newTbl: RawTableInput = {
        id: rawId,
        name: rawName,
        schema: String(nt.schema || ''),
        layer: String(nt.layer || 'core'),
        ...(nt.platform ? { platform: nt.platform } : {}),
        ...(Array.isArray(nt.tags) && nt.tags.length ? { tags: nt.tags.map(String) } : {}),
        ...(nt.owner ? { owner: String(nt.owner) } : {}),
        ...(nt.materialization ? { materialization: String(nt.materialization) } : {}),
        ...(nt.meta ? { meta: nt.meta } : {}),
        meaning: String(nt.meaning || ''),
        columns: normCols.map(c =>
          c.note || c.dataType || c.isPk || c.isFk || c.tags?.length
            ? {
                name: c.name,
                ...(c.note ? { note: c.note } : {}),
                ...(c.dataType ? { dataType: c.dataType } : {}),
                ...(typeof c.nullable === 'boolean' ? { nullable: c.nullable } : {}),
                ...(c.isPk ? { isPk: true } : {}),
                ...(c.isFk ? { isFk: true } : {}),
                ...(c.tags?.length ? { tags: c.tags } : {})
              }
            : c.name
        )
      };
      if (nt.notes || nt.note || nt.usage) {
        newTbl.notes = String(nt.notes ?? nt.note ?? nt.usage);
      }
      tblMap.set(rawId, newTbl);
      byLowerId.set(rawId.toLowerCase(), rawId);
      byLowerName.set(rawName.toLowerCase(), rawId);
      idRemap.set(rawId, rawId);
      mergedTables.push(newTbl);
      addedTables++;
    }
  });

  const edgeSet = new Set<string>();
  const mergedEdges = currentModel.edges.map(ed => {
    const key = `${ed.fromNode}.${ed.fromCol}->${ed.toNode}.${ed.toCol}`;
    edgeSet.add(key);
    const out: { from: string; to: string; dotted?: boolean; note?: string } = {
      from: ed.fromCol ? `${ed.fromNode}.${ed.fromCol}` : ed.fromNode,
      to: ed.toCol ? `${ed.toNode}.${ed.toCol}` : ed.toNode
    };
    if (ed.dotted) out.dotted = true;
    if (ed.note) out.note = ed.note;
    return out;
  });

  const lookupIdSet = new Set([...tblMap.keys(), ...idRemap.keys()]);
  let addedEdges = 0;
  incomingEdges.forEach(ed => {
    if (!ed || typeof ed !== 'object') return;
    let fromNode: string;
    let fromCol: string;
    let toNode: string;
    let toCol: string;
    if (ed.fromNode !== undefined || ed.toNode !== undefined) {
      fromNode = String(ed.fromNode || '');
      fromCol = String(ed.fromCol || '');
      toNode = String(ed.toNode || '');
      toCol = String(ed.toCol || '');
    } else {
      const f = parseEndpoint(ed.from, lookupIdSet);
      const t = parseEndpoint(ed.to, lookupIdSet);
      fromNode = f.node;
      fromCol = f.col;
      toNode = t.node;
      toCol = t.col;
    }
    fromNode =
      idRemap.get(fromNode) ||
      byLowerId.get(fromNode.toLowerCase()) ||
      byLowerName.get(fromNode.toLowerCase()) ||
      fromNode;
    toNode =
      idRemap.get(toNode) ||
      byLowerId.get(toNode.toLowerCase()) ||
      byLowerName.get(toNode.toLowerCase()) ||
      toNode;
    if (!tblMap.has(fromNode) || !tblMap.has(toNode)) return;
    const key = `${fromNode}.${fromCol}->${toNode}.${toCol}`;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      const out: { from: string; to: string; dotted?: boolean; note?: string } = {
        from: fromCol ? `${fromNode}.${fromCol}` : fromNode,
        to: toCol ? `${toNode}.${toCol}` : toNode
      };
      if (ed.dotted) out.dotted = true;
      if (ed.note) out.note = ed.note;
      mergedEdges.push(out);
      addedEdges++;
    }
  });

  const baseAndNewLayers = Object.assign({}, currentModel.layers || {}, parsed.layers || {});
  const inferredAdded = inferDbtCrossLayerEdges(mergedTables, mergedEdges);
  addedEdges += inferredAdded;
  const mergedLayers = pickLayersForTables(mergedTables, baseAndNewLayers);

  const mergedRaw: RawLineageData = {
    title: currentModel.title || parsed.title || 'Merged Lineage',
    description: `${mergedTables.length} tables · ${mergedEdges.length} edges`,
    layers: mergedLayers,
    tables: mergedTables,
    edges: mergedEdges
  };

  return {
    addedTables,
    updatedTables,
    addedEdges,
    totalTables: mergedTables.length,
    totalEdges: mergedEdges.length,
    mergedRaw
  };
}
