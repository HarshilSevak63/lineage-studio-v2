import {
  buildExportSvg,
  buildMermaidCode,
  computeHighlightState,
  encodeSharePayload,
  isTableVisible,
  serializeModelToRaw,
  slugifyFilename
} from '../../core';
import { useLineageStore } from '../../store/useLineageStore';

export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function getExportContext() {
  const st = useLineageStore.getState();
  const model = st.diffState ? st.diffState.mergedModel : st.model;
  const hs = computeHighlightState(model, {
    selectedCol: st.selectedCol,
    selectedNodeId: st.selectedNodeId,
    hoveredNodeId: null,
    searchQuery: st.searchQuery,
    hiddenLayers: st.hiddenLayers,
    maxHops: st.maxHops
  });
  // Preserve edge indexes used by the trace. Both exporters restrict endpoints
  // to the visible tables before drawing their connections.
  const tables = model.tables.filter(table => isTableVisible(table, st));
  return { st, model: { ...model, tables }, hs };
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function exportSvgAction(): void {
  const { st, model, hs } = getExportContext();
  try {
    const { svgString } = buildExportSvg(model, hs, st.hiddenLayers, st.hideUnrelated, st.theme);
    triggerDownload(
      new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' }),
      `${slugifyFilename(model.title)}.svg`
    );
    st.setStatus('Exported vector SVG', 'ok');
    st.showToast('Exported vector SVG', 'ok');
  } catch (err) {
    st.showToast(`SVG export error: ${(err as Error).message}`, 'err');
  }
}

export function exportPngAction(): void {
  const { st, model, hs } = getExportContext();
  try {
    const { svgString, width, height } = buildExportSvg(
      model,
      hs,
      st.hiddenLayers,
      st.hideUnrelated,
      st.theme
    );
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable.');
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob(pngBlob => {
        if (!pngBlob) {
          st.showToast('PNG rasterization failed', 'err');
          return;
        }
        triggerDownload(pngBlob, `${slugifyFilename(model.title)}.png`);
        st.setStatus(`Exported PNG (${canvas.width}x${canvas.height})`, 'ok');
        st.showToast(`Exported PNG (${canvas.width}x${canvas.height})`, 'ok');
      }, 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      st.showToast('PNG export failed to rasterize SVG', 'err');
    };
    img.src = url;
  } catch (err) {
    st.showToast(`PNG export error: ${(err as Error).message}`, 'err');
  }
}

export function generateMermaidAction(): { code: string; tableCount: number; edgeCount: number } {
  const { st, model, hs } = getExportContext();
  return buildMermaidCode(model, hs, st.hiddenLayers, st.hideUnrelated);
}

export async function shareDiagramAction(): Promise<void> {
  const st = useLineageStore.getState();
  try {
    const payload = st.sourceText.trim()
      ? st.sourceText
      : JSON.stringify(serializeModelToRaw(st.model), null, 2);
    const encoded = await encodeSharePayload(payload);
    const nextHash = '#d=' + encoded;
    try {
      window.history.replaceState(null, '', nextHash);
    } catch {
      // Ignore history restrictions on non-standard origins
    }
    const shareUrl = `${window.location.href.split('#')[0]}${nextHash}`;
    const copied = await copyTextSafe(shareUrl);
    if (!copied) {
      st.setShareModalUrl(shareUrl);
    }
    st.setStatus(
      copied
        ? `Share URL copied (${shareUrl.length} chars)`
        : `Share URL ready to copy (${shareUrl.length} chars)`,
      'ok'
    );
    st.showToast(copied ? 'Share URL copied to clipboard' : 'Copy your share link below', 'ok');
  } catch (err) {
    st.showToast(`Share error: ${(err as Error).message}`, 'err');
  }
}
