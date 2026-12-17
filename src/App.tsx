import { useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { LineageCanvas } from './components/canvas/LineageCanvas';
import { DetailsDrawer } from './components/drawer/DetailsDrawer';
import { SourceWorkbench } from './components/editor/SourceWorkbench';
import { CommandPalette } from './components/layout/CommandPalette';
import { Topbar } from './components/layout/Topbar';
import { LineageFooter } from './components/layout/LineageFooter';
import { workspaceColors } from './core/theme';
import { AddTableModal, DiffModal, ImportModal, MermaidModal, ShareModal } from './components/modals/Modals';
import { ConnectModal } from './components/modals/ConnectModal';
import { parseImportTextToRaw } from './core';
import { triggerDownload } from './core/export/browserExport';
import { useLineageStore } from './store/useLineageStore';

function DraftNotice() {
  const shared = useLineageStore(s => s.sharedPreview);
  const failed = useLineageStore(s => s.saveFailed);
  const saveSharedDraft = useLineageStore(s => s.saveSharedDraft);
  if (!shared && !failed) return null;

  return (
    <div role={failed ? 'alert' : 'status'} className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs">
      {shared ? (
        <>
          <span>Shared preview. Edits stay in this tab until you save.</span>
          <button type="button" className="font-semibold underline" onClick={saveSharedDraft}>
            Replace local draft
          </button>
        </>
      ) : (
        <>
          <span>Local save failed. Download your work before leaving this page.</span>
          <button type="button" className="font-semibold underline" onClick={() => {
            const { sourceText, appliedSource } = useLineageStore.getState();
            triggerDownload(new Blob([sourceText || appliedSource], { type: 'text/plain;charset=utf-8' }), 'lineage-draft.txt');
          }}>
            Download draft
          </button>
        </>
      )}
    </div>
  );
}

export default function App() {
  const theme = useLineageStore(s => s.theme);
  const init = useLineageStore(s => s.init);
  const toast = useLineageStore(s => s.toast);
  const clearSelection = useLineageStore(s => s.clearSelection);
  const deleteSelectedElement = useLineageStore(s => s.deleteSelectedElement);
  const setCommandPaletteOpen = useLineageStore(s => s.setCommandPaletteOpen);
  const applySourceText = useLineageStore(s => s.applySourceText);
  const importMerge = useLineageStore(s => s.importMerge);
  const showToast = useLineageStore(s => s.showToast);

  const [importModal, setImportModal] = useState<{
    open: boolean;
    text: string;
    status: string;
    fileName: string | null;
  }>({ open: false, text: '', status: '', fileName: null });
  const [diffOpen, setDiffOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [addTableOpen, setAddTableOpen] = useState(false);
  const [mermaidOpen, setMermaidOpen] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target;
      const inCodeMirror = target instanceof Element ? Boolean(target.closest('.cm-editor')) : false;
      const editingText =
        inCodeMirror ||
        (target instanceof HTMLElement &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable));

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setCommandPaletteOpen(true);
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !editingText) {
        ev.preventDefault();
        if (ev.shiftKey) useLineageStore.temporal.getState().redo();
        else useLineageStore.temporal.getState().undo();
      } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && !editingText) {
        const st = useLineageStore.getState();
        if (st.selectedEdgeIdx !== null || st.selectedCol || st.selectedNodeId) {
          ev.preventDefault();
          deleteSelectedElement();
        }
      } else if (ev.key === 'Escape') {
        if (importModal.open) setImportModal(m => ({ ...m, open: false }));
        else if (connectOpen) setConnectOpen(false);
        else if (diffOpen) setDiffOpen(false);
        else if (addTableOpen) setAddTableOpen(false);
        else if (mermaidOpen) setMermaidOpen(false);
        else if (useLineageStore.getState().shareModalUrl) useLineageStore.getState().setShareModalUrl(null);
        else clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    clearSelection,
    deleteSelectedElement,
    setCommandPaletteOpen,
    importModal.open,
    connectOpen,
    diffOpen,
    addTableOpen,
    mermaidOpen
  ]);

  useEffect(() => {
    const hasFiles = (dt: DataTransfer | null) =>
      Boolean(dt && Array.from(dt.types || []).includes('Files'));

    const onDragEnter = (ev: DragEvent) => {
      if (hasFiles(ev.dataTransfer)) {
        dragDepthRef.current++;
        setDraggingFile(true);
      }
    };
    const onDragLeave = () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDraggingFile(false);
    };
    const onDragOver = (ev: DragEvent) => {
      if (hasFiles(ev.dataTransfer)) ev.preventDefault();
    };
    const onDrop = async (ev: DragEvent) => {
      ev.preventDefault();
      dragDepthRef.current = 0;
      setDraggingFile(false);
      const files = Array.from(ev.dataTransfer?.files || []);
      if (!files.length) return;

      const cur = useLineageStore.getState();
      if (files.length === 1 && cur.model.tables.length === 0) {
        const text = await files[0].text();
        applySourceText(text, true, null);
        return;
      }

      if (files.length > 1) {
        try {
          let tblCnt = 0;
          let edCnt = 0;
          for (const f of files) {
            const text = await f.text();
            const hint = f.name.toLowerCase().endsWith('.sql') ? f.name.replace(/\.[^.]+$/, '') : null;
            const parsed = parseImportTextToRaw(text, useLineageStore.getState().model.tables, hint);
            const res = importMerge(parsed);
            tblCnt += res.addedTables;
            edCnt += res.addedEdges;
          }
          showToast(`Merged ${files.length} files (+${tblCnt} tables · +${edCnt} edges)`, 'ok');
        } catch (err) {
          showToast(`Drop merge error: ${(err as Error).message}`, 'err');
        }
        return;
      }

      const file = files[0];
      const text = await file.text();
      setImportModal({
        open: true,
        text,
        status: `Dropped "${file.name}" — choose "+ Add to Existing" or "Replace Current"`,
        fileName: file.name
      });
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [applySourceText, importMerge, showToast]);

  return (
    <div className="studio flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{ colorScheme: theme, ...workspaceColors(theme) }}>
      <Topbar
        onOpenImport={() => setImportModal({ open: true, text: '', status: '', fileName: null })}
        onOpenConnect={() => setConnectOpen(true)}
        onOpenMermaid={() => setMermaidOpen(true)}
      />

      <DraftNotice />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <SourceWorkbench
          onOpenImport={() => setImportModal({ open: true, text: '', status: '', fileName: null })}
          onOpenDiff={() => setDiffOpen(true)}
        />
        <main className="relative min-w-0 flex-1 overflow-hidden">
          <LineageCanvas onOpenAddTable={() => setAddTableOpen(true)} />
        </main>
        <DetailsDrawer />
        {toast && (
          <div
            className={`pointer-events-none absolute left-1/2 top-2 z-50 -translate-x-1/2 rounded-full border px-3.5 py-1 text-xs font-semibold shadow-xl backdrop-blur-md ${
              toast.kind === 'err'
                ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
                : 'border-[var(--accent)]/40 bg-[var(--bg-hud)] text-[var(--accent-text)]'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>

      <LineageFooter />
      <CommandPalette
        onOpenImport={() => setImportModal({ open: true, text: '', status: '', fileName: null })}
        onOpenMermaid={() => setMermaidOpen(true)}
      />

      <ImportModal
        open={importModal.open}
        initialText={importModal.text}
        initialStatus={importModal.status}
        initialFileName={importModal.fileName}
        onClose={() => setImportModal(m => ({ ...m, open: false }))}
      />
      <ConnectModal open={connectOpen} onClose={() => setConnectOpen(false)} />
      <DiffModal open={diffOpen} onClose={() => setDiffOpen(false)} />
      <AddTableModal open={addTableOpen} onClose={() => setAddTableOpen(false)} />
      <MermaidModal open={mermaidOpen} onClose={() => setMermaidOpen(false)} />
      <ShareModal />

      {draggingFile && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 backdrop-blur-xs">
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--accent)]/60 bg-[var(--bg-surface)] px-7 py-5 text-sm font-semibold shadow-2xl">
            <UploadCloud className="h-5 w-5 text-[var(--accent-text)]" />
            <span>Drop .yml, .json, or .sql file(s) to import or merge</span>
          </div>
        </div>
      )}
    </div>
  );
}
