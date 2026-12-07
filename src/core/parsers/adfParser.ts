import { pickLayersForTables } from '../layers';
import { buildExistingTableLookup } from './helpers';
import type {
  ColumnInput,
  RawEdgeInput,
  RawLineageData,
  RawTableInput,
  TableNode
} from '../types';

interface AdfResource {
  name?: string;
  type?: string;
  properties?: Record<string, unknown>;
}

export function isAdfObj(obj: unknown): obj is Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const o = obj as Record<string, unknown>;
  if (Array.isArray(o.tables)) return false;

  // ARM template export
  if (Array.isArray(o.resources)) {
    return o.resources.some(
      r =>
        r &&
        typeof r === 'object' &&
        String((r as AdfResource).type || '').includes('Microsoft.DataFactory')
    );
  }
  // Bundle format { pipelines, datasets }
  if (Array.isArray(o.pipelines) || Array.isArray(o.datasets)) return true;

  // Single pipeline JSON { name, properties: { activities: [...] } }
  const props = o.properties as Record<string, unknown> | undefined;
  return Boolean(o.name && props && Array.isArray(props.activities));
}

function inferDatasetPlatform(dsType: string): string {
  const t = dsType.toLowerCase();
  if (t.includes('snowflake')) return 'snowflake';
  if (t.includes('sqlserver') || t.includes('azuresql') || t.includes('mssql')) return 'ssms';
  if (t.includes('databricks') || t.includes('delta') || t.includes('spark')) return 'databricks';
  if (t.includes('postgres')) return 'postgres';
  return 'adf';
}

function extractDatasetColumns(props: Record<string, unknown>): ColumnInput[] {
  const rawCols = Array.isArray(props.schema)
    ? props.schema
    : Array.isArray(props.structure)
      ? props.structure
      : [];
  const cols: ColumnInput[] = [];
  rawCols.forEach(item => {
    if (!item || typeof item !== 'object') return;
    const c = item as Record<string, unknown>;
    const name = String(c.name || '').trim();
    if (!name) return;
    const dt = String(c.type || c.dataType || '').trim();
    cols.push(dt ? { name, dataType: dt } : name);
  });
  return cols;
}

