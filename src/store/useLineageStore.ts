import { create } from 'zustand';
import { temporal } from 'zundo';
import {
  autoLayout,
  COL_GAP,
  computeModelDiff,
  decodeShareHash,
  getKeyColumns,
  getPresetSource,
  getTableEffectiveTier,
  inferDbtCrossLayerEdges,
  inferLayerFromName,
  mergeParsedIntoExisting,
  normalizeModel,
  parseSource,
  pickLayersForTables,
  serializeModelToRaw,
  toHex6,
  type ColumnViewMode,
  type DiffState,
  type LineageEdge,
  type LineageModel,
  type MergeSummary,
  type PresetKey,
  type RawLineageData,
  type TableNode,
  type ThemeMode
} from '../core';

export const DRAFT_KEY = 'lineage_studio_draft_v1';
export const THEME_KEY = 'lineage_theme';

export interface EdgeTooltipHover {
  idx: number;
  x: number;
  y: number;
  bundleCount?: number;
}

export interface ToastNotice {
  id: number;
  message: string;
  kind: 'ok' | 'err' | 'info';
}

export interface LineageStoreState {
  model: LineageModel;
  // The canvas always reflects appliedSource, even while the editor contains invalid text.
  tablePath: string[] | null;
  appliedSource: string;
  sourceText: string;
  sharedPreview: boolean;
  saveFailed: boolean;
  saveSharedDraft: () => void;
  activePreset: PresetKey | null;
  theme: ThemeMode;
  statusMessage: string;
  statusKind: 'ok' | 'err' | 'info';
  autosaveBadge: string;
  autosaveSaved: boolean;

  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  selectedCol: { nodeId: string; colName: string } | null;
  selectedEdgeIdx: number | null;
  hoveredEdge: EdgeTooltipHover | null;
  pinnedTooltipNodeId: string | null;

  hiddenLayers: Set<string>;
  hiddenNodes: Set<string>;
  maxHops: number;
  hideUnrelated: boolean;
  searchQuery: string;
  nodeColModes: Record<string, ColumnViewMode>;

  editMode: boolean;
  lockedDrag: boolean;
  editorOpen: boolean;
  drawerOpen: boolean;
  minimapCollapsed: boolean;
  legendOpen: boolean;
  commandPaletteOpen: boolean;
  paletteScope: 'all' | 'table' | 'column';
  shareModalUrl: string | null;
  progressiveEnabled: boolean;
  revealedMaxTier: number;

  diffState: DiffState | null;
  toast: ToastNotice | null;
  initialized: boolean;
  viewportFitNonce: number;

  init: () => Promise<void>;
  setTheme: (next?: ThemeMode) => void;
  showToast: (message: string, kind?: 'ok' | 'err' | 'info') => void;
  setStatus: (message: string, kind?: 'ok' | 'err' | 'info') => void;

  loadPreset: (key: PresetKey) => void;
  setSourceDraft: (text: string) => void;
  applySourceText: (
    text?: string,
    forceRelayout?: boolean,
    savedPositions?: Record<string, { x: number; y: number }> | null,
    preset?: PresetKey | null
  ) => boolean;
  relayout: () => void;
  autoLinkDbt: () => void;
  requestFitView: () => void;

  setLayerColor: (layerKey: string, rawColor: string) => void;
  toggleLayerHidden: (layerKey: string) => void;
  showAllLayers: () => void;
  setHideUnrelated: (val: boolean) => void;
  setMaxHops: (hops: number) => void;
  setSearchQuery: (q: string) => void;
  advanceNodeColMode: (nodeId: string) => void;
  collapseNodeCols: (nodeId: string) => void;
  expandAllColumns: () => void;
  collapseAllColumns: () => void;
  toggleBranchSide: (nodeId: string, dir: 'up' | 'down') => void;
  showAllNodes: () => void;

  selectNode: (nodeId: string | null) => void;
  selectCol: (nodeId: string, colName: string) => void;
  selectEdge: (idx: number | null) => void;
  clearSelection: () => void;
  setHoveredNode: (nodeId: string | null) => void;
  setHoveredEdge: (hover: EdgeTooltipHover | null) => void;
  setPinnedTooltipNode: (nodeId: string | null) => void;

  setEditMode: (next: boolean) => void;
  setLockedDrag: (locked: boolean) => void;
  setEditorOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setMinimapCollapsed: (collapsed: boolean) => void;
  setLegendOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean, scope?: LineageStoreState['paletteScope']) => void;
  setShareModalUrl: (url: string | null) => void;
  setProgressiveMode: (enabled: boolean) => void;
  revealNextTier: () => void;
  collapseToFirstTier: () => void;

  commitNodePositions: (updates: Record<string, { x: number; y: number }>) => void;
  addTable: (input: {
    name: string;
    schema?: string;
    layer?: string;
    platform?: string;
    tags?: string[];
    meaning?: string;
    columns?: string[];
  }) => string | null;
  deleteTable: (nodeId: string) => void;
  addColumn: (nodeId: string, colName: string, note?: string) => boolean;
  deleteColumn: (nodeId: string, colName: string) => void;
  connectEdge: (input: {
    fromNode: string;
    fromCol: string;
    toNode: string;
    toCol: string;
    dotted?: boolean;
    note?: string;
  }) => boolean;
  deleteEdge: (idx: number) => void;
  deleteSelectedElement: () => void;

  importReplace: (raw: RawLineageData) => void;
  importMerge: (raw: RawLineageData) => MergeSummary;

  enterDiffMode: (baselineText: string) => void;
  exitDiffMode: () => void;
}

