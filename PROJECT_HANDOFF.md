# Lineage Studio v2 — Project Handoff & Architecture Summary

This document summarizes everything built so far in **Lineage Studio v2** so you can seamlessly continue development on another device.

---

## 1. Repository & Hosting Info

- **GitHub Repository:** `https://github.com/HarshilSevak63/lineage-studio-v2`
- **Live GitHub Pages URL (when repo is Public):** `https://harshilsevak63.github.io/lineage-studio-v2/`
- **Branches:**
  - `main` — production branch; merging PRs or pushing to `main` triggers GitHub Pages deployment via `.github/workflows/deploy.yml`.
  - `development` — active working branch for changes and PRs into `main`.
- **Current Git Status (at handoff):** On `development` (HEAD `a50d548`) with PostgreSQL support, headerless CSV parsing, bridge Private Network Access headers, and `.gitignore` cleanup applied.

---

## 2. Tech Stack

- **Frontend:** React 19, TypeScript 5.8, Vite 7, Tailwind CSS v4
- **Graph Canvas:** `@xyflow/react` (React Flow v12)
- **State & Undo/Redo:** Zustand 5 + `zundo` (`Ctrl+Z` / `Ctrl+Shift+Z`)
- **Code Editor:** CodeMirror 6 (`@uiw/react-codemirror`, `@codemirror/lang-json`, `@codemirror/lang-yaml`, `@codemirror/lang-sql`)
- **YAML & Icons:** `js-yaml`, `lucide-react`
- **Testing:** Vitest (`src/**/*.test.ts`), Python `unittest` (`bridge/test_bridge.py`)
- **Optional Local Connector Bridge:** Python 3.12 stdlib HTTP server (`bridge/server.py`) with `pyodbc`, `snowflake-connector-python`, `psycopg2-binary`, `sqlglot`, `requests`

---

## 3. Implemented Features

### A. Visual Graph & Atlan-Style Cards
- **Dual Theme:** **Obsidian Carbon** (dark) & **Warm Alabaster Paper** (light) with `Plus Jakarta Sans` + `JetBrains Mono`.
- **Atlan-Style Table Cards (`src/components/canvas/TableNode.tsx`):**
  - Floating top-right pill with interactive layer color dot picker, layer label, column count (`Nc`), and diff badge (`+NEW` / `-DEL` / `~MOD`).
  - Header showing uppercase asset type (`TABLE`, `VIEW`, `INCREMENTAL`, `PIPELINE`), platform badge (`SSMS`, `SNOWFLAKE`, `DATABRICKS`, `ADF`, `dbt`, `POSTGRES`), bold table name, verified/info popover trigger, `schema / table` subtitle, and `#tags`.
  - Header-aligned **`−` / `+` side tabs** on left and right card edges to collapse/expand upstream and downstream branches per table (`toggleBranchSide`).
- **3-Stage Column Disclosure (`collapsed` → `keys` → `all`):**
  1. **Collapsed (default):** Compact card with `view columns ▾` footer. Hidden column `<Handle>`s remain mounted cleanly so all lineage edges stay connected and visible.
  2. **PK / FK Only:** Clicking `view columns ▾` reveals only `PK` and `FK` columns (`getKeyColumns`) with **`+N more columns ▾`** and **`hide ▴`** controls (falls through directly to all columns if a table has no `PK`/`FK` columns).
  3. **All Columns:** Clicking `+N more columns ▾` (or bottom-left **All Cols / Collapse Cols** button) shows all columns and automatically reflows lower cards via `autoLayout` without vertical overlap or polluting Zundo undo history.
  - Searching or clicking a column automatically reveals matching/traced columns even inside collapsed cards, and `useUpdateNodeInternals` keeps React Flow handles aligned.
- **Interactive Edges & Minimap:**
  - `LineageEdgePath`: smooth Bezier curves, right-gutter routing for same-column/backward FK arcs, dashed inferred links, and hover transformation tooltip.
  - `DetailedMinimap`: 2× DPR corner minimap synced with `nodeColModes`, hidden layers/nodes, and click/drag viewport panning.

