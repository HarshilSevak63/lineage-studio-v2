import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Copy, Download, FilePlus2, FileUp, GitCompare, Plus, Replace, X } from 'lucide-react';
import {
  getEcommerceDataset,
  LAYER_META_CATALOG,
  parseImportTextToRaw,
  slugifyFilename
} from '../../core';
import {
  copyTextSafe,
  generateMermaidAction,
  triggerDownload
} from '../../core/export/browserExport';
import { useLineageStore } from '../../store/useLineageStore';

const SAMPLE_SQL = `CREATE TABLE raw.orders (order_id INT, customer_id INT, subtotal DECIMAL, tax DECIMAL);
CREATE TABLE raw.customers (customer_id INT, region VARCHAR);

CREATE VIEW analytics.fct_orders AS
SELECT
  o.order_id AS order_id,
  c.region AS customer_region,
  o.subtotal + o.tax AS total_amount
FROM raw.orders o
JOIN raw.customers c ON o.customer_id = c.customer_id;

CREATE VIEW bi.regional_sales AS
SELECT
  f.customer_region AS region,
  SUM(f.total_amount) AS revenue
FROM analytics.fct_orders f;`;

const SAMPLE_DBT_MANIFEST = JSON.stringify(
  {
    metadata: {
      project_name: 'analytics_dbt',
      dbt_schema_version: 'https://schemas.getdbt.com/dbt/manifest/v11.json'
    },
    sources: {
      'source.analytics.raw_users': {
        resource_type: 'source',
        name: 'raw_users',
        schema: 'raw',
        columns: { id: { name: 'id' }, email: { name: 'email' }, created_at: { name: 'created_at' } }
      }
    },
    nodes: {
      'model.analytics.stg_users': {
        resource_type: 'model',
        name: 'stg_users',
        schema: 'staging',
        depends_on: { nodes: ['source.analytics.raw_users'] },
        columns: { id: { name: 'id' }, email: { name: 'email' } }
      },
      'model.analytics.mart_growth': {
        resource_type: 'model',
        name: 'mart_growth',
        schema: 'marts',
        depends_on: { nodes: ['model.analytics.stg_users'] },
        columns: {
          id: { name: 'id' },
          signup_count: { name: 'signup_count', description: 'Daily new users' }
        }
      }
    },
    exposures: {
      'exposure.analytics.exec_growth': {
        resource_type: 'exposure',
        name: 'exec_growth_board',
        schema: 'bi',
        depends_on: { nodes: ['model.analytics.mart_growth'] },
        columns: { signup_count: { name: 'signup_count' } }
      }
    }
  },
  null,
  2
);

interface ImportModalProps {
  open: boolean;
  initialText?: string;
  initialStatus?: string;
  initialFileName?: string | null;
  onClose: () => void;
}

const LARGE_IMPORT_PREVIEW_THRESHOLD = 100_000;

function formatLargePreview(txt: string, label?: string | null): string {
  const kb = Math.max(1, Math.round(txt.length / 1024));
  const head = txt.slice(0, 1600);
  const namePart = label ? `"${label}" ` : '';
  return `${head}\n\n... [Full ${namePart}payload (${kb} KB) loaded in memory — click "Replace Current" or "+ Add to Existing" below]`;
}

