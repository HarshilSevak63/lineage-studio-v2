import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  ChevronDown,
  Code2,
  GitFork,
  Network,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileUp,
  PanelRight,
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
import logo from '../../../brand/lineage-studio.svg';
import darkLogo from '../../../brand/lineage-studio-dark.svg';
import { useLineageStore } from '../../store/useLineageStore';

interface TopbarProps {
  onOpenImport: () => void;
  onOpenConnect: () => void;
  onOpenMermaid: () => void;
}

function ProjectPicker() {
  const tableCount = useLineageStore(s => s.model.tables.length);
  const edgeCount = useLineageStore(s => s.model.edges.length);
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
    <div className="studio-project relative" ref={presetRef}>
      <button
        type="button"
        id="btn-preset-dd"
        aria-expanded={presetMenuOpen}
        onClick={() => setPresetMenuOpen(v => !v)}
      >
        <span className="project-name">{presetLabel} <ChevronDown size={13} /></span>
        <span className="project-count">
          {tableCount} {tableCount === 1 ? 'table' : 'tables'} · {edgeCount} {edgeCount === 1 ? 'connection' : 'connections'}
        </span>
      </button>
      {presetMenuOpen && (
          <div className="absolute left-0 top-[calc(100%+10px)] z-50 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 shadow-2xl">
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
  );
}

export function Topbar({ onOpenImport, onOpenConnect, onOpenMermaid }: TopbarProps) {
  const drawerOpen = useLineageStore(s => s.drawerOpen);
  const setDrawerOpen = useLineageStore(s => s.setDrawerOpen);
  const hasSelection = useLineageStore(s => s.selectedNodeId !== null || s.selectedEdgeIdx !== null);
  const tracing = useLineageStore(s => s.selectedCol !== null);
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

  function inspect() {
    if (hasSelection) setDrawerOpen(!drawerOpen);
    else setCommandPaletteOpen(true, 'table');
  }

  function overview() {
    setSearchQuery('');
    clearSelection();
    requestFitView();
  }

  return (
    <>
      <header className="studio-header">
        <img className="studio-logo" src={theme === 'dark' ? darkLogo : logo} alt="Lineage Studio" />
        <ProjectPicker />
        <div className="studio-search">
          <Search size={16} />
          <input
            id="search-input"
            aria-label="Search tables or columns"
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search"
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search">
              <X size={15} />
            </button>
          )}
          <button id="btn-cmd-palette" type="button" onClick={() => setCommandPaletteOpen(true)}
            title="Open Command Palette (Ctrl+K)" aria-label="Open command palette">Ctrl K</button>
        </div>
        <button type="button" id="btn-editor-toggle" className="header-action"
          aria-label="Toggle source code workbench" title="Toggle source code workbench"
          aria-pressed={editorOpen} onClick={() => setEditorOpen(!editorOpen)}>
          <Code2 size={17} /><span>Code</span>
        </button>
        <button type="button" id="btn-theme-toggle" className="header-action"
          onClick={() => setTheme()} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button type="button" id="btn-inspect" className="header-action primary"
          aria-label="Inspect" title={hasSelection && drawerOpen ? 'Close inspector' : 'Inspect a table or column'}
          aria-expanded={hasSelection && drawerOpen} onClick={inspect}>
          <PanelRight size={16} /><span>Inspect</span>
        </button>
      </header>

      <div className="workspace-tools" role="group" aria-label="Diagram controls">
        <div className="tool-group views">
          <button id="btn-show-all" type="button" title="Show all & fit diagram" onClick={overview}
            aria-label="Overview" aria-pressed={!tracing}>
            <Network /><span>Overview</span>
          </button>
          <button id="btn-trace" type="button" title="Trace a column" aria-label="Column trace"
            aria-pressed={tracing} onClick={() => setCommandPaletteOpen(true, 'column')}>
            <GitFork /><span>Column trace</span>
          </button>
        </div>
        <div className="tool-group view-options">
          <button type="button" onClick={() => setHideUnrelated(!hideUnrelated)}
            aria-pressed={hideUnrelated} aria-label="Focus" title="Hide unrelated nodes when isolating">
            {hideUnrelated ? <EyeOff /> : <Eye />}<span>Focus</span>
          </button>
          <button type="button" onClick={requestFitView} title="Fit visible graph to canvas" aria-label="Fit">
            <Maximize2 /><span>Fit</span>
          </button>
          <button type="button" id="btn-progressive-toggle" onClick={() => setProgressiveMode(!progressiveEnabled)}
            aria-pressed={progressiveEnabled} title="Step through layers progressively (+ Next Layer)" aria-label="Step Layers">
            <Layers /><span>Step Layers</span>
          </button>
        </div>
        <div className="trace-legend" aria-label="Trace colors">
          <span>Upstream</span><span>Selected</span><span>Downstream</span>
        </div>
        <div className="tool-group history-tools">
          <button type="button" onClick={() => useLineageStore.temporal.getState().undo()}
            disabled={pastLen === 0} title="Undo (Ctrl+Z)"><Undo2 /></button>
          <button type="button" onClick={() => useLineageStore.temporal.getState().redo()}
            disabled={futureLen === 0} title="Redo (Ctrl+Shift+Z)"><Redo2 /></button>
        </div>
        <div className="tool-group file-tools">
          <button type="button" id="btn-connect-open" onClick={onOpenConnect}
            aria-label="Connect" title="Connect to SQL Server (SSMS), Snowflake, Databricks, or Azure Data Factory">
            <Database /><span>Connect</span>
          </button>
          <button type="button" id="btn-import-open" onClick={onOpenImport}
            aria-label="Import" title="Import or merge SQL / dbt YAML / Manifest">
            <FileUp /><span>Import</span>
          </button>
          <div ref={exportRef} className="relative">
            <button type="button" id="btn-export-dd" onClick={() => setExportMenuOpen(v => !v)}
              aria-label="Export" title="Export" aria-expanded={exportMenuOpen}>
              <Download /><span>Export</span><ChevronDown className="export-chevron" />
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
          <button type="button" id="btn-share" onClick={() => void shareDiagramAction()}
            title="Copy shareable compressed URL (#d=...)" aria-label="Share">
            <Share2 /><span>Share</span>
          </button>
          <button type="button" id="btn-edit-mode" onClick={() => setEditMode(!editMode)}
            aria-label={editMode ? 'Editing' : 'Edit'} aria-pressed={editMode} title="Toggle edit mode">
            <Pencil /><span>{editMode ? 'Editing' : 'Edit'}</span>
          </button>
        </div>
      </div>
    </>
  );
}