### B. Exploration, Editing & Analysis
- **Progressive Layer Reveal (`Step Layers`):** Step through DAG tiers one layer at a time (`+ Next Layer`, `Reset`, `Show All`).
- **Impact Analysis & Traversal (`DetailsDrawer`, `traversal.ts`):** Upstream/downstream BFS highlighting with configurable hop depth (`All`, `1`, `2`, `3`), blast-radius summary (`Tables`, `Columns`, `Outputs`), and clickable endpoint chips.
- **Visual Edit Mode:** Add tables, add/delete columns inline, drag column `●` ports to connect edges, and delete selected elements with full Undo/Redo.
- **Diff Mode:** Compare current diagram against any baseline JSON/YAML or preset (`+NEW`, `-DEL`, `~MOD` highlights).
- **Command Palette (`Ctrl+K`) & Code Workbench (`SourceWorkbench`):** Syntax-highlighted JSON/YAML editor, `Ctrl+Enter` apply, `+ Add Files` multi-file drop/upload, and `localStorage` autosave (`lineage_studio_draft_v1`).
- **Exports & Sharing:** Vector `.svg`, 2× `.png`, Mermaid `flowchart LR` (`.mmd` preview modal), and deflate-compressed `#d=` shareable URLs.

### C. Multi-Platform Parsers & Connectors
- **SQL & dbt Parsers (`src/core/parsers/`):**
  - `sqlParser.ts`: `CREATE TABLE`, `CREATE VIEW ... AS SELECT`, `INSERT INTO ... SELECT`, CTEs (`WITH`), and dbt Jinja (`{{ ref() }}`, `{{ source() }}`, `{{ config() }}`).
  - `dbtSchemaParser.ts` & `dbtManifestParser.ts`: Parses dbt `schema.yml` and `manifest.json`.
  - `dbtAutoLinker.ts`: Classifies dbt folder layers (`source`, `staging`, `intermediate`, `core`, `finance`, `marketing`, `mart`, `final`) and infers cross-layer column links (`Link dbt`).
- **Static Extractors — Zero Backend (`ConnectModal.tsx` → `Static Extractors (No Backend)`):**
  - `platformExtractParser.ts`: Copyable read-only metadata queries for **SQL Server (SSMS)**, **Snowflake**, and **PostgreSQL** + CSV/TSV/JSON catalog parser (including **headerless** CSV/TSV exports such as SSMS default grid copy).
  - `adfParser.ts`: Parses **Azure Data Factory** single pipeline JSON, `{ pipelines, datasets }` bundles, and ARM templates (`Microsoft.DataFactory/...`), supporting **Replace Current** and **+ Add to End-to-End** cross-platform merging via Import / Code Workbench.
- **Local Python Connector Bridge (`bridge/`):**
  - `server.py` + `extractors.py` + `sql_ast_lineage.py`: Local HTTP bridge (`http://localhost:8787`, with `Access-Control-Allow-Private-Network: true` for HTTPS/GitHub Pages → localhost requests) for live metadata extraction from **SSMS** (`pyodbc`), **Snowflake** (`snowflake-connector-python`, treating `schema='all'` as unfiltered), and **PostgreSQL** (`psycopg2`), using `sqlglot` for SQL AST column lineage (backend also retains Databricks & ADF extractors).

---

## 4. Directory & File Map