export function ImportModal({
  open,
  initialText = '',
  initialStatus = '',
  initialFileName = null,
  onClose
}: ImportModalProps) {
  const [text, setText] = useState(initialText);
  const [status, setStatus] = useState(initialStatus);
  const [fileName, setFileName] = useState<string | null>(initialFileName);
  const [largePayloadMeta, setLargePayloadMeta] = useState<{ kb: number; name: string | null } | null>(
    null
  );
  const fullTextRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const importReplace = useLineageStore(s => s.importReplace);
  const importMerge = useLineageStore(s => s.importMerge);
  const existingTables = useLineageStore(s => s.model.tables);

  const applyLoadedPayload = (rawTxt: string, nextFileName: string | null, nextStatus: string) => {
    if (rawTxt.length > LARGE_IMPORT_PREVIEW_THRESHOLD) {
      fullTextRef.current = rawTxt;
      setLargePayloadMeta({
        kb: Math.max(1, Math.round(rawTxt.length / 1024)),
        name: nextFileName
      });
      setText(formatLargePreview(rawTxt, nextFileName));
    } else {
      fullTextRef.current = null;
      setLargePayloadMeta(null);
      setText(rawTxt);
    }
    setFileName(nextFileName);
    setStatus(nextStatus);
  };

  useEffect(() => {
    if (open) {
      applyLoadedPayload(initialText, initialFileName, initialStatus);
    }
  }, [open, initialText, initialStatus, initialFileName]);

  if (!open) return null;

  const targetModelHint =
    fileName && fileName.toLowerCase().endsWith('.sql') ? fileName.replace(/\.[^.]+$/, '') : null;

  const handleLoadFiles = async (ev: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(ev.target.files || []);
    ev.target.value = '';
    if (!files.length) return;
    if (files.length === 1) {
      const f = files[0];
      const txt = await f.text();
      applyLoadedPayload(
        txt,
        f.name,
        `Loaded "${f.name}" (${Math.max(1, Math.round(txt.length / 1024))} KB) — choose "+ Add to Existing" or "Replace Current"`
      );
      return;
    }
    try {
      let addTbl = 0;
      let addEdg = 0;
      for (const f of files) {
        const txt = await f.text();
        const hint = f.name.toLowerCase().endsWith('.sql') ? f.name.replace(/\.[^.]+$/, '') : null;
        const parsed = parseImportTextToRaw(txt, useLineageStore.getState().model.tables, hint);
        const res = importMerge(parsed);
        addTbl += res.addedTables;
        addEdg += res.addedEdges;
      }
      setStatus(`Merged ${files.length} files (+${addTbl} tables · +${addEdg} edges)`);
      onClose();
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`);
    }
  };

  const runReplace = () => {
    try {
      const payload = fullTextRef.current ?? text;
      const parsed = parseImportTextToRaw(payload, null, targetModelHint);
      importReplace(parsed);
      onClose();
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`);
    }
  };

  const runMerge = () => {
    try {
      const payload = fullTextRef.current ?? text;
      const parsed = parseImportTextToRaw(payload, existingTables, targetModelHint);
      importMerge(parsed);
      onClose();
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">Import SQL, dbt manifest.json, or dbt schema.yml</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Paste SQL (incl. dbt {'{{ ref() }}'} / {'{{ source() }}'}), dbt manifest.json, or dbt schema YAML
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".sql,.json,.yaml,.yml,.csv,.tsv,.txt"
              className="hidden"
              onChange={ev => void handleLoadFiles(ev)}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium hover:border-[var(--border-strong)]"
            >
              <FileUp className="h-3.5 w-3.5" /> Load File(s) (.sql / .json / .yml / .csv)
            </button>
            <button
              type="button"
              id="btn-import-sample-sql"
              onClick={() => {
                applyLoadedPayload(
                  SAMPLE_SQL,
                  null,
                  'Sample SQL loaded — choose Replace Current or + Add to Existing'
                );
              }}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium hover:border-[var(--border-strong)]"
            >
              Sample SQL
            </button>
            <button
              type="button"
              id="btn-import-sample-dbt"
              onClick={() => {
                applyLoadedPayload(SAMPLE_DBT_MANIFEST, null, 'Sample dbt manifest loaded');
              }}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium hover:border-[var(--border-strong)]"
            >
              Sample dbt Manifest
            </button>
            {(text || largePayloadMeta) && (
              <button
                type="button"
                onClick={() => applyLoadedPayload('', null, '')}
                className="ml-auto inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                Clear
              </button>
            )}
          </div>

          {largePayloadMeta && (
            <div className="flex items-center justify-between rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] text-[var(--accent-text)]">
              <span>
                Full {largePayloadMeta.name ? `"${largePayloadMeta.name}" ` : ''}payload (
                {largePayloadMeta.kb} KB) ready in memory — preview shown below
              </span>
            </div>
          )}

          <textarea
            id="import-textarea"
            value={text}
            onPaste={e => {
              const pasted =
                e.clipboardData?.getData('text/plain') ||
                e.clipboardData?.getData('text') ||
                '';
              if (pasted.length > LARGE_IMPORT_PREVIEW_THRESHOLD) {
                e.preventDefault();
                applyLoadedPayload(
                  pasted,
                  null,
                  `Pasted ${Math.max(1, Math.round(pasted.length / 1024))} KB — choose "+ Add to Existing" or "Replace Current"`
                );
              }
            }}
            onChange={e => {
              fullTextRef.current = null;
              setLargePayloadMeta(null);
              setText(e.target.value);
              if (fileName) setFileName(null);
            }}
            spellCheck={false}
            placeholder="Paste SQL, dbt manifest.json, or dbt schema.yml here — or use Load File(s) for large manifest.json files..."
            className="h-72 w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-[var(--font-mono)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <span
            title={status}
            className={`min-w-0 flex-1 break-words text-xs ${
              status.startsWith('Error:') ? 'text-rose-400' : 'text-[var(--text-secondary)]'
            }`}
          >
            {status}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              id="btn-import-replace"
              onClick={runReplace}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <Replace className="h-3.5 w-3.5" /> Replace Current
            </button>
            <button
              type="button"
              id="btn-import-merge"
              onClick={runMerge}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)] hover:brightness-110"
            >
              <FilePlus2 className="h-3.5 w-3.5" /> + Add to Existing
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface DiffModalProps {
  open: boolean;
  onClose: () => void;
}

