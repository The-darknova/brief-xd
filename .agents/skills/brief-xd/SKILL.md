---
name: brief-xd
description: Compile and serve interactive, self-contained HTML analytical reports (tables, matrices, charts, dependency graphs, KPIs, evidence drawers) from declarative JSON/YAML specs using the brief-xd CLI. Use when presenting audits, benchmarks, postmortems, SOC/threat reports, comparisons, or data-heavy findings that benefit from sorting, filtering, charts, and graphs.
---

# brief-xd Interactive Reports

Use `brief-xd` when an AI agent output is an **analytical report** (audits, benchmarks, incident postmortems, security scans, multi-dimensional comparisons, or data-heavy summaries) rather than a plan/design review (`lavish-axi`).

## 1. Workflow

1. **Inspect the schema** (if needed):
   ```bash
   brief-xd schema
   ```
2. **Author a declarative `.yaml` or `.json` spec** (e.g., `.brief-xd/<report-name>.yaml` in the current workspace).
3. **Validate & Launch**:
   ```bash
   brief-xd validate .brief-xd/<report-name>.yaml
   brief-xd .brief-xd/<report-name>.yaml
   ```
   - `brief-xd <spec>` validates the spec, starts the local background server, watches the spec file for live reload, and opens the report in the browser.
4. **Export a standalone offline HTML** (optional):
   ```bash
   brief-xd build .brief-xd/<report-name>.yaml --out <path.html>
   ```
   The generated `.html` file is 100% self-contained (all JS, CSS, ECharts, and data bundled inline) and works offline anywhere.
5. **Optional Flag / Ask Feedback Loop**:
   If you want to stay open for follow-up drill-downs from the browser's `Flag / Ask` drawer:
   ```bash
   brief-xd poll .brief-xd/<report-name>.yaml
   ```
   After updating the spec, run `brief-xd reply .brief-xd/<report-name>.yaml --message "Updated ..."` (file watch also triggers live reload automatically).

## 2. Available Block Types

- `kpis`: Headline metric cards with `value`, `unit`, `delta`, `trend` (`up|down|flat`), `status` (`good|warn|bad|neutral|info`), and `sparkline: number[]`.
- `table`: Sortable, searchable, column-toggleable, paginated data table with CSV/JSON export. Column types: `text`, `number`, `badge`, `date`, `link`, `code`, `percent`. Set `filterable: true` on key columns.
- `matrix`: `heatmap`, `comparison`, or `scorecard` grid with clickable cell drill-down (`detail`, `evidence`, `score`, `status`).
- `chart`: ECharts `bar`, `line`, `area`, `scatter`, `pie`, or `donut` with zoom, tooltips, and light/dark theme sync.
- `graph`: Interactive node-edge topology (`force`, `dag`, `circular`) with node click inspection.
- `evidence`: Collapsible drawers (`log`, `code`, `diff`, `json`, `citation`, `text`).
- `prose`: Markdown-lite narrative or callout (`info`, `warn`, `danger`, `success`).