export function parseAdfJson(
  obj: Record<string, unknown>,
  existingTables: Array<TableNode | RawTableInput> | null = null
): RawLineageData {
  const existingByKey = buildExistingTableLookup(existingTables);
  const datasets = new Map<string, AdfResource>();
  const pipelines: AdfResource[] = [];

  if (Array.isArray(obj.resources)) {
    (obj.resources as AdfResource[]).forEach(res => {
      const rtype = String(res?.type || '');
      const rawName = String(res?.name || '').split('/').pop()?.replace(/^'|'$/g, '') || '';
      const cleanName = rawName.replace(/^\[concat\(parameters\('factoryName'\),\s*'\/'|'\)\]$/g, '');
      const normalized = { ...res, name: cleanName || rawName };
      if (rtype.endsWith('/datasets')) datasets.set(normalized.name!, normalized);
      else if (rtype.endsWith('/pipelines')) pipelines.push(normalized);
    });
  } else if (Array.isArray(obj.pipelines) || Array.isArray(obj.datasets)) {
    ((obj.datasets as AdfResource[]) || []).forEach(d => {
      if (d?.name) datasets.set(String(d.name), d);
    });
    ((obj.pipelines as AdfResource[]) || []).forEach(p => {
      if (p) pipelines.push(p);
    });
  } else if (obj.name && obj.properties) {
    pipelines.push(obj as AdfResource);
  }

  if (!pipelines.length && !datasets.size) {
    throw new Error('No Azure Data Factory pipelines or datasets found in JSON.');
  }

  const tableMap = new Map<string, RawTableInput>();
  const edges: RawEdgeInput[] = [];
  const edgeSet = new Set<string>();

  const ensureDataset = (dsName: string, defaultLayer: string): string => {
    const ds = datasets.get(dsName);
    const props = (ds?.properties || {}) as Record<string, unknown>;
    const dsType = String(props.type || '');
    const tp = (props.typeProperties || {}) as Record<string, unknown>;
    const rawTable = String(tp.tableName || tp.table || dsName);
    const shortName = rawTable.split('.').pop() || rawTable;
    const existing =
      existingByKey.get(rawTable.toLowerCase()) || existingByKey.get(shortName.toLowerCase());
    if (existing) {
      if (!tableMap.has(existing.id)) {
        tableMap.set(existing.id, {
          id: existing.id,
          name: existing.name,
          schema: existing.schema,
          layer: existing.layer,
          platform: existing.platform || inferDatasetPlatform(dsType),
          meaning: existing.meaning,
          columns: existing.columns
        });
      }
      return existing.id;
    }

    const linkedRef = (props.linkedServiceName as Record<string, unknown> | undefined)?.referenceName;
    const explicitSchema = String(tp.schema || '').trim();
    const tid = rawTable.includes('.')
      ? rawTable
      : explicitSchema
        ? `${explicitSchema}.${rawTable}`
        : `adf_ds.${dsName}`;
    if (!tableMap.has(tid)) {
      const schema = explicitSchema || (rawTable.includes('.') ? rawTable.split('.').slice(0, -1).join('.') : String(linkedRef || 'adf'));
      const displayName = rawTable.includes('.') ? rawTable.split('.').pop() || rawTable : rawTable;
      const cols = extractDatasetColumns(props);
      tableMap.set(tid, {
        id: tid,
        name: displayName,
        schema,
        layer: defaultLayer,
        platform: inferDatasetPlatform(dsType),
        materialization: dsType || 'DATASET',
        tags: ['adf-dataset'],
        meaning: `ADF Dataset: ${dsName}${dsType ? ` (${dsType})` : ''}`,
        columns: cols.length ? cols : ['payload']
      });
    }
    return tid;
  };

  pipelines.forEach((pl, idx) => {
    const pname = String(pl.name || `pipeline_${idx}`);
    const pid = `adf_pl.${pname}`;
    const props = (pl.properties || {}) as Record<string, unknown>;
    const acts = Array.isArray(props.activities) ? props.activities : [];

    tableMap.set(pid, {
      id: pid,
      name: pname,
      schema: 'adf.pipelines',
      layer: 'staging',
      platform: 'adf',
      materialization: 'PIPELINE',
      tags: ['adf-pipeline'],
      meaning: String(props.description || `Azure Data Factory pipeline (${acts.length} activities)`),
      columns: [{ name: 'execution_flow', dataType: 'PIPELINE' }]
    });

    acts.forEach(actRaw => {
      if (!actRaw || typeof actRaw !== 'object') return;
      const act = actRaw as Record<string, unknown>;
      const actName = String(act.name || act.type || 'Activity');
      const actType = String(act.type || '');
      const tp = (act.typeProperties || {}) as Record<string, unknown>;

      const inputs = Array.isArray(act.inputs) ? act.inputs : [];
      const outputs = Array.isArray(act.outputs) ? act.outputs : [];

      inputs.forEach(inp => {
        const refName = String((inp as Record<string, unknown>)?.referenceName || '').trim();
        if (!refName) return;
        const sid = ensureDataset(refName, 'source');
        const k = `${sid}->${pid}`;
        if (!edgeSet.has(k)) {
          edgeSet.add(k);
          edges.push({ from: sid, to: pid, note: `ADF ${actType || 'Activity'} input (${actName})` });
        }
      });

      outputs.forEach(outp => {
        const refName = String((outp as Record<string, unknown>)?.referenceName || '').trim();
        if (!refName) return;
        const did = ensureDataset(refName, 'core');
        const k = `${pid}->${did}`;
        if (!edgeSet.has(k)) {
          edgeSet.add(k);
          edges.push({ from: pid, to: did, note: `ADF ${actType || 'Activity'} sink (${actName})` });
        }
      });

      // Handle ExecutePipeline calls
      const childPl = String(
        (tp.pipeline as Record<string, unknown> | undefined)?.referenceName || ''
      ).trim();
      if (childPl) {
        const childId = `adf_pl.${childPl}`;
        const k = `${pid}->${childId}`;
        if (!edgeSet.has(k)) {
          edgeSet.add(k);
          edges.push({ from: pid, to: childId, dotted: true, note: `ExecutePipeline (${actName})` });
        }
      }
    });
  });

  const validIds = new Set(tableMap.keys());
  const cleanEdges = edges.filter(e => validIds.has(String(e.from)) && validIds.has(String(e.to)));
  const outTables = Array.from(tableMap.values());

  return {
    title: pipelines.length === 1 ? `ADF: ${pipelines[0].name}` : `ADF (${pipelines.length} pipelines)`,
    description: `Parsed ${outTables.length} ADF objects & ${cleanEdges.length} flows`,
    layers: pickLayersForTables(outTables),
    tables: outTables,
    edges: cleanEdges
  };
}
