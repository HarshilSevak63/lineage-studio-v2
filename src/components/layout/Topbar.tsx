import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  ChevronDown,
  Code2,
  Command,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileUp,
  GitBranch,
  Image,
  Layers,
  Maximize2,
  Moon,
  Pencil,
  Redo2,
  Search,
  Share2,
  Sun,
  Undo2,
  X
} from 'lucide-react';
import {
  exportPngAction,
  exportSvgAction,
  shareDiagramAction
} from '../../core/export/browserExport';
import { useLineageStore } from '../../store/useLineageStore';

interface TopbarProps {
  onOpenImport: () => void;
  onOpenConnect: () => void;
  onOpenMermaid: () => void;
}

export function PresetSelectorBar() {
  const activePreset = useLineageStore(s => s.activePreset);
  const loadPreset = useLineageStore(s => s.loadPreset);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const presetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (presetRef.current && !presetRef.current.contains(ev.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const presetLabel =
    activePreset === 'ecommerce'
      ? 'E-Commerce Pipeline'
      : activePreset === 'saas'
        ? 'SaaS Customer 360'
        : 'Custom Diagram';

  return (
    <div className="z-20 flex h-10 shrink-0 items-center border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5">
      <div ref={presetRef} className="relative">
        <button
          type="button"
          id="btn-preset-dd"
          onClick={() => setPresetMenuOpen(v => !v)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
          <span className="max-w-[180px] truncate">{presetLabel}</span>
          <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
        </button>
        {presetMenuOpen && (
          <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 shadow-2xl">
            <button
              type="button"
              onClick={() => {
                loadPreset('ecommerce');
                setPresetMenuOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                activePreset === 'ecommerce'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'hover:bg-[var(--bg-surface)]'
              }`}
            >
              <div>
                <div className="font-semibold">E-Commerce Pipeline</div>
                <div className="text-[10.5px] text-[var(--text-muted)]">Orders & FX to Revenue Mart</div>
              </div>
              <span className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px]">
                8t · 27e
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                loadPreset('saas');
                setPresetMenuOpen(false);
              }}
              className={`mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                activePreset === 'saas'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'hover:bg-[var(--bg-surface)]'
              }`}
            >
              <div>
                <div className="font-semibold">SaaS Customer 360</div>
                <div className="text-[10.5px] text-[var(--text-muted)]">CRM + Billing + Product Telemetry</div>
              </div>
              <span className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-[var(--font-mono)] text-[10px]">
                8t · 24e
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function Topbar({ onOpenImport, onOpenConnect, onOpenMermaid }: TopbarProps) {
  const tableCount = useLineageStore(s => s.model.tables.length);
  const edgeCount = useLineageStore(s => s.model.edges.length);
  const editorOpen = useLineageStore(s => s.editorOpen);
  const editMode = useLineageStore(s => s.editMode);
  const theme = useLineageStore(s => s.theme);
  const searchQuery = useLineageStore(s => s.searchQuery);
  const hideUnrelated = useLineageStore(s => s.hideUnrelated);
  const progressiveEnabled = useLineageStore(s => s.progressiveEnabled);

  const setEditorOpen = useLineageStore(s => s.setEditorOpen);
  const setEditMode = useLineageStore(s => s.setEditMode);
  const setTheme = useLineageStore(s => s.setTheme);
  const setSearchQuery = useLineageStore(s => s.setSearchQuery);
  const setHideUnrelated = useLineageStore(s => s.setHideUnrelated);
  const clearSelection = useLineageStore(s => s.clearSelection);
  const requestFitView = useLineageStore(s => s.requestFitView);
  const setCommandPaletteOpen = useLineageStore(s => s.setCommandPaletteOpen);
  const setProgressiveMode = useLineageStore(s => s.setProgressiveMode);

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement | null>(null);

  const pastLen = useStore(useLineageStore.temporal, s => s.pastStates.length);
  const futureLen = useStore(useLineageStore.temporal, s => s.futureStates.length);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  return (
    <header className="z-30 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-2 sm:h-12 sm:flex-nowrap sm:px-3.5 sm:py-0">
      {/* Left: Brand, Code toggle */}
      <div className="flex shrink-0 items-center gap-2">
        <div className="hidden items-center gap-2 min-[370px]:flex">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] ring-1 ring-[var(--accent)]/30">
            <GitBranch className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <span className="hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 font-[var(--font-mono)] text-[10.5px] text-[var(--text-secondary)] xl:inline-block">
            {tableCount}t · {edgeCount}e
          </span>
        </div>

        <div className="mx-0.5 hidden h-4 w-px bg-[var(--border-hairline)] sm:block" />

        <button
          type="button"
          id="btn-editor-toggle"
          aria-label="Toggle source code workbench"
          onClick={() => setEditorOpen(!editorOpen)}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            editorOpen
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
          }`}
          title="Toggle source code workbench"
        >
          <Code2 className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Code</span>
        </button>
      </div>

      {/* Center: Search + Command Palette */}
      <div className="order-last flex min-w-0 basis-full items-center gap-1.5 sm:order-none sm:max-w-sm sm:flex-1">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            id="search-input"
            aria-label="Search tables or columns"
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search tables or columns..."
            className="h-8 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] pl-8 pr-7 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none transition focus:border-[var(--accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          id="btn-cmd-palette"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:inline-flex"
          title="Open Command Palette (Ctrl+K)"
        >
          <Command className="h-3 w-3" />
          <span>K</span>
        </button>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setHideUnrelated(!hideUnrelated)}
          className={`hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium lg:inline-flex ${
            hideUnrelated
              ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
          }`}
          title="Hide unrelated nodes when isolating"
        >
          {hideUnrelated ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span className="hidden xl:inline">Focus</span>
        </button>

        <button
          type="button"
          id="btn-show-all"
          onClick={() => {
            setSearchQuery('');
            clearSelection();
            requestFitView();
          }}
          className="hidden h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] md:inline-flex"
          title="Show all & fit diagram"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Fit</span>
        </button>

        <button
          type="button"
          id="btn-progressive-toggle"
          onClick={() => setProgressiveMode(!progressiveEnabled)}
          className={`hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium lg:inline-flex ${
            progressiveEnabled
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
          }`}
          title="Step through layers progressively (+ Next Layer)"
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Step Layers</span>
        </button>

        <button
          type="button"
          id="btn-connect-open"
          onClick={onOpenConnect}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
          title="Connect to SQL Server (SSMS), Snowflake, Databricks, or Azure Data Factory"
        >
          <Database className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Connect</span>
        </button>

        <button
          type="button"
          id="btn-import-open"
          onClick={onOpenImport}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          title="Import or merge SQL / dbt YAML / Manifest"
        >
          <FileUp className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Import</span>
        </button>

        <button
          type="button"
          onClick={() => useLineageStore.temporal.getState().undo()}
          disabled={pastLen === 0}
          className="hidden h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 md:inline-flex"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => useLineageStore.temporal.getState().redo()}
          disabled={futureLen === 0}
          className="hidden h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 md:inline-flex"
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        <div ref={exportRef} className="relative">
          <button
            type="button"
            id="btn-export-dd"
            onClick={() => setExportMenuOpen(v => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Export</span>
            <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
          </button>
          {exportMenuOpen && (
            <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 shadow-2xl">
              <button
                type="button"
                id="btn-export-svg"
                onClick={() => {
                  setExportMenuOpen(false);
                  exportSvgAction();
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[var(--bg-surface)]"
              >
                <span className="flex items-center gap-2">
                  <FileImage className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Vector Diagram
                </span>
                <span className="font-[var(--font-mono)] text-[10px] text-[var(--text-muted)]">.svg</span>
              </button>
              <button
                type="button"
                id="btn-export-png"
                onClick={() => {
                  setExportMenuOpen(false);
                  exportPngAction();
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[var(--bg-surface)]"
              >
                <span className="flex items-center gap-2">
                  <Image className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Hi-Res Image (2x)
                </span>
                <span className="font-[var(--font-mono)] text-[10px] text-[var(--text-muted)]">.png</span>
              </button>
              <button
                type="button"
                id="btn-export-mermaid"
                onClick={() => {
                  setExportMenuOpen(false);
                  onOpenMermaid();
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[var(--bg-surface)]"
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Mermaid Flowchart
                </span>
                <span className="font-[var(--font-mono)] text-[10px] text-[var(--text-muted)]">.mmd</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          id="btn-share"
          onClick={() => void shareDiagramAction()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          title="Copy shareable compressed URL (#d=...)"
        >
          <Share2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Share</span>
        </button>

        <button
          type="button"
          id="btn-edit-mode"
          onClick={() => setEditMode(!editMode)}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            editMode
              ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm'
              : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{editMode ? 'Editing' : 'Edit'}</span>
        </button>

        <button
          type="button"
          id="btn-theme-toggle"
          onClick={() => setTheme()}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          title={theme === 'dark' ? 'Switch to Warm Alabaster (Light)' : 'Switch to Obsidian Carbon (Dark)'}
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>
      </div>
    </header>
  );
}
