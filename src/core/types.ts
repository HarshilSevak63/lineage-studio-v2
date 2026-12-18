export type ThemeMode = 'dark' | 'light';
export type ColumnViewMode = 'collapsed' | 'keys' | 'all';

export type PlatformId =
  | 'ssms'
  | 'snowflake'
  | 'databricks'
  | 'adf'
  | 'dbt'
  | 'postgres'
  | 'custom'
  | string;

export interface LayerSpec {
  label: string;
  color: string;
}

export interface RawColumnInput {
  name?: string;
  note?: string;
  dataType?: string;
  data_type?: string;
  type?: string;
  nullable?: boolean;
  isPk?: boolean;
  isFk?: boolean;
  tags?: string[];
}

export type ColumnInput = string | RawColumnInput;

export interface ColumnDef {
  name: string;
  note: string;
  dataType?: string;
  nullable?: boolean;
  isPk?: boolean;
  isFk?: boolean;
  tags?: string[];
}

export interface RawTableInput {
  id?: string | number;
  name?: string;
  schema?: string;
  layer?: string;
  platform?: PlatformId;
  tags?: string[];
  owner?: string;
  materialization?: string;
  meta?: Record<string, string>;
  meaning?: string;
  notes?: string;
  note?: string;
  usage?: string;
  rank?: number;
  tier?: number;
  x?: number;
  y?: number;
  columns?: ColumnInput[];
  cols?: ColumnInput[];
}

export interface RawEdgeInput {
  from?: string;
  to?: string;
  fromNode?: string;
  fromCol?: string;
  toNode?: string;
  toCol?: string;
  dotted?: boolean;
  note?: string;
}

export interface RawLineageData {
  title?: string;
  description?: string;
  layers?: Record<string, Partial<LayerSpec> & { badge?: string }>;
  tables?: RawTableInput[];
  nodes?: RawTableInput[] | Record<string, unknown>;
  sources?: Record<string, unknown> | unknown[];
  models?: unknown[];
  seeds?: unknown[];
  snapshots?: unknown[];
  exposures?: unknown[];
  edges?: RawEdgeInput[];
  tableInfo?: Record<string, { meaning?: string; usage?: string }>;
}

export interface TableNode {
  id: string;
  name: string;
  schema: string;
  layer: string;
  platform?: PlatformId;
  tags: string[];
  owner?: string;
  materialization?: string;
  meta?: Record<string, string>;
  meaning: string;
  notes: string;
  cols: ColumnDef[];
  rank: number | null;
  x: number | null;
  y: number | null;
  _manual: boolean;
  _rank?: number;
}

export interface LineageEdge {
  idx: number;
  fromNode: string;
  fromCol: string;
  toNode: string;
  toCol: string;
  dotted: boolean;
  note: string;
}

export interface LineageModel {
  title: string;
  description: string;
  layers: Record<string, LayerSpec>;
  tables: TableNode[];
  edges: LineageEdge[];
  byId: Map<string, TableNode>;
  skippedEdges: number;
  _format?: 'JSON' | 'YAML';
  _autoUpgradedDbt?: boolean;
}

export interface HighlightState {
  mode: 'all' | 'node' | 'col' | 'search' | 'filter';
  nodes: Set<string>;
  upNodes: Set<string>;
  downNodes: Set<string>;
  upEdges: Set<number>;
  downEdges: Set<number>;
  upKeys: Set<string>;
  downKeys: Set<string>;
  activeCols: Set<string>;
  focusNode: string | null;
}

export interface ImpactTerminal {
  nodeId: string;
  table: string;
  col: string;
  depth: number;
}

export interface ImpactSummary {
  tableCount: number;
  colCount: number;
  maxDepth?: number;
  terminals: ImpactTerminal[] | string[];
}

export interface LineageChange {
  details?: { field: string; before: string; after: string }[];
  kind: 'Table' | 'Column' | 'Connection';
  status: 'Added' | 'Removed' | 'Modified';
  node: string;
  column?: string;
  label: string;
}

export interface DiffState {
  baseline: LineageModel;
  changes: LineageChange[];
  baselineTitle: string;
  addedNodes: Set<string>;
  removedNodes: Set<string>;
  changedNodes: Set<string>;
  addedCols: Set<string>;
  removedCols: Set<string>;
  addedEdges: Set<string>;
  removedEdges: Set<string>;
  mergedModel: LineageModel;
}

export interface MergeSummary {
  addedTables: number;
  updatedTables: number;
  addedEdges: number;
  totalTables: number;
  totalEdges: number;
  mergedRaw: RawLineageData;
}