const EMPTY_MODEL: LineageModel = {
  title: 'Lineage Studio',
  description: '',
  layers: {},
  tables: [],
  edges: [],
  byId: new Map(),
  skippedEdges: 0
};

let toastSeq = 1;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;

function resetDiagramView() {
  return {
    tablePath: null,
    selectedNodeId: null,
    hoveredNodeId: null,
    selectedCol: null,
    selectedEdgeIdx: null,
    hoveredEdge: null,
    pinnedTooltipNodeId: null,
    hiddenLayers: new Set<string>(),
    hiddenNodes: new Set<string>(),
    maxHops: Infinity,
    searchQuery: '',
    nodeColModes: {},
    diffState: null,
    drawerOpen: false,
    progressiveEnabled: false,
    revealedMaxTier: 0
  };
}

function persistDraftToStorage(state: LineageStoreState): boolean {
  const { appliedSource, sourceText, model, activePreset, editorOpen } = state;
  try {
    const positions: Record<string, { x: number; y: number }> = {};
    model.tables.forEach(t => {
      if (t._manual && typeof t.x === 'number' && typeof t.y === 'number') {
        positions[t.id] = { x: Math.round(t.x), y: Math.round(t.y) };
      }
    });
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        source: appliedSource,
        pending: sourceText === appliedSource ? undefined : sourceText,
        positions,
        preset: activePreset,
        editorOpen,
        updatedAt: Date.now()
      })
    );
    return true;
  } catch {
    return false;
  }
}

function clearShareHashIfAny(): void {
  try {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#d=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  } catch {
    // Ignore
  }
}

function cloneModelForMutation(model: LineageModel): LineageModel {
  const tables: TableNode[] = model.tables.map(t => ({
    ...t,
    cols: t.cols.map(c => ({ ...c }))
  }));
  const edges: LineageEdge[] = model.edges.map((e, i) => ({ ...e, idx: i }));
  return {
    ...model,
    layers: Object.fromEntries(
      Object.entries(model.layers).map(([k, v]) => [k, { ...v }])
    ),
    tables,
    edges,
    byId: new Map(tables.map(t => [t.id, t]))
  };
}

function makeCleanColumn(val: string, note = ''): { name: string; note: string } {
  return { name: val.trim(), note: note.trim() };
}

function buildDiffColModes(
  diff: DiffState,
  baseModes: Record<string, ColumnViewMode>
): Record<string, ColumnViewMode> {
  const modes: Record<string, ColumnViewMode> = { ...baseModes };
  diff.mergedModel.tables.forEach(t => {
    if (
      diff.addedNodes.has(t.id) ||
      diff.removedNodes.has(t.id) ||
      diff.changedNodes.has(t.id) ||
      t.cols.some(
        c => diff.addedCols.has(`${t.id}::${c.name}`) || diff.removedCols.has(`${t.id}::${c.name}`)
      )
    ) {
      modes[t.id] = 'all';
    }
  });
  return modes;
}

