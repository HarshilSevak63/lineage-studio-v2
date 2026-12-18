import { useEffect, useMemo, useState } from 'react';
import {
  Columns3,
  Download,
  FileUp,
  Layers,
  LayoutGrid,
  Moon,
  Search,
  Share2,
  Sun,
  Table2,
  X
} from 'lucide-react';
import { exportSvgAction, shareDiagramAction } from '../../core/export/browserExport';
import { useLineageStore } from '../../store/useLineageStore';

interface CommandPaletteProps {
  onOpenImport: () => void;
  onOpenMermaid: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  sub: string;
  kind: 'table' | 'column' | 'action';
  run: () => void;
}

export function CommandPalette({ onOpenImport, onOpenMermaid }: CommandPaletteProps) {
  const open = useLineageStore(s => s.commandPaletteOpen);
  const scope = useLineageStore(s => s.paletteScope);
  const setOpen = useLineageStore(s => s.setCommandPaletteOpen);
  const model = useLineageStore(s => s.diffState?.mergedModel ?? s.model);
  const theme = useLineageStore(s => s.theme);

  const selectNode = useLineageStore(s => s.selectNode);
  const selectCol = useLineageStore(s => s.selectCol);
  const autoLinkDbt = useLineageStore(s => s.autoLinkDbt);
  const relayout = useLineageStore(s => s.relayout);
  const loadPreset = useLineageStore(s => s.loadPreset);
  const setTheme = useLineageStore(s => s.setTheme);

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
    }
  }, [open, scope]);

  const items: PaletteItem[] = useMemo(() => {
    if (!open) return [];
    const actions: PaletteItem[] = [
      {
        id: 'act_import',
        label: 'Import or Merge SQL / dbt YAML / Manifest',
        sub: 'Open import modal',
        kind: 'action',
        run: () => onOpenImport()
      },
      {
        id: 'act_link_dbt',
        label: 'Auto-Classify & Link dbt Layers',
        sub: 'Separate source, staging, intermediate, core, finance, marketing',
        kind: 'action',
        run: () => autoLinkDbt()
      },
      {
        id: 'act_relayout',
        label: 'Re-layout Diagram',
        sub: 'Reset manual positions & arrange domain tiers',
        kind: 'action',
        run: () => relayout()
      },
      {
        id: 'act_share',
        label: 'Copy Shareable URL (#d=...)',
        sub: 'Compress diagram state into URL',
        kind: 'action',
        run: () => void shareDiagramAction()
      },
      {
        id: 'act_svg',
        label: 'Export Vector SVG',
        sub: 'Download diagram as .svg',
        kind: 'action',
        run: () => exportSvgAction()
      },
      {
        id: 'act_mermaid',
        label: 'Export Mermaid Flowchart (.mmd)',
        sub: 'Open Markdown flowchart modal',
        kind: 'action',
        run: () => onOpenMermaid()
      },
      {
        id: 'act_theme',
        label: theme === 'dark' ? 'Switch to Graphite Light' : 'Switch to Graphite Dark',
        sub: 'Toggle UI theme',
        kind: 'action',
        run: () => setTheme()
      },
      {
        id: 'act_preset_ec',
        label: 'Load Preset: E-Commerce Pipeline',
        sub: '8 tables · 27 column edges',
        kind: 'action',
        run: () => loadPreset('ecommerce')
      },
      {
        id: 'act_preset_saas',
        label: 'Load Preset: SaaS Customer 360',
        sub: '8 tables · 24 column edges',
        kind: 'action',
        run: () => loadPreset('saas')
      }
    ];

    const tableItems: PaletteItem[] = model.tables.map(t => ({
      id: `tbl_${t.id}`,
      label: t.name,
      sub: `${model.layers[t.layer]?.label || t.layer}${t.schema ? ` · ${t.schema}` : ''}`,
      kind: 'table',
      run: () => selectNode(t.id)
    }));

    const colItems: PaletteItem[] = [];
    model.tables.forEach(t => {
      t.cols.forEach(c => {
        colItems.push({
          id: `col_${t.id}_${c.name}`,
          label: `${t.name}.${c.name}`,
          sub: c.note || 'Trace column lineage',
          kind: 'column',
          run: () => selectCol(t.id, c.name)
        });
      });
    });

    const all = scope === 'column' ? colItems : scope === 'table' ? tableItems : [...tableItems, ...colItems, ...actions];
    const q = query.trim().toLowerCase();
    if (!q && scope === 'all') return [...actions.slice(0, 5), ...tableItems.slice(0, 6)];
    return all
      .filter(it => it.label.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q))
      .slice(0, scope === 'all' ? 14 : 100);
  }, [
    open,
    scope,
    query,
    model,
    theme,
    autoLinkDbt,
    relayout,
    loadPreset,
    setTheme,
    selectNode,
    selectCol,
    onOpenImport,
    onOpenMermaid
  ]);

  if (!open) return null;

  const pick = (item: PaletteItem) => {
    setOpen(false);
    if (scope !== 'all') {
      useLineageStore.getState().clearSelection();
      useLineageStore.getState().setSearchQuery('');
    }
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-[12vh] backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            aria-label={scope === 'column' ? 'Trace a column' : scope === 'table' ? 'Inspect a table' : 'Command palette'}
            autoFocus
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor(c => (items.length ? (c + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor(c => (items.length ? (c - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter' && items[cursor]) {
                e.preventDefault();
                pick(items[cursor]);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
              }
            }}
            placeholder={scope === 'column' ? 'Trace a column...' : scope === 'table' ? 'Inspect a table...' : 'Jump to table, column, or command...'}
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
          />
          <button
            type="button"
            aria-label="Close palette"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              No matching tables, columns, or commands.
            </div>
          ) : (
            items.map((it, idx) => {
              const Icon =
                it.kind === 'table'
                  ? Table2
                  : it.kind === 'column'
                    ? Columns3
                    : it.id === 'act_import'
                      ? FileUp
                      : it.id === 'act_link_dbt'
                        ? Layers
                        : it.id === 'act_relayout'
                          ? LayoutGrid
                          : it.id === 'act_share'
                            ? Share2
                            : it.id === 'act_theme'
                              ? theme === 'dark'
                                ? Sun
                                : Moon
                              : Download;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => pick(it)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs transition ${
                    idx === cursor
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{it.label}</div>
                      <div className="truncate text-[10.5px] text-[var(--text-muted)]">{it.sub}</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-[var(--font-mono)] text-[9.5px] uppercase text-[var(--text-muted)]">
                    {it.kind}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