```text
lineage-studio-v2/
├── .github/workflows/deploy.yml       # PR checks + GitHub Pages deploy on main
├── .gitignore
├── index.html                         # Root HTML + Google Fonts
├── package.json                       # Scripts & npm dependencies
├── tsconfig.json
├── vite.config.ts                     # Base './', Tailwind, manualChunks (reactflow/codemirror/vendor)
├── bridge/
│   ├── server.py                      # Local HTTP connector bridge (port 8787)
│   ├── extractors.py                  # SSMS, Snowflake, Databricks, ADF live extractors
│   ├── sql_ast_lineage.py             # sqlglot column lineage extractor
│   ├── requirements.txt               # pyodbc, snowflake-connector-python, sqlglot, requests
│   └── test_bridge.py                 # Python unit tests (mocked connectors + sqlglot)
└── src/
    ├── App.tsx, main.tsx, index.css
    ├── store/
    │   ├── useLineageStore.ts         # Zustand + Zundo store (model, col modes, branches, diff, progressive)
    │   └── useLineageStore.test.ts    # Store, Undo/Redo, progressive, 3-stage col mode & branch tests
    ├── core/
    │   ├── index.ts, types.ts, layers.ts, presets.ts, smoke.test.ts
    │   ├── layout/autoLayout.ts       # Domain-tier DAG layout & 3-stage height estimation
    │   ├── graph/
    │   │   ├── traversal.ts           # Highlighting, hop-bounded BFS, impact, structural diff
    │   │   └── engine.test.ts         # Layout, traversal, diff, SVG/Mermaid/share tests
    │   ├── export/
    │   │   ├── browserExport.ts, exportMermaid.ts, exportSvg.ts, shareCodec.ts
    │   └── parsers/
    │       ├── normalizeModel.ts, helpers.ts
    │       ├── sqlParser.ts, dbtAutoLinker.ts, dbtManifestParser.ts, dbtSchemaParser.ts
    │       ├── adfParser.ts, platformExtractParser.ts
    │       ├── parsers.test.ts, platformParsers.test.ts
    └── components/
        ├── canvas/
        │   ├── LineageCanvas.tsx      # React Flow canvas, HUDs, All Cols & Step Layers controls
        │   ├── TableNode.tsx          # Atlan-style card, 3-stage cols, side -/+ tabs, hidden handles
        │   ├── LineageEdge.tsx        # Custom Bezier/gutter edges & hover pill
        │   └── DetailedMinimap.tsx    # 2x DPR minimap synced with nodeColModes
        ├── drawer/DetailsDrawer.tsx   # Table, column, edge & impact inspector
        ├── editor/SourceWorkbench.tsx # CodeMirror 6 JSON/YAML workbench
        ├── layout/
        │   ├── Topbar.tsx             # Presets, search, Focus, Step Layers, Connect, Import, Export, Edit
        │   └── CommandPalette.tsx     # Ctrl+K quick actions
        └── modals/
            ├── ConnectModal.tsx       # Static Extractors + Local Python Bridge UI
            └── Modals.tsx             # Import, Diff, Add Table, Mermaid export modals
```

---

## 5. Setup on a New Device

### Prerequisites
- **Node.js** `22+` (with `npm`)
- **Git**
- *(Optional, only for live DB bridge)* **Python 3.12+**

### Clone & Run Frontend
```bash
git clone https://github.com/HarshilSevak63/lineage-studio-v2.git
cd lineage-studio-v2
git checkout development
npm install
npm run dev
```

### Verification Commands
```bash
npm run typecheck   # TypeScript check (tsc --noEmit)
npm test            # Vitest suite (5 files / 20 tests)
npm run build       # Production Vite bundle -> dist/
```

### Optional: Run Local Python Bridge
```bash
cd bridge
pip install -r requirements.txt
python server.py
# Unit tests:
python -m unittest discover -s bridge -v
```

---

## 6. CI/CD & GitHub Settings Notes

- **Workflow (`.github/workflows/deploy.yml`):**
  - Uses Node 24–native actions (`checkout@v6`, `setup-node@v6`, `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`).
  - **On PR targeting `main`:** Runs `npm run typecheck`, `npm test`, and `npm run build` checks (Pages deploy steps are skipped via `if: github.event_name != 'pull_request'`).
  - **On merge/push to `main`:** Builds and deploys `dist/` to `github-pages`.
- **GitHub Pages Plan Constraint:** On a **Free** GitHub account, GitHub Pages requires the repository to be **Public** (switching to Private disables Pages; if you need a private repo at \$0 hosting, use Cloudflare Pages / Vercel / Netlify with `npm run build` → `dist`).
- **PR Approval Ruleset on `main`:** If configuring a branch ruleset requiring 1 PR approval on `main` for a solo repo, include **Repository admin** in the **Bypass list** (GitHub prevents PR authors from approving their own PRs).
- **Optional Cleanup:** Completed — `__pycache__/`, `*.pyc`, and `*.tsbuildinfo` are in `.gitignore`, and `bridge/__pycache__/*.pyc` and `tsconfig.tsbuildinfo` have been untracked from git.
