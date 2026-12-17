import { useMemo, useRef, type ChangeEvent } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { json as cmJson } from '@codemirror/lang-json';
import { yaml as cmYaml } from '@codemirror/lang-yaml';
import { oneDark } from '@codemirror/theme-one-dark';
import yaml from 'js-yaml';
import {
  Braces,
  CheckCircle2,
  Copy,
  Download,
  FilePlus2,
  FileUp,
  FolderOpen,
  GitCompare,
  Layers,
  LayoutGrid,
  Play,
  X
} from 'lucide-react';
import {
  isDbtManifestObj,
  isDbtSchemaObj,
  parseDbtManifest,
  parseDbtSchemaYaml,
  parseImportTextToRaw,
  parseSqlToLineage
} from '../../core';
import { copyTextSafe, triggerDownload } from '../../core/export/browserExport';
import { useLineageStore } from '../../store/useLineageStore';

interface SourceWorkbenchProps {
  onOpenImport: () => void;
  onOpenDiff: () => void;
}

export function SourceWorkbench({ onOpenImport, onOpenDiff }: SourceWorkbenchProps) {
  const editorOpen = useLineageStore(s => s.editorOpen);
  const sourceText = useLineageStore(s => s.sourceText);
  const theme = useLineageStore(s => s.theme);
  const statusMessage = useLineageStore(s => s.statusMessage);
  const statusKind = useLineageStore(s => s.statusKind);
  const autosaveBadge = useLineageStore(s => s.autosaveBadge);
  const autosaveSaved = useLineageStore(s => s.autosaveSaved);

  const setEditorOpen = useLineageStore(s => s.setEditorOpen);
  const setSourceDraft = useLineageStore(s => s.setSourceDraft);
  const applySourceText = useLineageStore(s => s.applySourceText);
  const relayout = useLineageStore(s => s.relayout);
  const autoLinkDbt = useLineageStore(s => s.autoLinkDbt);
  const importReplace = useLineageStore(s => s.importReplace);
  const importMerge = useLineageStore(s => s.importMerge);
  const setStatus = useLineageStore(s => s.setStatus);
  const showToast = useLineageStore(s => s.showToast);

  const openFileRef = useRef<HTMLInputElement | null>(null);
  const addFileRef = useRef<HTMLInputElement | null>(null);

  const extensions = useMemo(() => {
    const t = sourceText.trim();
    return [t.startsWith('{') || t.startsWith('[') ? cmJson() : cmYaml()];
  }, [sourceText]);

  if (!editorOpen) return null;

  const handleOpenFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const text = await file.text();
    const fname = file.name.toLowerCase();
    try {
      if (fname.endsWith('.sql')) {
        const baseName = file.name.replace(/\.[^.]+$/, '');
        importReplace(parseSqlToLineage(text, null, baseName));
        return;
      }
      if (fname.endsWith('.json')) {
        const obj = JSON.parse(text) as unknown;
        if (isDbtSchemaObj(obj)) {
          importReplace(parseDbtSchemaYaml(obj));
          return;
        }
        if (isDbtManifestObj(obj)) {
          importReplace(parseDbtManifest(obj));
          return;
        }
      }
      if (applySourceText(text, false, null)) {
        showToast(`Loaded ${file.name}`, 'ok');
      } else {
        showToast(`Could not load ${file.name}. Check the workbench error.`, 'err');
      }
    } catch (err) {
      setStatus(`File load error: ${(err as Error).message}`, 'err');
      showToast(`Error: ${(err as Error).message}`, 'err');
    }
  };

  const handleAddFiles = async (ev: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(ev.target.files || []);
    ev.target.value = '';
    if (!files.length) return;
    let totalAddedTables = 0;
    let totalAddedEdges = 0;
    try {
      for (const file of files) {
        const text = await file.text();
        const isSql = file.name.toLowerCase().endsWith('.sql');
        const defaultName = isSql ? file.name.replace(/\.[^.]+$/, '') : null;
        const parsed = parseImportTextToRaw(text, useLineageStore.getState().model.tables, defaultName);
        const res = importMerge(parsed);
        totalAddedTables += res.addedTables;
        totalAddedEdges += res.addedEdges;
      }
      if (files.length > 1) {
        showToast(
          `Merged ${files.length} files: +${totalAddedTables} tables · +${totalAddedEdges} edges`,
          'ok'
        );
      }
    } catch (err) {
      setStatus(`Merge error: ${(err as Error).message}`, 'err');
      showToast(`Error: ${(err as Error).message}`, 'err');
    }
  };

  const handleFormat = () => {
    try {
      const trimmed = sourceText.trim();
      const obj =
        trimmed.startsWith('{') || trimmed.startsWith('[')
          ? JSON.parse(trimmed)
          : yaml.load(trimmed);
      const formatted = JSON.stringify(obj, null, 2);
      setSourceDraft(formatted);
      setStatus('Formatted as clean 2-space JSON', 'ok');
    } catch (err) {
      setStatus(`Format error: ${(err as Error).message}`, 'err');
    }
  };

  return (
    <aside className="z-20 flex h-full w-full shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] md:w-[410px]">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
            SOURCE WORKBENCH
          </span>
          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] text-[var(--text-muted)]">
            JSON / YAML
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            id="btn-apply-source"
            onClick={() => applySourceText()}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--on-accent)] transition hover:brightness-110"
            title="Parse and render diagram (Ctrl+Enter)"
          >
            <Play className="h-3 w-3" />
            <span>Apply</span>
          </button>
          <button
            type="button"
            onClick={() => setEditorOpen(false)}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            title="Collapse workbench"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Action Icon Bar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
        <input
          ref={openFileRef}
          type="file"
          accept=".json,.yaml,.yml,.sql,.csv,.tsv,.txt"
          className="hidden"
          onChange={ev => void handleOpenFile(ev)}
        />
        <input
          ref={addFileRef}
          type="file"
          multiple
          accept=".json,.yaml,.yml,.sql,.csv,.tsv,.txt"
          className="hidden"
          onChange={ev => void handleAddFiles(ev)}
        />
        <button
          type="button"
          id="btn-open-file"
          onClick={() => openFileRef.current?.click()}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
          title="Open file (replaces current diagram)"
        >
          <FolderOpen className="h-3 w-3" /> Open
        </button>
        <button
          type="button"
          id="btn-add-file"
          onClick={() => addFileRef.current?.click()}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 text-[11px] font-medium text-[var(--accent-text)] hover:border-[var(--accent)]"
          title="Add one or more .yml / .json / .sql files into existing diagram"
        >
          <FilePlus2 className="h-3 w-3" /> + Add Files
        </button>
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
        >
          <FileUp className="h-3 w-3" /> Import
        </button>
        <button
          type="button"
          id="btn-compare-diff"
          onClick={onOpenDiff}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
        >
          <GitCompare className="h-3 w-3" /> Diff
        </button>
        <button
          type="button"
          id="btn-autolink-dbt"
          onClick={autoLinkDbt}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
          title="Classify dbt folders & infer cross-layer links"
        >
          <Layers className="h-3 w-3" /> Link dbt
        </button>
        <button
          type="button"
          onClick={handleFormat}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
          title="Format JSON / convert YAML to JSON"
        >
          <Braces className="h-3 w-3" /> Format
        </button>
        <button
          type="button"
          onClick={() => {
            void copyTextSafe(sourceText).then(ok =>
              showToast(ok ? 'Copied source to clipboard' : 'Copy failed', ok ? 'ok' : 'err')
            );
          }}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
        >
          <Copy className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() =>
            triggerDownload(
              new Blob([sourceText], { type: 'application/json;charset=utf-8' }),
              'lineage.json'
            )
          }
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
          title="Download JSON"
        >
          <Download className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={relayout}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium hover:border-[var(--border-strong)]"
          title="Re-layout all tables"
        >
          <LayoutGrid className="h-3 w-3" /> Layout
        </button>
      </div>

      {/* CodeMirror 6 Editor */}
      <div
        className="min-h-0 flex-1 overflow-auto text-xs"
        onKeyDown={ev => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            applySourceText();
          }
        }}
      >
        <CodeMirror
          value={sourceText}
          height="100%"
          theme={theme === 'dark' ? oneDark : 'light'}
          extensions={extensions}
          onChange={val => setSourceDraft(val)}
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: true,
            autocompletion: false
          }}
          className="h-full font-[var(--font-mono)] text-[12px]"
        />
      </div>

      {/* Status Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px]">
        <span
          className={`truncate font-medium ${
            statusKind === 'err'
              ? 'text-rose-400'
              : statusKind === 'ok'
                ? 'text-[var(--accent-text)]'
                : 'text-[var(--text-muted)]'
          }`}
        >
          {statusMessage || 'Ready'}
        </span>
        {autosaveBadge && (
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-[10.5px] ${
              autosaveSaved ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {autosaveSaved && <CheckCircle2 className="h-3 w-3" />}
            {autosaveBadge}
          </span>
        )}
      </div>
    </aside>
  );
}