export function DiffModal({ open, onClose }: DiffModalProps) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const enterDiffMode = useLineageStore(s => s.enterDiffMode);

  if (!open) return null;

  const loadSampleBaseline = () => {
    const base = getEcommerceDataset();
    base.title = 'Baseline E-Commerce v1';
    base.tables = base.tables!.map(t =>
      t.id === 'mart_rev' ? { ...t, columns: t.columns!.filter(c => (typeof c === 'string' ? c : c.name) !== 'units_sold') } : t
    );
    base.tables.push({
      id: 'legacy_csv',
      name: 'legacy_csv_feed',
      schema: 'legacy',
      layer: 'source',
      columns: ['legacy_id']
    });
    base.edges = base.edges!.filter(e => e.to !== 'mart_rev.units_sold');
    setText(JSON.stringify(base, null, 2));
    setStatus('Sample baseline loaded (missing units_sold, extra legacy_csv_feed)');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">Compare Diagram (Diff Mode)</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Load a baseline JSON/YAML to highlight added (+), removed (-), and modified (~) lineage
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".json,.yaml,.yml"
              className="hidden"
              onChange={ev => {
                const f = ev.target.files?.[0];
                ev.target.value = '';
                if (!f) return;
                void f.text().then(t => {
                  setText(t);
                  setStatus(`Loaded ${f.name}`);
                });
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium"
            >
              <FileUp className="h-3.5 w-3.5" /> Load Baseline File
            </button>
            <button
              type="button"
              onClick={loadSampleBaseline}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium"
            >
              Sample Diff Baseline
            </button>
          </div>
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            spellCheck={false}
            placeholder="Paste baseline JSON or YAML here..."
            className="h-64 w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-[var(--font-mono)] text-xs outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <span className="text-xs text-[var(--text-secondary)]">{status}</span>
          <button
            type="button"
            onClick={() => {
              try {
                enterDiffMode(text);
                onClose();
              } catch (err) {
                setStatus(`Error: ${(err as Error).message}`);
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
          >
            <GitCompare className="h-3.5 w-3.5" /> Run Diff
          </button>
        </div>
      </div>
    </div>
  );
}

interface AddTableModalProps {
  open: boolean;
  onClose: () => void;
}

export function AddTableModal({ open, onClose }: AddTableModalProps) {
  const [name, setName] = useState('');
  const [schema, setSchema] = useState('analytics.marts');
  const [layer, setLayer] = useState('core');
  const [meaning, setMeaning] = useState('');
  const [cols, setCols] = useState('id, updated_at');
  const addTable = useLineageStore(s => s.addTable);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault();
          const res = addTable({
            name,
            schema,
            layer,
            meaning,
            columns: cols.split(',')
          });
          if (res) {
            setName('');
            setMeaning('');
            onClose();
          }
        }}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <h2 className="text-sm font-semibold">Add New Table Node</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-[var(--text-muted)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 p-5 text-xs">
          <div>
            <label className="mb-1 block font-medium text-[var(--text-secondary)]">Table Name *</label>
            <input
              autoFocus
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. fin_revenue_daily"
              className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-[var(--text-secondary)]">Schema</label>
              <input
                value={schema}
                onChange={e => setSchema(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[var(--text-secondary)]">Layer</label>
              <select
                value={layer}
                onChange={e => setLayer(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 outline-none focus:border-[var(--accent)]"
              >
                {Object.entries(LAYER_META_CATALOG).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-[var(--text-secondary)]">Description</label>
            <input
              value={meaning}
              onChange={e => setMeaning(e.target.value)}
              placeholder="Business meaning..."
              className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-[var(--text-secondary)]">
              Initial Columns (comma separated)
            </label>
            <input
              value={cols}
              onChange={e => setCols(e.target.value)}
              className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-[var(--font-mono)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
          >
            <Plus className="h-3.5 w-3.5" /> Create Table
          </button>
        </div>
      </form>
    </div>
  );
}

interface MermaidModalProps {
  open: boolean;
  onClose: () => void;
}

export function MermaidModal({ open, onClose }: MermaidModalProps) {
  const title = useLineageStore(s => s.model.title);
  const [status, setStatus] = useState('');

  if (!open) return null;

  const { code, tableCount, edgeCount } = generateMermaidAction();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">Mermaid Flowchart (.mmd)</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {tableCount} tables · {edgeCount} edges — paste into GitHub Markdown or Notion
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-[var(--text-muted)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">
          <textarea
            readOnly
            value={code}
            className="h-72 w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-[var(--font-mono)] text-xs outline-none"
          />
        </div>
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <span className="text-xs text-[var(--accent-text)]">{status}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void copyTextSafe(code).then(ok =>
                  setStatus(ok ? 'Copied to clipboard' : 'Press Ctrl+C to copy')
                )
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium"
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
            <button
              type="button"
              onClick={() => {
                triggerDownload(
                  new Blob([code], { type: 'text/plain;charset=utf-8' }),
                  `${slugifyFilename(title)}.mmd`
                );
                setStatus('Downloaded .mmd file');
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
            >
              <Download className="h-3.5 w-3.5" /> Download .mmd
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ShareModal() {
  const shareModalUrl = useLineageStore(s => s.shareModalUrl);
  const setShareModalUrl = useLineageStore(s => s.setShareModalUrl);
  const [status, setStatus] = useState('');

  if (!shareModalUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={() => {
        setStatus('');
        setShareModalUrl(null);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">Share Diagram Link</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Copy this compressed URL ({shareModalUrl.length} chars) to share your diagram
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStatus('');
              setShareModalUrl(null);
            }}
            className="rounded p-1 text-[var(--text-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">
          <textarea
            readOnly
            value={shareModalUrl}
            onFocus={e => e.currentTarget.select()}
            className="h-28 w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-[var(--font-mono)] text-xs outline-none"
          />
        </div>
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <span className="text-xs text-[var(--accent-text)]">{status}</span>
          <button
            type="button"
            onClick={() =>
              void copyTextSafe(shareModalUrl).then(ok =>
                setStatus(ok ? 'Copied to clipboard' : 'Press Ctrl+C to copy')
              )
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
          >
            <Copy className="h-3.5 w-3.5" /> Copy Link
          </button>
        </div>
      </div>
    </div>
  );
}
