# brief-xd

Standalone Bun/TypeScript CLI and local server that compiles declarative JSON/YAML report specs into **100% self-contained, interactive single-file HTML reports**.

Built for AI agent analytical reports: security audits, benchmarks, incident postmortems, SOC/threat hunts, and multi-dimensional comparisons.

## Features

- **Declarative JSON/YAML Input**: Schema-validated with Zod (`brief-xd validate`, `brief-xd schema`).
- **100% Self-Contained Output**: All JS, CSS, ECharts, and data are bundled inline into a single offline-capable `.html` file (`brief-xd build`).
- **Interactive Widgets**:
  - **KPI Cards**: Headline values, deltas, status badges, SVG sparklines.
  - **Data Tables**: Sorting, global search, per-column filters, column visibility toggle, pagination, CSV/JSON export.
  - **Matrices**: Risk/impact heatmaps, comparison matrices, pass/fail scorecards with cell drill-down.
  - **Charts**: Bar, line, area, scatter, pie, and donut charts (ECharts) with zoom and theme sync.
  - **Graphs**: Interactive force, DAG, and circular node-edge topology graphs.
  - **Evidence Drawers**: Collapsible raw logs, diffs, JSON payloads, and citations.
- **Editorial Analytical Chrome**: Sticky TOC sidebar, section tabs, global search, light/dark toggle, and print-to-PDF CSS.
- **Viewer-First + Optional Feedback**: Live reload on spec edits, plus an optional `Flag / Ask` drawer (`brief-xd poll` / `brief-xd reply`).

## Install & Quick Start

Run directly from GitHub with `npx` (requires Node.js >= 18):

```bash
npx -y github:<your-user>/brief-xd examples/security-audit.yaml
```

Or install globally + add the agent skill:

```bash
npm install -g github:<your-user>/brief-xd
npx skills add <your-user>/brief-xd --skill brief-xd
```

### Local Development (Bun)

```bash
bun install
make build
make check
```

```bash
brief-xd validate examples/security-audit.yaml
brief-xd build examples/security-audit.yaml --out /tmp/report.html
brief-xd examples/security-audit.yaml
```
