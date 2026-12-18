import { ensureReadableColor, mixHex } from './layers';
import type { ThemeMode } from './types';

// Canvas and SVG exports cannot inherit CSS variables from the workspace.
export const diagramTheme = {
  dark: {
    bg: '#12151A', panel: '#20242A', panel2: '#292E36', border: '#3C424C',
    text: '#F3F5F8', secondary: '#CAD1DC', dim: '#B0B9C7',
    accent: '#FF9968', accentText: '#FFA276', onAccent: '#211812',
    up: '#90C4D8', upSoft: '#283941', down: '#BAC4D7', downSoft: '#313743'
  },
  light: {
    bg: '#F6F7F9', panel: '#FFFFFF', panel2: '#F3F5F8', border: '#DCE0E6',
    text: '#1B212C', secondary: '#414D5D', dim: '#535F71',
    accent: '#BD461F', accentText: '#B23F1A', onAccent: '#FFFFFF',
    up: '#34657B', upSoft: '#E7EFF3', down: '#555D71', downSoft: '#ECEEF2'
  }
} as const;

// Keep a layer recognizable at every zoom level, including in image exports.
export function layerCardColors(theme: ThemeMode, color: string) {
  const t = diagramTheme[theme];
  const body = mixHex(color, t.panel, 13);
  const header = mixHex(color, t.panel2, 24);
  return {
    body,
    header,
    border: mixHex(color, t.border, 68),
    muted: ensureReadableColor(t.dim, header),
    accent: ensureReadableColor(t.accentText, body)
  };
}

export function workspaceColors(theme: ThemeMode) {
  const t = diagramTheme[theme];
  return {
    '--bg-canvas': t.bg,
    '--bg-surface': t.panel,
    '--bg-elevated': t.panel2,
    '--border-hairline': t.border,
    '--text-primary': t.text,
    '--text-secondary': t.secondary,
    '--text-muted': t.dim,
    '--accent': t.accent,
    '--accent-text': t.accentText,
    '--on-accent': t.onAccent,
    '--trace-up': t.up,
    '--trace-down': t.down,
    '--trace-up-soft': t.upSoft,
    '--trace-down-soft': t.downSoft
  };
}