export const useLineageStore = create<LineageStoreState>()(
  temporal(
    (set, get) => {
      const commitModelMutation = (
        nextModel: LineageModel,
        statusMessage: string,
        nextPreset: PresetKey | null = null
      ) => {
        const serialized = JSON.stringify(serializeModelToRaw(nextModel), null, 2);
        set({
          model: nextModel,
          appliedSource: serialized,
          sourceText: serialized,
          activePreset: nextPreset,
          statusMessage,
          statusKind: 'ok'
        });
      };

      return {
        model: EMPTY_MODEL,
        appliedSource: '',
        sourceText: '',
        sharedPreview: false,
        saveFailed: false,
        saveSharedDraft: () => set({ sharedPreview: false }),
        activePreset: 'ecommerce',
        theme: 'dark',
        statusMessage: '',
        statusKind: 'info',
        autosaveBadge: '',
        autosaveSaved: true,

        ...resetDiagramView(),
        hideUnrelated: true,

        editMode: false,
        lockedDrag: false,
        editorOpen: false,
        minimapCollapsed: false,
        legendOpen: false,
        commandPaletteOpen: false,
        paletteScope: 'all',
        shareModalUrl: null,
        toast: null,
        initialized: false,
        viewportFitNonce: 0,

        init: async () => {
          if (get().initialized) return;
          let theme: ThemeMode = 'dark';
          try {
            const saved = localStorage.getItem(THEME_KEY);
            if (saved === 'light' || saved === 'dark') theme = saved;
          } catch {
            // Ignore
          }
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-theme', theme);
          }
          set({ theme });

          if (typeof window !== 'undefined' && window.location.hash.startsWith('#d=')) {
            try {
              const decoded = await decodeShareHash(window.location.hash);
              if (decoded && get().applySourceText(decoded, false, null)) {
                useLineageStore.temporal.getState().clear();
                set({
                  activePreset: null,
                  sharedPreview: true,
                  autosaveSaved: false,
                  autosaveBadge: 'Shared URL',
                  statusMessage: 'Loaded diagram from shared URL',
                  statusKind: 'ok',
                  initialized: true
                });
                return;
              }
            } catch (err) {
              set({
                statusMessage: `Share URL error: ${(err as Error).message}`,
                statusKind: 'err'
              });
            }
          }

          try {
            const rawDraft = localStorage.getItem(DRAFT_KEY);
            if (rawDraft) {
              const draft = JSON.parse(rawDraft) as {
                source?: string;
                pending?: string;
                positions?: Record<string, { x: number; y: number }>;
                preset?: PresetKey | null;
                editorOpen?: boolean;
              };
              if (draft && typeof draft.source === 'string') {
                const ok = get().applySourceText(draft.source, false, draft.positions || null);
                // Older drafts may have stored unfinished text as the only source.
                const pending = draft.pending ?? (ok ? undefined : draft.source);
                const hasPending = typeof pending === 'string';
                useLineageStore.temporal.getState().clear();
                set({
                  activePreset: ok ? draft.preset ?? null : null,
                  editorOpen: hasPending || draft.editorOpen === true,
                  ...(hasPending ? {
                    sourceText: pending,
                    statusMessage: 'Recovered unapplied edits. Use Apply to update the diagram.',
                    statusKind: 'info'
                  } : {}),
                  autosaveBadge: 'Restored draft',
                  autosaveSaved: true,
                  initialized: true
                });
                return;
              }
            }
          } catch {
            // Fall through to default preset
          }

          get().loadPreset('ecommerce');
          useLineageStore.temporal.getState().clear();
          set({ initialized: true });
        },

        setTheme: next => {
          const theme: ThemeMode = next || (get().theme === 'dark' ? 'light' : 'dark');
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-theme', theme);
          }
          try {
            localStorage.setItem(THEME_KEY, theme);
          } catch {
            // Ignore
          }
          set({ theme });
        },

        showToast: (message, kind = 'ok') => {
          const id = ++toastSeq;
          set({ toast: { id, message, kind } });
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            if (get().toast?.id === id) set({ toast: null });
          }, 2600);
        },

        setStatus: (message, kind = 'info') => set({ statusMessage: message, statusKind: kind }),

        loadPreset: key => {
          get().applySourceText(getPresetSource(key), true, null, key);
        },

        setSourceDraft: text => {
          set({
            sourceText: text,
            activePreset: null,
            autosaveBadge: 'Editing...',
            autosaveSaved: false
          });
        },

        applySourceText: (text, forceRelayout = false, savedPositions = null, preset = null) => {
          const src = text ?? get().sourceText;
          try {
            const next = parseSource(src);
            if (forceRelayout || next._autoUpgradedDbt) {
              next.tables.forEach(t => {
                t._manual = false;
              });
            } else if (savedPositions && typeof savedPositions === 'object') {
              next.tables.forEach(t => {
                const p = savedPositions[t.id];
                if (p && typeof p.x === 'number' && typeof p.y === 'number') {
                  t.x = p.x;
                  t.y = p.y;
                  t._manual = true;
                }
              });
            }
            autoLayout(next, false);
            const nextText = next._autoUpgradedDbt
              ? JSON.stringify(serializeModelToRaw(next), null, 2)
              : src;
            const warn = next.skippedEdges
              ? ` (${next.skippedEdges} skipped edge ref${next.skippedEdges > 1 ? 's' : ''})`
              : '';
            set(state => ({
              model: next,
              appliedSource: nextText,
              sourceText: nextText,
              activePreset: preset,
              ...resetDiagramView(),
              statusMessage: `Rendered ${next.tables.length} tables · ${next.edges.length} edges (${next._format})${warn}`,
              statusKind: 'ok',
              viewportFitNonce: state.viewportFitNonce + 1
            }));
            return true;
          } catch (err) {
            set({
              statusMessage: `Error: ${(err as Error).message}`,
              statusKind: 'err'
            });
            return false;
          }
        },

        relayout: () => {
          const next = cloneModelForMutation(get().model);
          next.tables.forEach(t => {
            t._manual = false;
          });
          autoLayout(next, true, get().nodeColModes);
          const nextText = JSON.stringify(serializeModelToRaw(next), null, 2);
          set(state => ({
            model: next,
            appliedSource: nextText,
            sourceText: nextText,
            statusMessage: 'Auto-layout re-applied',
            statusKind: 'ok',
            viewportFitNonce: state.viewportFitNonce + 1
          }));
        },

        autoLinkDbt: () => {
          const cur = get().model;
          if (!cur.tables.length) {
            set({ statusMessage: 'No tables loaded to classify & link.', statusKind: 'err' });
            return;
          }
          let reclassified = 0;
          const cleanTables = cur.tables.map(t => {
            const inf = inferLayerFromName(t.name, t.schema || '');
            const nextLayer =
              inf !== 'core' || /^(dim|fct)_/i.test(t.name) ? inf : t.layer || 'core';
            if (nextLayer !== t.layer) reclassified++;
            return {
              id: t.id,
              name: t.name,
              schema: t.schema || '',
              layer: nextLayer,
              meaning: t.meaning || '',
              ...(t.notes ? { notes: t.notes } : {}),
              columns: t.cols.map(c => (c.note ? { name: c.name, note: c.note } : c.name))
            };
          });
          const cleanEdges = cur.edges.map(ed => ({
            from: ed.fromCol ? `${ed.fromNode}.${ed.fromCol}` : ed.fromNode,
            to: ed.toCol ? `${ed.toNode}.${ed.toCol}` : ed.toNode,
            ...(ed.dotted ? { dotted: true } : {}),
            ...(ed.note ? { note: ed.note } : {})
          }));
          const addedEdges = inferDbtCrossLayerEdges(cleanTables, cleanEdges);
          const nextRaw: RawLineageData = {
            title: cur.title || 'dbt Lineage',
            description: `${cleanTables.length} tables · ${cleanEdges.length} edges`,
            layers: pickLayersForTables(cleanTables, cur.layers),
            tables: cleanTables,
            edges: cleanEdges
          };
          const nextModel = normalizeModel(nextRaw);
          autoLayout(nextModel, true);
          commitModelMutation(
            nextModel,
            `dbt Link: ${reclassified} layer updates · +${addedEdges} inferred links`,
            null
          );
          set(state => ({
            viewportFitNonce: state.viewportFitNonce + 1
          }));
          get().showToast(
            `Separated ${Object.keys(nextRaw.layers || {}).length} layers · +${addedEdges} links`,
            'ok'
          );
        },

        requestFitView: () => set(s => ({ viewportFitNonce: s.viewportFitNonce + 1 })),

        setLayerColor: (layerKey, rawColor) => {
          const hex6 = toHex6(rawColor);
          const model = get().model;
          const layer = model.layers[layerKey];
          if (!layer || layer.color === hex6) return;
          const next = {
            ...model,
            layers: { ...model.layers, [layerKey]: { ...layer, color: hex6 } }
          };
          commitModelMutation(next, `Updated ${layer.label} color to ${hex6}`, null);
          get().showToast(`${layer.label} color updated`, 'ok');
        },

        toggleLayerHidden: layerKey => {
          const hidden = new Set(get().hiddenLayers);
          if (hidden.has(layerKey)) hidden.delete(layerKey);
          else hidden.add(layerKey);
          set({ hiddenLayers: hidden, selectedEdgeIdx: null });
        },

        showAllLayers: () => set({ hiddenLayers: new Set(), selectedEdgeIdx: null }),
        setHideUnrelated: val => set({ hideUnrelated: val }),
        setMaxHops: hops => set({ maxHops: hops }),
        setSearchQuery: q => set({ tablePath: null, searchQuery: q, selectedNodeId: null, selectedCol: null }),

        advanceNodeColMode: nodeId => {
          const curModel = get().model;
          const tbl = curModel.byId.get(nodeId);
          if (!tbl || !tbl.cols.length) return;
          const curMode: ColumnViewMode = get().nodeColModes[nodeId] || 'collapsed';
          const hasKeys = getKeyColumns(tbl.cols).length > 0;
          let nextMode: ColumnViewMode;
          if (curMode === 'collapsed') {
            nextMode = hasKeys ? 'keys' : 'all';
          } else if (curMode === 'keys') {
            nextMode = 'all';
          } else {
            nextMode = 'collapsed';
          }
          const nextModes: Record<string, ColumnViewMode> = { ...get().nodeColModes };
          if (nextMode === 'collapsed') delete nextModes[nodeId];
          else nextModes[nodeId] = nextMode;

          const nextModel = cloneModelForMutation(curModel);
          autoLayout(nextModel, false, nextModes);
          const curDiff = get().diffState;
          let nextDiff: DiffState | null = curDiff;
          if (curDiff) {
            const nextMerged = cloneModelForMutation(curDiff.mergedModel);
            nextDiff = { ...curDiff, mergedModel: nextMerged };
            autoLayout(nextDiff.mergedModel, true, buildDiffColModes(nextDiff, nextModes));
          }
          useLineageStore.temporal.getState().pause();
          try {
            set({ nodeColModes: nextModes, model: nextModel, ...(curDiff ? { diffState: nextDiff } : {}) });
          } finally {
            useLineageStore.temporal.getState().resume();
          }
        },

        collapseNodeCols: nodeId => {
          if (!get().nodeColModes[nodeId]) return;
          const nextModes: Record<string, ColumnViewMode> = { ...get().nodeColModes };
          delete nextModes[nodeId];
          const nextModel = cloneModelForMutation(get().model);
          autoLayout(nextModel, false, nextModes);
          const curDiff = get().diffState;
          let nextDiff: DiffState | null = curDiff;
          if (curDiff) {
            const nextMerged = cloneModelForMutation(curDiff.mergedModel);
            nextDiff = { ...curDiff, mergedModel: nextMerged };
            autoLayout(nextDiff.mergedModel, true, buildDiffColModes(nextDiff, nextModes));
          }
          useLineageStore.temporal.getState().pause();
          try {
            set({ nodeColModes: nextModes, model: nextModel, ...(curDiff ? { diffState: nextDiff } : {}) });
          } finally {
            useLineageStore.temporal.getState().resume();
          }
        },

        expandAllColumns: () => {
          const cur = get().model;
          const nextModes: Record<string, ColumnViewMode> = {};
          cur.tables.forEach(t => {
            if (t.cols.length > 0) nextModes[t.id] = 'all';
          });
          const nextModel = cloneModelForMutation(cur);
          autoLayout(nextModel, false, nextModes);
          const curDiff = get().diffState;
          let nextDiff: DiffState | null = curDiff;
          if (curDiff) {
            const nextMerged = cloneModelForMutation(curDiff.mergedModel);
            curDiff.mergedModel.tables.forEach(t => {
              if (t.cols.length > 0) nextModes[t.id] = 'all';
            });
            nextDiff = { ...curDiff, mergedModel: nextMerged };
            autoLayout(nextDiff.mergedModel, true, buildDiffColModes(nextDiff, nextModes));
          }
          useLineageStore.temporal.getState().pause();
          try {
            set(state => ({
              nodeColModes: nextModes,
              model: nextModel,
              ...(curDiff ? { diffState: nextDiff } : {}),
              viewportFitNonce: state.viewportFitNonce + 1
            }));
          } finally {
            useLineageStore.temporal.getState().resume();
          }
        },

        collapseAllColumns: () => {
          const nextModes: Record<string, ColumnViewMode> = {};
          const nextModel = cloneModelForMutation(get().model);
          autoLayout(nextModel, false, nextModes);
          const curDiff = get().diffState;
          let nextDiff: DiffState | null = curDiff;
          if (curDiff) {
            const nextMerged = cloneModelForMutation(curDiff.mergedModel);
            nextDiff = { ...curDiff, mergedModel: nextMerged };
            autoLayout(nextDiff.mergedModel, true, buildDiffColModes(nextDiff, nextModes));
          }
          useLineageStore.temporal.getState().pause();
          try {
            set(state => ({
              nodeColModes: nextModes,
              model: nextModel,
              ...(curDiff ? { diffState: nextDiff } : {}),
              viewportFitNonce: state.viewportFitNonce + 1
            }));
          } finally {
            useLineageStore.temporal.getState().resume();
          }
        },

        toggleBranchSide: (nodeId, dir) => {
          const st = get();
          const cur = st.model;
          const direct = Array.from(
            new Set(
              cur.edges
                .filter(e =>
                  dir === 'up'
                    ? e.toNode === nodeId && e.fromNode !== nodeId
                    : e.fromNode === nodeId && e.toNode !== nodeId
                )
                .map(e => (dir === 'up' ? e.fromNode : e.toNode))
            )
          );
          if (!direct.length) return;

          const isNodeCurrentlyHidden = (id: string) => {
            if (st.hiddenNodes.has(id)) return true;
            if (st.progressiveEnabled) {
              const t = cur.byId.get(id);
              if (t && getTableEffectiveTier(t) > st.revealedMaxTier) return true;
            }
            return false;
          };

          const anyHidden = direct.some(isNodeCurrentlyHidden);
          const nextHidden = new Set(st.hiddenNodes);

          if (anyHidden) {
            direct.forEach(id => nextHidden.delete(id));
            let nextRevealed = st.revealedMaxTier;
            if (st.progressiveEnabled) {
              direct.forEach(id => {
                const t = cur.byId.get(id);
                if (t) nextRevealed = Math.max(nextRevealed, getTableEffectiveTier(t));
              });
            }
            set({ hiddenNodes: nextHidden, revealedMaxTier: nextRevealed });
          } else {
            const toHide = new Set(direct);
            let changed = true;
            while (changed) {
              changed = false;
              cur.tables.forEach(t => {
                if (t.id === nodeId || toHide.has(t.id) || nextHidden.has(t.id)) return;
                const linkedPeers = cur.edges
                  .filter(e =>
                    dir === 'down'
                      ? e.toNode === t.id && e.fromNode !== t.id
                      : e.fromNode === t.id && e.toNode !== t.id
                  )
                  .map(e => (dir === 'down' ? e.fromNode : e.toNode));
                if (
                  linkedPeers.length > 0 &&
                  linkedPeers.every(pid => toHide.has(pid) || nextHidden.has(pid))
                ) {
                  toHide.add(t.id);
                  changed = true;
                }
              });
            }
            toHide.forEach(id => nextHidden.add(id));
            set({ hiddenNodes: nextHidden, selectedEdgeIdx: null });
          }
        },

        showAllNodes: () => set({ hiddenNodes: new Set(), selectedEdgeIdx: null }),

        selectNode: nodeId => {
          if (!nodeId) {
            get().clearSelection();
            return;
          }
          const { selectedNodeId, selectedCol } = get();
          if (selectedNodeId === nodeId && !selectedCol) {
            set({ selectedNodeId: null, drawerOpen: false });
          } else {
            set({
              tablePath: null,
              selectedNodeId: nodeId,
              selectedCol: null,
              selectedEdgeIdx: null,
              drawerOpen: true
            });
          }
        },

        selectCol: (nodeId, colName) => {
          const cur = get().selectedCol;
          if (cur && cur.nodeId === nodeId && cur.colName === colName) {
            set({ selectedCol: null, drawerOpen: false });
          } else {
            set({
              tablePath: null,
              selectedCol: { nodeId, colName },
              selectedNodeId: nodeId,
              selectedEdgeIdx: null,
              drawerOpen: true
            });
          }
        },

        selectEdge: idx => {
          if (idx === null) {
            set({ selectedEdgeIdx: null });
            return;
          }
          set({
            tablePath: null,
            selectedEdgeIdx: idx,
            selectedNodeId: null,
            selectedCol: null,
            drawerOpen: true
          });
        },

        clearSelection: () =>
          set({
            tablePath: null,
            selectedNodeId: null,
            selectedCol: null,
            selectedEdgeIdx: null,
            hoveredNodeId: null,
            hoveredEdge: null,
            pinnedTooltipNodeId: null,
            drawerOpen: false
          }),

        setHoveredNode: nodeId => set({ hoveredNodeId: nodeId }),
        setHoveredEdge: hover => set({ hoveredEdge: hover }),
        setPinnedTooltipNode: nodeId => set({ pinnedTooltipNodeId: nodeId }),

        setEditMode: next => {
          if (next && get().diffState) get().exitDiffMode();
          set({ editMode: next, tablePath: null });
        },
        setLockedDrag: locked => set({ lockedDrag: locked }),
        setEditorOpen: open => set({ editorOpen: open }),
        setDrawerOpen: open => set({ drawerOpen: open }),
        setMinimapCollapsed: collapsed => set({ minimapCollapsed: collapsed }),
        setLegendOpen: open => set({ legendOpen: open }),
        setCommandPaletteOpen: (open, scope = 'all') => set({ commandPaletteOpen: open, paletteScope: scope }),
        setShareModalUrl: url => set({ shareModalUrl: url }),
        setProgressiveMode: enabled => {
          const tiers = get().model.tables.map(t => getTableEffectiveTier(t));
          const minTier = tiers.length ? Math.min(...tiers) : 0;
          set(state => ({
            progressiveEnabled: enabled,
            revealedMaxTier: minTier,
            viewportFitNonce: state.viewportFitNonce + 1
          }));
        },
        revealNextTier: () => {
          const st = get();
          const tiers = Array.from(new Set(st.model.tables.map(t => getTableEffectiveTier(t)))).sort(
            (a, b) => a - b
          );
          const next = tiers.find(t => t > st.revealedMaxTier);
          if (next === undefined) return;
          set(state => ({
            revealedMaxTier: next,
            viewportFitNonce: state.viewportFitNonce + 1
          }));
        },
        collapseToFirstTier: () => {
          const tiers = get().model.tables.map(t => getTableEffectiveTier(t));
          const minTier = tiers.length ? Math.min(...tiers) : 0;
          set(state => ({
            revealedMaxTier: minTier,
            viewportFitNonce: state.viewportFitNonce + 1
          }));
        },

        commitNodePositions: updates => {
          const keys = Object.keys(updates);
          if (!keys.length) return;
          const next = cloneModelForMutation(get().model);
          let moved = false;
          keys.forEach(id => {
            const tbl = next.byId.get(id);
            const p = updates[id];
            if (tbl && p) {
              const rx = Math.round(p.x);
              const ry = Math.round(p.y);
              if (tbl.x !== rx || tbl.y !== ry || !tbl._manual) {
                tbl.x = rx;
                tbl.y = ry;
                tbl._manual = true;
                moved = true;
              }
            }
          });
          if (!moved) return;
          commitModelMutation(next, `Updated ${keys.length} table position(s)`, get().activePreset);
        },

        addTable: input => {
          const cleanName = input.name.trim();
          if (!cleanName) return null;
          const next = cloneModelForMutation(get().model);
          let baseId = cleanName.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
          if (!baseId) baseId = 'table';
          let uid = baseId;
          let suffix = 2;
          while (next.byId.has(uid)) uid = `${baseId}_${suffix++}`;

          const layer = input.layer || inferLayerFromName(cleanName, input.schema || '');
          const cols = (input.columns || [])
            .map(c => c.trim())
            .filter(Boolean)
            .map(c => ({ name: c, note: '' }));
          const maxX = next.tables.reduce((m, t) => Math.max(m, t.x ?? 40), 40);
          const tbl: TableNode = {
            id: uid,
            name: cleanName,
            schema: (input.schema || '').trim(),
            layer,
            ...(input.platform ? { platform: input.platform } : {}),
            tags: input.tags || [],
            meaning: (input.meaning || cleanName).trim(),
            notes: '',
            cols,
            rank: null,
            x: next.tables.length ? maxX + COL_GAP : 40,
            y: 80,
            _manual: true
          };
          next.tables.push(tbl);
          next.byId.set(uid, tbl);
          next.layers = pickLayersForTables(next.tables, next.layers);
          commitModelMutation(next, `Added table ${cleanName}`);
          set({ selectedNodeId: uid, drawerOpen: true });
          get().showToast(`Added table ${cleanName}`, 'ok');
          return uid;
        },

        deleteTable: nodeId => {
          const cur = get().model;
          const target = cur.byId.get(nodeId);
          if (!target) return;
          const next = cloneModelForMutation(cur);
          next.tables = next.tables.filter(t => t.id !== nodeId);
          next.edges = next.edges
            .filter(ed => ed.fromNode !== nodeId && ed.toNode !== nodeId)
            .map((ed, i) => ({ ...ed, idx: i }));
          next.byId = new Map(next.tables.map(t => [t.id, t]));
          set({
            selectedNodeId: null,
            hoveredNodeId: null,
            selectedCol: null,
            selectedEdgeIdx: null,
            pinnedTooltipNodeId: null,
            drawerOpen: false
          });
          commitModelMutation(next, `Deleted table ${target.name}`);
          get().showToast(`Deleted table ${target.name}`, 'ok');
        },

        addColumn: (nodeId, colName, note = '') => {
          const clean = makeCleanColumn(colName, note);
          if (!clean.name) return false;
          const next = cloneModelForMutation(get().model);
          const tbl = next.byId.get(nodeId);
          if (!tbl || tbl.cols.some(c => c.name === clean.name)) return false;
          tbl.cols.push(clean);
          commitModelMutation(next, `Added column ${tbl.name}.${clean.name}`);
          get().showToast(`Added ${clean.name}`, 'ok');
          return true;
        },

        deleteColumn: (nodeId, colName) => {
          const next = cloneModelForMutation(get().model);
          const tbl = next.byId.get(nodeId);
          if (!tbl) return;
          tbl.cols = tbl.cols.filter(c => c.name !== colName);
          next.edges = next.edges
            .filter(
              ed =>
                !(
                  (ed.fromNode === nodeId && ed.fromCol === colName) ||
                  (ed.toNode === nodeId && ed.toCol === colName)
                )
            )
            .map((ed, i) => ({ ...ed, idx: i }));
          set({ selectedCol: null, selectedEdgeIdx: null, drawerOpen: false });
          commitModelMutation(next, `Removed column ${tbl.name}.${colName}`);
          get().showToast(`Removed column ${colName}`, 'ok');
        },

        connectEdge: ({ fromNode, fromCol, toNode, toCol, dotted = false, note = '' }) => {
          if (!fromNode || !toNode) return false;
          if (fromNode === toNode && fromCol === toCol) return false;
          const next = cloneModelForMutation(get().model);
          if (
            next.edges.some(
              e =>
                e.fromNode === fromNode &&
                e.fromCol === fromCol &&
                e.toNode === toNode &&
                e.toCol === toCol
            )
          ) {
            return false;
          }
          next.edges.push({
            idx: next.edges.length,
            fromNode,
            fromCol,
            toNode,
            toCol,
            dotted,
            note
          });
          commitModelMutation(next, `Connected ${fromNode}.${fromCol} → ${toNode}.${toCol}`);
          get().showToast(`Connected ${fromCol} → ${toCol}`, 'ok');
          return true;
        },

        deleteEdge: idx => {
          const cur = get().model;
          const ed = cur.edges[idx];
          if (!ed) return;
          const next = cloneModelForMutation(cur);
          next.edges = next.edges.filter((_, i) => i !== idx).map((e, i) => ({ ...e, idx: i }));
          set({ selectedEdgeIdx: null, hoveredEdge: null, drawerOpen: false });
          commitModelMutation(
            next,
            `Deleted edge ${ed.fromNode}.${ed.fromCol} → ${ed.toNode}.${ed.toCol}`
          );
          get().showToast('Deleted lineage edge', 'ok');
        },

        deleteSelectedElement: () => {
          const st = get();
          if (st.diffState) {
            st.showToast('Exit Diff mode before deleting elements.', 'err');
            return;
          }
          if (st.selectedEdgeIdx !== null) {
            st.deleteEdge(st.selectedEdgeIdx);
          } else if (st.selectedCol) {
            st.deleteColumn(st.selectedCol.nodeId, st.selectedCol.colName);
          } else if (st.selectedNodeId) {
            st.deleteTable(st.selectedNodeId);
          }
        },

        importReplace: raw => {
          const next = normalizeModel(raw);
          autoLayout(next, true);
          const nextText = JSON.stringify(serializeModelToRaw(next), null, 2);
          set(state => ({
            model: next,
            appliedSource: nextText,
            sourceText: nextText,
            activePreset: null,
            ...resetDiagramView(),
            statusMessage: `Imported ${next.tables.length} tables · ${next.edges.length} edges`,
            statusKind: 'ok',
            viewportFitNonce: state.viewportFitNonce + 1
          }));
          get().showToast(
            `Imported ${next.tables.length} tables · ${next.edges.length} edges`,
            'ok'
          );
        },

        importMerge: raw => {
          const summary = mergeParsedIntoExisting(get().model, raw);
          const next = normalizeModel(summary.mergedRaw);
          autoLayout(next, false, get().nodeColModes);
          const nextText = JSON.stringify(summary.mergedRaw, null, 2);
          set(state => ({
            model: next,
            appliedSource: nextText,
            sourceText: nextText,
            activePreset: null,
            selectedNodeId: null,
            selectedCol: null,
            selectedEdgeIdx: null,
            hiddenNodes: new Set(),
            nodeColModes: {},
            diffState: null,
            statusMessage: `Merged import: +${summary.addedTables} tables, +${summary.addedEdges} edges (Total ${next.tables.length} · ${next.edges.length})`,
            statusKind: 'ok',
            viewportFitNonce: state.viewportFitNonce + 1
          }));
          get().showToast(
            `Added ${summary.addedTables} tables · ${summary.addedEdges} edges (Total: ${next.tables.length})`,
            'ok'
          );
          return summary;
        },

        enterDiffMode: baselineText => {
          const baseline = parseSource(baselineText);
          const diff = computeModelDiff(get().model, baseline);
          autoLayout(diff.mergedModel, true, buildDiffColModes(diff, get().nodeColModes));
          set(state => ({
            tablePath: null,
            diffState: diff,
            editMode: false,
            selectedNodeId: null,
            selectedCol: null,
            selectedEdgeIdx: null,
            statusMessage: `Diff vs "${diff.baselineTitle}": +${diff.addedNodes.size}/-${diff.removedNodes.size} tables · +${diff.addedEdges.size}/-${diff.removedEdges.size} edges`,
            statusKind: 'ok',
            viewportFitNonce: state.viewportFitNonce + 1
          }));
          get().showToast(`Diff mode active vs "${diff.baselineTitle}"`, 'ok');
        },

        exitDiffMode: () => {
          if (!get().diffState) return;
          get().clearSelection();
          set(state => ({
            diffState: null,
            statusMessage: 'Exited Diff Mode',
            statusKind: 'ok',
            viewportFitNonce: state.viewportFitNonce + 1
          }));
        }
      };
    },
    {
      limit: 40,
      partialize: state => ({
        model: state.model,
        appliedSource: state.appliedSource,
        sourceText: state.appliedSource,
        activePreset: state.activePreset
      }),
      equality: (past, current) => past.model === current.model
    }
  )
);

