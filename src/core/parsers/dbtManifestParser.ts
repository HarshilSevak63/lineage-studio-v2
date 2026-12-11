import { inferLayerFromName, pickLayersForTables, type DbtItemMetaHint } from '../layers';
import type { RawEdgeInput, RawLineageData, RawTableInput } from '../types';

interface ManifestNode extends DbtItemMetaHint {
  resource_type?: string;
  name?: string;
  schema?: string;
  source_name?: string;
  description?: string;
  depends_on?: { nodes?: string[] };
  columns?: Record<string, { name?: string; description?: string; data_type?: string }>;
}

interface ManifestData {
  metadata?: { project_name?: string; dbt_schema_version?: string };
  sources?: Record<string, ManifestNode>;
  nodes?: Record<string, ManifestNode>;
  exposures?: Record<string, ManifestNode>;
  parent_map?: Record<string, string[]>;
}

interface MutableManifestTable {
  id: string;
  name: string;
  schema: string;
  layer: string;
  tags: string[];
  owner?: string;
  materialization?: string;
  meaning: string;
  columns: Map<string, { name: string; note: string; dataType?: string }>;
}

const SKIP_RESOURCE_TYPES = new Set([
  'test',
  'unit_test',
  'operation',
  'sql_operation',
  'macro'
]);

export function isDbtManifestObj(obj: unknown): obj is ManifestData {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const o = obj as ManifestData;
  return Boolean(
    o.nodes &&
      !Array.isArray(o.nodes) &&
      (o.parent_map || o.metadata?.dbt_schema_version || o.sources || o.exposures)
  );
}

export function parseDbtManifest(manifest: ManifestData): RawLineageData {
  if (!manifest || typeof manifest !== 'object' || (!manifest.nodes && !manifest.sources && !manifest.exposures)) {
    throw new Error('Not a valid dbt manifest.json (missing nodes/sources/exposures).');
  }

  const rawEntries: Array<[string, ManifestNode]> = [
    ...Object.entries(manifest.sources || {}),
    ...Object.entries(manifest.nodes || {}),
    ...Object.entries(manifest.exposures || {})
  ];

  const tableMap = new Map<string, MutableManifestTable>();
  const edges: RawEdgeInput[] = [];
  const edgeSet = new Set<string>();

  rawEntries.forEach(([uid, item]) => {
    if (!item || typeof item !== 'object') return;
    const rtype = item.resource_type || uid.split('.')[0];
    if (SKIP_RESOURCE_TYPES.has(rtype)) return;
    const name = item.name || uid.split('.').pop() || uid;
    const schema = item.schema || item.source_name || '';
    let layer = inferLayerFromName(name, schema, item);
    if (rtype === 'source') layer = 'source';
    else if (rtype === 'exposure') layer = 'final';
    else if (rtype === 'seed' || rtype === 'snapshot') layer = 'staging';

    const rawTags = [
      ...(Array.isArray(item.tags) ? item.tags : []),
      ...(Array.isArray(item.config?.tags) ? item.config.tags : [])
    ];
    const tags = Array.from(new Set(rawTags.map(String).map(s => s.trim()).filter(Boolean)));
    const rawOwner = item.meta?.owner ?? item.config?.meta?.owner;
    const owner = typeof rawOwner === 'string' && rawOwner.trim() ? rawOwner.trim() : undefined;
    const rawMat = item.config?.materialized;
    const materialization =
      typeof rawMat === 'string' && rawMat.trim() ? rawMat.trim().toUpperCase() : undefined;

    const cols = new Map<string, { name: string; note: string; dataType?: string }>();
    if (item.columns && typeof item.columns === 'object') {
      Object.entries(item.columns).forEach(([cn, cobj]) => {
        const cname = cobj?.name || cn;
        const dt = typeof cobj?.data_type === 'string' ? cobj.data_type.trim() : '';
        cols.set(cname, {
          name: cname,
          note: cobj?.description || '',
          ...(dt ? { dataType: dt } : {})
        });
      });
    }
    tableMap.set(uid, {
      id: uid,
      name,
      schema,
      layer,
      tags,
      ...(owner ? { owner } : {}),
      ...(materialization ? { materialization } : {}),
      meaning: item.description || `${rtype}: ${name}`,
      columns: cols
    });
  });

  rawEntries.forEach(([uid, item]) => {
    const tgt = tableMap.get(uid);
    if (!tgt) return;
    const parents = Array.from(
      new Set([...(manifest.parent_map?.[uid] || []), ...(item.depends_on?.nodes || [])])
    );
    parents.forEach(pid => {
      const src = tableMap.get(pid);
      if (!src) return;
      let matchedColEdge = false;
      tgt.columns.forEach((_, cname) => {
        if (src.columns.has(cname)) {
          const ek = `${pid}.${cname}->${uid}.${cname}`;
          if (!edgeSet.has(ek)) {
            edgeSet.add(ek);
            edges.push({ from: `${pid}.${cname}`, to: `${uid}.${cname}` });
          }
          matchedColEdge = true;
        }
      });
      if (!matchedColEdge) {
        const sFirst = Array.from(src.columns.keys())[0] || '';
        const tFirst = Array.from(tgt.columns.keys())[0] || '';
        const ek = `${pid}.${sFirst}->${uid}.${tFirst}`;
        if (!edgeSet.has(ek)) {
          edgeSet.add(ek);
          edges.push({
            from: sFirst ? `${pid}.${sFirst}` : pid,
            to: tFirst ? `${uid}.${tFirst}` : uid,
            dotted: true,
            note: 'Model-level dbt dependency'
          });
        }
      }
    });
  });

  if (!tableMap.size) {
    throw new Error('No models, sources, or exposures found in manifest.');
  }

  const outTables: RawTableInput[] = Array.from(tableMap.values()).map(t => ({
    id: t.id,
    name: t.name,
    schema: t.schema,
    layer: t.layer,
    platform: 'dbt',
    ...(t.tags.length ? { tags: t.tags } : {}),
    ...(t.owner ? { owner: t.owner } : {}),
    ...(t.materialization ? { materialization: t.materialization } : {}),
    meaning: t.meaning,
    columns: Array.from(t.columns.values()).map(c =>
      c.note || c.dataType ? c : c.name
    )
  }));

  return {
    title: manifest.metadata?.project_name ? `dbt: ${manifest.metadata.project_name}` : 'dbt Manifest Lineage',
    description: `Imported ${tableMap.size} dbt node(s) and ${edges.length} edge(s)`,
    layers: pickLayersForTables(outTables),
    tables: outTables,
    edges
  };
}
