import { DEFAULT_VISIBLE_COLS, mixHex, NODE_W, ROW_GAP } from '../layers';
import type { HighlightState, LineageModel, TableNode, ThemeMode } from '../types';

function escapeXml(str: unknown): string {
  return String(str ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );
}

function truncateText(str: string, maxChars: number): string {
  const s = String(str ?? '');
  return s.length > maxChars ? s.slice(0, Math.max(1, maxChars - 1)) + '…' : s;
}

export interface ExportSvgResult {
  svgString: string;
  width: number;
  height: number;
}

export function buildExportSvg(
  model: LineageModel,
  hs: HighlightState,
  hiddenLayers: Set<string>,
  hideUnrelated: boolean,
  themeMode: ThemeMode
): ExportSvgResult {
  const isDark = themeMode === 'dark';
  const theme = isDark
    ? {
        bg: '#09090b',
        panel: '#111114',
        panel2: '#18181b',
        border: '#27272a',
        text: '#f4f4f5',
        dim: '#71717a',
        accent: '#10b981',
        up: '#f59e0b',
        upSoft: '#451a03',
        upText: '#fcd34d',
        downSoft: '#052e16',
        downText: '#6ee7b7',
        sans: '"Plus Jakarta Sans", system-ui, sans-serif',
        mono: '"JetBrains Mono", ui-monospace, monospace'
      }
    : {
        bg: '#f5f3ee',
        panel: '#ffffff',
        panel2: '#faf8f4',
        border: '#e4e0d8',
        text: '#18181b',
        dim: '#71717a',
        accent: '#059669',
        up: '#d97706',
        upSoft: '#fef3c7',
        upText: '#92400e',
        downSoft: '#d1fae5',
        downText: '#065f46',
        sans: '"Plus Jakarta Sans", system-ui, sans-serif',
        mono: '"JetBrains Mono", ui-monospace, monospace'
      };

  const visibleTables: TableNode[] = model.tables.filter(
    t => !hiddenLayers.has(t.layer) && !(hideUnrelated && hs.mode !== 'all' && !hs.nodes.has(t.id))
  );
  if (!visibleTables.length) {
    throw new Error('No visible tables to export.');
  }

  const degIn = new Map<string, number>();
  const degOut = new Map<string, number>();
  model.edges.forEach(e => {
    degOut.set(`${e.fromNode}::${e.fromCol}`, (degOut.get(`${e.fromNode}::${e.fromCol}`) || 0) + 1);
    degIn.set(`${e.toNode}::${e.toCol}`, (degIn.get(`${e.toNode}::${e.toCol}`) || 0) + 1);
  });

  const colPositions = new Map<string, { left: number; right: number; midY: number }>();
  const nodePositions = new Map<string, { left: number; right: number; midY: number }>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // Canvas positions may be for collapsed cards. Space the exported rows
  // using their actual heights without moving the user's canvas.
  const nextYByX = new Map<number, number>();
  const orderedTables = visibleTables
    .map((t, i) => ({ t, x: t.x ?? 40 + i * 290, top: t.y ?? 40 }))
    .sort((a, b) => a.top - b.top);
  const cards = orderedTables.map(({ t, x, top }) => {
    const y = Math.max(top, nextYByX.get(x) ?? top);
    const visCols = t.cols.slice(0, DEFAULT_VISIBLE_COLS);
    const headerH = 48;
    const rowH = 26;
    const h = headerH + 6 + visCols.length * rowH + 6;
    nextYByX.set(x, y + h + ROW_GAP);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_W);
    maxY = Math.max(maxY, y + h);
    nodePositions.set(t.id, { left: x, right: x + NODE_W, midY: y + h / 2 });

    const rows = visCols.map((c, rIdx) => {
      const rx = x + 6;
      const ry = y + headerH + 5 + rIdx * rowH;
      const rw = NODE_W - 12;
      const rh = 24;
      const key = `${t.id}::${c.name}`;
      colPositions.set(key, { left: x + 4, right: x + NODE_W - 4, midY: ry + rh / 2 });
      const ins = degIn.get(key) || 0;
      const outs = degOut.get(key) || 0;
      const deg = ins + outs ? `${ins ? '←' + ins : ''}${ins && outs ? ' ' : ''}${outs ? outs + '→' : ''}` : '';
      let cls = '';
      if (hs.mode === 'col' && hs.focusNode === t.id && hs.activeCols.has(key) && !hs.upKeys.has(key) && !hs.downKeys.has(key)) {
        cls = 'selected';
      } else if (hs.upKeys.has(key)) {
        cls = 'up';
      } else if (hs.downKeys.has(key)) {
        cls = 'down';
      }
      return { x: rx, y: ry, w: rw, h: rh, name: c.name, deg, cls };
    });

    return { t, x, y, w: NODE_W, h, headerH, rows };
  });

  const pad = 44;
  const ox = pad - minX;
  const oy = pad - minY;
  const width = Math.max(320, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(200, Math.ceil(maxY - minY + pad * 2));

  let edgeSvg = '';
  const drawn = new Set<string>();
  const visSet = new Set(visibleTables.map(t => t.id));
  model.edges.forEach((ed, idx) => {
    if (!visSet.has(ed.fromNode) || !visSet.has(ed.toNode)) return;
    let state = 'muted';
    if (hs.mode === 'node' || hs.mode === 'col' || hs.mode === 'search') {
      if (hs.upEdges.has(idx)) state = 'up';
      else if (hs.downEdges.has(idx)) state = 'down';
      else state = 'unrelated';
    }
    if (state === 'unrelated' && hideUnrelated) return;
    const fromR = colPositions.get(`${ed.fromNode}::${ed.fromCol}`) || nodePositions.get(ed.fromNode);
    const toR = colPositions.get(`${ed.toNode}::${ed.toCol}`) || nodePositions.get(ed.toNode);
    if (!fromR || !toR) return;

    const sameOrBack = toR.left < fromR.right - 24 && Math.abs(fromR.left - toR.left) < 120;
    const x1 = fromR.right + ox;
    const y1 = fromR.midY + oy;
    const x2 = (sameOrBack ? toR.right : toR.left) + ox;
    const y2 = toR.midY + oy;
    const sig = `${Math.round(x1)},${Math.round(y1)}->${Math.round(x2)},${Math.round(y2)}:${state}`;
    if (drawn.has(sig)) return;
    drawn.add(sig);

    const d = sameOrBack
      ? `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + 42).toFixed(1)} ${y1.toFixed(1)}, ${(x2 + 42).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`
      : x2 - x1 > 360 && Math.abs(y2 - y1) < 48
        ? (() => {
            const dx = x2 - x1;
            const arch = Math.min(120, 96 + (dx - 360) * 0.03);
            const ctrlY = Math.min(y1, y2) - arch;
            return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx * 0.25).toFixed(1)} ${ctrlY.toFixed(1)}, ${(x2 - dx * 0.25).toFixed(1)} ${ctrlY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
          })()
        : (() => {
            const dx = Math.max(45, Math.abs(x2 - x1) * 0.45);
            return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
          })();

    let stroke = '#71717a';
    let sw = 1.4;
    let op = hs.mode === 'all' ? 0.55 : 0.16;
    let marker = 'url(#exp-arrow-muted)';
    if (state === 'up') {
      stroke = theme.up;
      sw = 2.1;
      op = 0.95;
      marker = 'url(#exp-arrow-up)';
    } else if (state === 'down') {
      stroke = theme.accent;
      sw = 2.1;
      op = 0.95;
      marker = 'url(#exp-arrow-down)';
    }
    const dash = ed.dotted ? ' stroke-dasharray="5 4"' : '';
    edgeSvg += `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-opacity="${op}"${dash} marker-end="${marker}"/>`;
  });

  const cardsSvg = cards
    .map(cd => {
      const layer = model.layers[cd.t.layer] || { label: cd.t.layer, color: '#71717a' };
      const lc = layer.color || '#71717a';
      const isVis = hs.mode === 'all' || hs.nodes.has(cd.t.id);
      const isFocus = hs.focusNode === cd.t.id;
      const op = !isVis ? 0.18 : 1;
      const cardFill = mixHex(lc, theme.panel, 6);
      const hdrFill = mixHex(lc, theme.panel2, 16);
      const pillFill = mixHex(lc, theme.panel, 16);
      const borderStroke = isFocus ? theme.up : mixHex(lc, theme.border, 52);
      const cx = cd.x + ox;
      const cy = cd.y + oy;

      const rowsSvg = cd.rows
        .map(r => {
          const rx = r.x + ox;
          const ry = r.y + oy;
          let rowFill = 'transparent';
          let rowStroke = 'transparent';
          let textFill = theme.text;
          if (r.cls === 'selected') {
            rowFill = theme.accent;
            rowStroke = theme.accent;
            textFill = '#ffffff';
          } else if (r.cls === 'up') {
            rowFill = theme.upSoft;
            rowStroke = theme.up;
            textFill = theme.upText;
          } else if (r.cls === 'down') {
            rowFill = theme.downSoft;
            rowStroke = theme.accent;
            textFill = theme.downText;
          }
          const label = truncateText(r.name, r.deg ? 25 : 30);
          return (
            `<g>` +
            `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" rx="6" fill="${rowFill}" stroke="${rowStroke}"/>` +
            `<text x="${(rx + 8).toFixed(1)}" y="${(ry + r.h / 2 + 3.5).toFixed(1)}" font-family="${escapeXml(theme.mono)}" font-size="11" fill="${textFill}">${escapeXml(label)}</text>` +
            (r.deg
              ? `<text x="${(rx + r.w - 8).toFixed(1)}" y="${(ry + r.h / 2 + 3).toFixed(1)}" text-anchor="end" font-family="${escapeXml(theme.mono)}" font-size="9.5" fill="${r.cls === 'selected' ? '#ffffff' : theme.dim}">${escapeXml(r.deg)}</text>`
              : '') +
            `</g>`
          );
        })
        .join('');

      return (
        `<g opacity="${op}">` +
        `<rect x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="${cd.w.toFixed(1)}" height="${cd.h.toFixed(1)}" rx="12" fill="${cardFill}" stroke="${borderStroke}" stroke-width="1.5"/>` +
        `<rect x="${(cx + 1).toFixed(1)}" y="${(cy + 1).toFixed(1)}" width="${(cd.w - 2).toFixed(1)}" height="${cd.headerH}" rx="11" fill="${hdrFill}"/>` +
        `<rect x="${(cx + 1).toFixed(1)}" y="${(cy + 0.5).toFixed(1)}" width="${(cd.w - 2).toFixed(1)}" height="3" rx="1.5" fill="${escapeXml(lc)}"/>` +
        `<circle cx="${(cx + 15).toFixed(1)}" cy="${(cy + 19).toFixed(1)}" r="4.5" fill="${escapeXml(lc)}"/>` +
        `<text x="${(cx + 26).toFixed(1)}" y="${(cy + 22).toFixed(1)}" font-family="${escapeXml(theme.sans)}" font-size="12" font-weight="700" fill="${theme.text}">${escapeXml(truncateText(cd.t.name, 23))}</text>` +
        `<text x="${(cx + 26).toFixed(1)}" y="${(cy + 37).toFixed(1)}" font-family="${escapeXml(theme.sans)}" font-size="10.5" fill="${theme.dim}">${escapeXml(truncateText(cd.t.schema || layer.label, 28))}</text>` +
        `<rect x="${(cx + cd.w - 38).toFixed(1)}" y="${(cy + 12).toFixed(1)}" width="28" height="16" rx="5" fill="${pillFill}" stroke="${mixHex(lc, theme.border, 42)}"/>` +
        `<text x="${(cx + cd.w - 24).toFixed(1)}" y="${(cy + 23.5).toFixed(1)}" text-anchor="middle" font-family="${escapeXml(theme.sans)}" font-size="10" font-weight="700" fill="${theme.text}">${cd.t.cols.length}c</text>` +
        rowsSvg +
        `</g>`
      );
    })
    .join('');

  const svgString =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs>` +
    `<marker id="exp-arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 8 5 L 0 9 z" fill="#71717a"/></marker>` +
    `<marker id="exp-arrow-up" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 8 5 L 0 9 z" fill="${theme.up}"/></marker>` +
    `<marker id="exp-arrow-down" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 8 5 L 0 9 z" fill="${theme.accent}"/></marker>` +
    `</defs>` +
    `<rect width="${width}" height="${height}" fill="${theme.bg}"/>` +
    edgeSvg +
    cardsSvg +
    `</svg>`;

  return { svgString, width, height };
}