function saveCurrentDraft() {
  draftTimer = null;
  const state = useLineageStore.getState();
  if (!state.initialized || state.sharedPreview) return;
  const saved = persistDraftToStorage(state);
  useLineageStore.setState({
    saveFailed: !saved,
    autosaveSaved: saved,
    autosaveBadge: !saved ? 'Save failed' :
      state.sourceText === state.appliedSource ? 'Saved locally' : 'Draft saved'
  });
}

// Observe committed changes here so Zundo's undo/redo and ordinary edits take
// the same path. Reading a link or restoring the initial model never writes.
useLineageStore.subscribe((state, previous) => {
  if (!state.initialized || !previous.initialized) return;
  const committed = state.appliedSource !== previous.appliedSource ||
    state.sharedPreview !== previous.sharedPreview ||
    (state.model !== previous.model && useLineageStore.temporal.getState().isTracking);
  const typing = state.sourceText !== previous.sourceText;
  if (!committed && !typing && state.editorOpen === previous.editorOpen) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = null;
  if (state.sharedPreview) {
    if (state.autosaveSaved || state.autosaveBadge !== 'Shared URL') {
      useLineageStore.setState({ autosaveSaved: false, autosaveBadge: 'Shared URL' });
    }
    return;
  }
  if (committed || typing) clearShareHashIfAny();
  if (typing && !committed) draftTimer = setTimeout(saveCurrentDraft, 400);
  else saveCurrentDraft();
});
