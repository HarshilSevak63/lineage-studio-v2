import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Database,
  FilePlus2,
  FileUp,
  PlugZap,
  RefreshCw,
  Replace,
  ServerCrash,
  Terminal,
  X
} from 'lucide-react';
import {
  STATIC_EXTRACTOR_QUERIES,
  isCatalogRowArray,
  looksLikeCatalogCsv,
  parseCatalogRowsToLineage,
  parseCsvToCatalogRows,
  parseImportTextToRaw,
  type RawLineageData
} from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

type ConnectorPlatform = 'ssms' | 'snowflake' | 'databricks' | 'adf';
type ConnectMode = 'static' | 'bridge';

interface ConnectModalProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:8787';

export function ConnectModal({ open, onClose }: ConnectModalProps) {
  const [connectMode, setConnectMode] = useState<ConnectMode>('static');
  const [platform, setPlatform] = useState<ConnectorPlatform>('ssms');
  const [bridgeUrl, setBridgeUrl] = useState(DEFAULT_BRIDGE_URL);
  const [bridgeStatus, setBridgeStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Zero-backend static extractor state
  const [staticInput, setStaticInput] = useState('');
  const [copiedSql, setCopiedSql] = useState(false);
  const staticFileRef = useRef<HTMLInputElement | null>(null);

  // SQL Server (SSMS) fields
  const [ssmsServer, setSsmsServer] = useState('localhost');
  const [ssmsDatabase, setSsmsDatabase] = useState('');
  const [ssmsSchema, setSsmsSchema] = useState('');
  const [ssmsAuth, setSsmsAuth] = useState<'trusted' | 'sql'>('trusted');
  const [ssmsUser, setSsmsUser] = useState('');
  const [ssmsPassword, setSsmsPassword] = useState('');
  const [ssmsDriver, setSsmsDriver] = useState('ODBC Driver 17 for SQL Server');

  // Snowflake fields
  const [sfAccount, setSfAccount] = useState('');
  const [sfUser, setSfUser] = useState('');
  const [sfPassword, setSfPassword] = useState('');
  const [sfAuth, setSfAuth] = useState<'password' | 'externalbrowser'>('password');
  const [sfRole, setSfRole] = useState('');
  const [sfWarehouse, setSfWarehouse] = useState('');
  const [sfDatabase, setSfDatabase] = useState('');
  const [sfSchema, setSfSchema] = useState('');

  // Databricks fields
  const [dbxHost, setDbxHost] = useState('');
  const [dbxHttpPath, setDbxHttpPath] = useState('');
  const [dbxToken, setDbxToken] = useState('');
  const [dbxCatalog, setDbxCatalog] = useState('main');
  const [dbxSchema, setDbxSchema] = useState('');

  // Azure Data Factory fields
  const [adfSubId, setAdfSubId] = useState('');
  const [adfResourceGroup, setAdfResourceGroup] = useState('');
  const [adfFactory, setAdfFactory] = useState('');
  const [adfToken, setAdfToken] = useState('');
  const [adfTenantId, setAdfTenantId] = useState('');
  const [adfClientId, setAdfClientId] = useState('');
  const [adfClientSecret, setAdfClientSecret] = useState('');

  const existingTables = useLineageStore(s => s.model.tables);
  const importReplace = useLineageStore(s => s.importReplace);
  const importMerge = useLineageStore(s => s.importMerge);
  const showToast = useLineageStore(s => s.showToast);

  const checkBridgeHealth = async () => {
    setBridgeStatus('checking');
    try {
      const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/api/health`, {
        signal: AbortSignal.timeout(2500)
      });
      if (!resp.ok) throw new Error('Health check failed');
      const data = (await resp.json()) as { drivers?: Record<string, boolean> };
      setCapabilities(data.drivers || {});
      setBridgeStatus('online');
    } catch {
      setBridgeStatus('offline');
    }
  };

  useEffect(() => {
    if (open) {
      setStatusMsg('');
      void checkBridgeHealth();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const buildPayload = () => {
    if (platform === 'ssms') {
      return {
        platform: 'ssms',
        server: ssmsServer,
        database: ssmsDatabase,
        schema: ssmsSchema,
        auth: ssmsAuth,
        username: ssmsUser,
        password: ssmsPassword,
        driver: ssmsDriver
      };
    }
    if (platform === 'snowflake') {
      return {
        platform: 'snowflake',
        account: sfAccount,
        user: sfUser,
        password: sfPassword,
        authenticator: sfAuth,
        role: sfRole,
        warehouse: sfWarehouse,
        database: sfDatabase,
        schema: sfSchema
      };
    }
    if (platform === 'databricks') {
      return {
        platform: 'databricks',
        host: dbxHost,
        http_path: dbxHttpPath,
        token: dbxToken,
        catalog: dbxCatalog,
        schema: dbxSchema
      };
    }
    return {
      platform: 'adf',
      subscription_id: adfSubId,
      resource_group: adfResourceGroup,
      factory_name: adfFactory,
      bearer_token: adfToken,
      tenant_id: adfTenantId,
      client_id: adfClientId,
      client_secret: adfClientSecret
    };
  };

  const handleCopySql = async () => {
    if (platform === 'adf') return;
    const sqlText = STATIC_EXTRACTOR_QUERIES[platform].sql;
    try {
      await navigator.clipboard.writeText(sqlText);
      setCopiedSql(true);
      showToast(`Copied ${platform.toUpperCase()} catalog query`, 'ok');
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      showToast('Copy failed — select query text manually', 'info');
    }
  };

  const handleStaticFileUpload = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const text = await file.text();
    setStaticInput(text);
    setStatusMsg(`Loaded ${file.name} (${text.length.toLocaleString()} chars)`);
  };

  const applyStaticExtract = (mode: 'replace' | 'merge') => {
    const trimmed = staticInput.trim();
    if (!trimmed) {
      setStatusMsg('Error: Paste query output CSV/JSON or ADF pipeline JSON first.');
      return;
    }
    setBusy(true);
    try {
      let raw: RawLineageData;
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        const obj = JSON.parse(trimmed) as unknown;
        if (isCatalogRowArray(obj)) {
          raw = parseCatalogRowsToLineage(
            obj,
            mode === 'merge' ? existingTables : null,
            platform === 'adf' ? undefined : platform
          );
        } else {
          raw = parseImportTextToRaw(trimmed, mode === 'merge' ? existingTables : null);
        }
      } else if (looksLikeCatalogCsv(trimmed)) {
        raw = parseCatalogRowsToLineage(
          parseCsvToCatalogRows(trimmed),
          mode === 'merge' ? existingTables : null,
          platform === 'adf' ? undefined : platform
        );
      } else {
        raw = parseImportTextToRaw(trimmed, mode === 'merge' ? existingTables : null);
      }

      if (mode === 'replace') importReplace(raw);
      else importMerge(raw);

      showToast(
        `${mode === 'merge' ? 'Merged' : 'Imported'} ${raw.tables?.length || 0} ${platform.toUpperCase()} objects`,
        'ok'
      );
      onClose();
    } catch (err) {
      setStatusMsg(`Error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const pullMetadata = async (mode: 'replace' | 'merge') => {
    if (connectMode === 'static') {
      applyStaticExtract(mode);
      return;
    }
    setBusy(true);
    setStatusMsg(`Connecting to ${platform.toUpperCase()} via local bridge...`);
    try {
      const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/api/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload())
      });
      const json = (await resp.json()) as { detail?: string; lineage?: RawLineageData };
      if (!resp.ok || !json.lineage) {
        throw new Error(json.detail || `Bridge HTTP ${resp.status}`);
      }
      if (mode === 'replace') importReplace(json.lineage);
      else importMerge(json.lineage);
      showToast(
        `${mode === 'merge' ? 'Merged' : 'Imported'} ${json.lineage.tables?.length || 0} ${platform.toUpperCase()} objects`,
        'ok'
      );
      onClose();
    } catch (err) {
      setStatusMsg(`Error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: ConnectorPlatform; label: string }> = [
    { id: 'ssms', label: 'SQL Server (SSMS)' },
    { id: 'snowflake', label: 'Snowflake' },
    { id: 'databricks', label: 'Databricks' },
    { id: 'adf', label: 'Azure Data Factory' }
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Database className="h-4 w-4 text-[var(--accent-text)]" />
              <span>Connect Data Platforms</span>
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Extract tables, views, column data types, tags & cross-platform lineage via zero-backend queries/JSON or the local Python bridge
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

        {/* Mode Switcher + Bridge Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2 text-xs">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              id="btn-connect-mode-static"
              onClick={() => {
                setConnectMode('static');
                setStatusMsg('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                connectMode === 'static'
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Terminal className="h-3 w-3" /> Static Extractors (No Backend)
            </button>
            <button
              type="button"
              id="btn-connect-mode-bridge"
              onClick={() => {
                setConnectMode('bridge');
                setStatusMsg('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                connectMode === 'bridge'
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <PlugZap className="h-3 w-3" /> Local Python Bridge
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  bridgeStatus === 'online'
                    ? 'bg-emerald-400'
                    : bridgeStatus === 'checking'
                      ? 'bg-amber-400'
                      : 'bg-zinc-400'
                }`}
              />
            </button>
          </div>

          {connectMode === 'bridge' ? (
            <div className="flex flex-wrap items-center gap-2">
              {bridgeStatus === 'online' ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                </span>
              ) : bridgeStatus === 'checking' ? (
                <span className="text-[var(--text-muted)]">Checking...</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-400" title="Run python bridge/server.py">
                  <ServerCrash className="h-3.5 w-3.5" />
                  Offline (<code className="font-[var(--font-mono)] text-[10px]">python bridge/server.py</code>)
                </span>
              )}
              <input
                value={bridgeUrl}
                onChange={e => setBridgeUrl(e.target.value)}
                className="h-6 w-40 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 font-[var(--font-mono)] text-[10.5px] outline-none"
              />
              <button
                type="button"
                onClick={() => void checkBridgeHealth()}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[10.5px] hover:border-[var(--border-strong)]"
              >
                <RefreshCw className="h-3 w-3" /> Check
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">
              Works on GitHub Pages · Runs 100% in your browser
            </span>
          )}
        </div>

        {/* Platform Tabs */}
        <div className="flex gap-1 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 pt-2">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setPlatform(t.id)}
              className={`rounded-t-lg border border-b-0 px-3 py-1.5 text-xs font-medium transition ${
                platform === t.id
                  ? 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--accent-text)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
              {capabilities[t.id] === false && bridgeStatus === 'online' ? ' (driver missing)' : ''}
            </button>
          ))}
        </div>

        {/* Form Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
          {connectMode === 'static' && (
            <div className="space-y-3">
              {platform !== 'adf' ? (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        1. {STATIC_EXTRACTOR_QUERIES[platform].title}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {STATIC_EXTRACTOR_QUERIES[platform].subtitle}
                      </div>
                    </div>
                    <button
                      type="button"
                      id="btn-copy-extractor-sql"
                      onClick={() => void handleCopySql()}
                      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
                    >
                      {copiedSql ? <Check className="h-3 w-3 text-emerald-400" /> : <ClipboardCopy className="h-3 w-3" />}
                      {copiedSql ? 'Copied' : 'Copy SQL Query'}
                    </button>
                  </div>
                  <pre className="max-h-36 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5 font-[var(--font-mono)] text-[10.5px] leading-relaxed text-[var(--text-secondary)] select-all">
                    {STATIC_EXTRACTOR_QUERIES[platform].sql}
                  </pre>
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div className="font-semibold text-[var(--text-primary)]">
                    1. Export Azure Data Factory Pipeline / ARM JSON
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    In Azure Data Factory Studio, export your ARM Template (<code className="font-[var(--font-mono)]">arm_template.json</code>),{' '}
                    <code className="font-[var(--font-mono)]">pipeline/*.json</code>, or a bundle <code className="font-[var(--font-mono)]">{'{ pipelines: [...], datasets: [...] }'}</code>. Copy Activities & Data Flows are parsed into source → ADF pipeline → sink lineage automatically.
                  </p>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="font-semibold text-[var(--text-primary)]">
                    2. {platform === 'adf' ? 'Paste or Upload ADF JSON' : 'Paste or Upload Query Result (CSV / TSV / JSON)'}
                  </label>
                  <div>
                    <input
                      ref={staticFileRef}
                      type="file"
                      accept=".csv,.tsv,.json,.txt"
                      className="hidden"
                      onChange={ev => void handleStaticFileUpload(ev)}
                    />
                    <button
                      type="button"
                      id="btn-upload-static-extract"
                      onClick={() => staticFileRef.current?.click()}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
                    >
                      <FileUp className="h-3 w-3" /> Upload .csv / .json
                    </button>
                  </div>
                </div>
                <textarea
                  id="static-extract-input"
                  value={staticInput}
                  onChange={e => setStaticInput(e.target.value)}
                  rows={6}
                  placeholder={
                    platform === 'adf'
                      ? '{"pipelines": [...], "datasets": [...]}  or ARM template resources[]...'
                      : 'platform,schema_name,table_name,table_type,column_name,data_type,is_nullable,key_type,tags,upstream_ref\n...'
                  }
                  className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 font-[var(--font-mono)] text-[11px] leading-relaxed outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {connectMode === 'bridge' && platform === 'ssms' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Server / Instance *</label>
                <input
                  value={ssmsServer}
                  onChange={e => setSsmsServer(e.target.value)}
                  placeholder="localhost or SERVER\SQLEXPRESS"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Database *</label>
                <input
                  value={ssmsDatabase}
                  onChange={e => setSsmsDatabase(e.target.value)}
                  placeholder="AdventureWorks2022"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Schema Filter (optional)</label>
                <input
                  value={ssmsSchema}
                  onChange={e => setSsmsSchema(e.target.value)}
                  placeholder="dbo (leave blank for all)"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Authentication</label>
                <select
                  value={ssmsAuth}
                  onChange={e => setSsmsAuth(e.target.value as 'trusted' | 'sql')}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 outline-none"
                >
                  <option value="trusted">Windows Authentication (Trusted)</option>
                  <option value="sql">SQL Server Authentication</option>
                </select>
              </div>
              {ssmsAuth === 'sql' && (
                <>
                  <div>
                    <label className="mb-1 block font-medium text-[var(--text-secondary)]">Username</label>
                    <input
                      value={ssmsUser}
                      onChange={e => setSsmsUser(e.target.value)}
                      className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[var(--text-secondary)]">Password</label>
                    <input
                      type="password"
                      value={ssmsPassword}
                      onChange={e => setSsmsPassword(e.target.value)}
                      className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                    />
                  </div>
                </>
              )}
              <div className="col-span-2">
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">ODBC Driver</label>
                <input
                  value={ssmsDriver}
                  onChange={e => setSsmsDriver(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-[var(--font-mono)] outline-none"
                />
              </div>
            </div>
          )}

          {connectMode === 'bridge' && platform === 'snowflake' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Account Identifier *</label>
                <input
                  value={sfAccount}
                  onChange={e => setSfAccount(e.target.value)}
                  placeholder="xy12345.us-east-1"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">User *</label>
                <input
                  value={sfUser}
                  onChange={e => setSfUser(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Auth Mode</label>
                <select
                  value={sfAuth}
                  onChange={e => setSfAuth(e.target.value as 'password' | 'externalbrowser')}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 outline-none"
                >
                  <option value="password">Password</option>
                  <option value="externalbrowser">SSO (externalbrowser)</option>
                </select>
              </div>
              {sfAuth === 'password' && (
                <div>
                  <label className="mb-1 block font-medium text-[var(--text-secondary)]">Password</label>
                  <input
                    type="password"
                    value={sfPassword}
                    onChange={e => setSfPassword(e.target.value)}
                    className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Database *</label>
                <input
                  value={sfDatabase}
                  onChange={e => setSfDatabase(e.target.value)}
                  placeholder="ANALYTICS"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Schema (optional)</label>
                <input
                  value={sfSchema}
                  onChange={e => setSfSchema(e.target.value)}
                  placeholder="PUBLIC"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Warehouse</label>
                <input
                  value={sfWarehouse}
                  onChange={e => setSfWarehouse(e.target.value)}
                  placeholder="COMPUTE_WH"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Role</label>
                <input
                  value={sfRole}
                  onChange={e => setSfRole(e.target.value)}
                  placeholder="SYSADMIN"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
            </div>
          )}

          {connectMode === 'bridge' && platform === 'databricks' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Workspace Host URL *</label>
                <input
                  value={dbxHost}
                  onChange={e => setDbxHost(e.target.value)}
                  placeholder="https://adb-1234567890.12.azuredatabricks.net"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">SQL Warehouse ID / HTTP Path *</label>
                <input
                  value={dbxHttpPath}
                  onChange={e => setDbxHttpPath(e.target.value)}
                  placeholder="/sql/1.0/warehouses/abc123def456"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-[var(--font-mono)] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Personal Access Token *</label>
                <input
                  type="password"
                  value={dbxToken}
                  onChange={e => setDbxToken(e.target.value)}
                  placeholder="dapi..."
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Unity Catalog</label>
                <input
                  value={dbxCatalog}
                  onChange={e => setDbxCatalog(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Schema (optional)</label>
                <input
                  value={dbxSchema}
                  onChange={e => setDbxSchema(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
            </div>
          )}

          {connectMode === 'bridge' && platform === 'adf' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Subscription ID *</label>
                <input
                  value={adfSubId}
                  onChange={e => setAdfSubId(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 font-[var(--font-mono)] outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Resource Group *</label>
                <input
                  value={adfResourceGroup}
                  onChange={e => setAdfResourceGroup(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Factory Name *</label>
                <input
                  value={adfFactory}
                  onChange={e => setAdfFactory(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Bearer Token (az account get-access-token)</label>
                <input
                  type="password"
                  value={adfToken}
                  onChange={e => setAdfToken(e.target.value)}
                  placeholder="Optional if using Service Principal"
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Tenant ID (optional SP)</label>
                <input
                  value={adfTenantId}
                  onChange={e => setAdfTenantId(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[var(--text-secondary)]">Client ID / Secret (optional)</label>
                <div className="flex gap-1.5">
                  <input
                    value={adfClientId}
                    onChange={e => setAdfClientId(e.target.value)}
                    placeholder="Client ID"
                    className="h-8 w-1/2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 outline-none"
                  />
                  <input
                    type="password"
                    value={adfClientSecret}
                    onChange={e => setAdfClientSecret(e.target.value)}
                    placeholder="Secret"
                    className="h-8 w-1/2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 outline-none"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
          <span className="flex max-w-xs items-center gap-1.5 truncate text-xs text-[var(--text-secondary)]">
            <PlugZap className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
            <span className="truncate">{statusMsg || `Ready to pull ${platform.toUpperCase()} metadata`}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void pullMetadata('replace')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-45"
            >
              <Replace className="h-3.5 w-3.5" /> Replace Current
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void pullMetadata('merge')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-45"
            >
              <FilePlus2 className="h-3.5 w-3.5" /> + Add to End-to-End
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
