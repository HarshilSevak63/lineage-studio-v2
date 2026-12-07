# Lineage Studio v2

Modern **React 19 + TypeScript + Vite + React Flow** column-level data lineage studio with an **Obsidian Carbon** (dark) & **Warm Alabaster Paper** (light) interface, zero backend required.

## Highlights

- **Interactive React Flow Graph Canvas** — Per-column `<Handle>` ports, smooth Bezier & gutter FK edges, hover transformation inspector, and a crisp 2× DPR Overview minimap.
- **dbt Multi-File & Jinja Support** — Incremental **+ Add Files** / **+ Add to Existing** merging across `.yml`, `.json`, and `.sql` (including dbt `schema.yml`, `manifest.json`, and `{{ ref() }}` / `{{ source() }}` / `{{ config() }}`).
- **Automated Folder Layer Separation** — Distinct color-coded tiers for `source`, `staging`, `intermediate`, `core`, `finance`, `marketing`, `mart`, and `final` with cross-layer link inference (`Link dbt`).
- **CodeMirror 6 Workbench & Command Palette (`Ctrl+K`)** — JSON/YAML syntax highlighting, `Ctrl+Enter` apply, live layer color pickers, and `Ctrl+Z` / `Ctrl+Shift+Z` Undo/Redo (`zundo`).
- **Impact Analysis, Diff Mode & Exports** — Blast-radius terminal counts, baseline Diff comparison, compressed `#d=` share URLs, `.svg`, 2× `.png`, and Mermaid `.mmd` export.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```
