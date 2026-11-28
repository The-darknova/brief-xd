# brief-xd

Standalone Bun/TypeScript CLI and local server that compiles declarative JSON and YAML report specs into **100% self-contained, interactive single-file HTML reports**.

## Purpose

AI agents frequently produce dense analytical outputs: security audits, performance benchmarks, incident postmortems, SOC/threat hunts, and multi-dimensional comparisons. Plain Markdown is poorly suited for exploring large tables, filtering findings, zooming into time-series charts, inspecting dependency graphs, or collapsing raw logs.

`brief-xd` bridges that gap:
- **Declarative & Schema-Validated**: Agents author a structured JSON or YAML `ReportSpec` validated against a strict Zod schema before rendering.
- **100% Self-Contained & Offline**: All JavaScript, Editorial Analytical CSS, ECharts, and report data are bundled inline into a single `.html` file with zero external CDN dependencies. Share it anywhere and open it offline.
- **Interactive Analytical Widgets**:
  - **KPIs (`kpis`)**: Headline metrics, deltas, trend arrows, semantic status badges, and inline SVG sparklines.
  - **Data Tables (`table`)**: Client-side sorting, global search, per-column filters, column visibility toggles, pagination, and CSV/JSON export.
  - **Matrices (`matrix`)**: Heatmaps, comparison grids, and pass/fail scorecards with clickable cell drill-down.
  - **Charts (`chart`)**: Bar, line, area, scatter, pie, and donut charts powered by ECharts with zoom and light/dark theme sync.
  - **Graphs (`graph`)**: Interactive force, DAG, and circular node-edge topology graphs with node click inspection.
  - **Evidence Drawers (`evidence`)**: Collapsible drawers for raw logs, code snippets, diffs, JSON payloads, and citations.
  - **Prose & Callouts (`prose`)**: Markdown-lite narrative blocks and semantic callouts (`info`, `warn`, `danger`, `success`).
- **Editorial Analytical Chrome**: Sticky table-of-contents sidebar, section tabs, global search, light/dark theme toggle, and print-to-PDF CSS.
- **Live Reload & Optional Feedback**: Watch spec files for instant WebSocket live reload, with an optional `Flag / Ask` browser drawer (`brief-xd poll` / `brief-xd reply`).

## Installation

### Option 1: Run directly with `npx` (Node.js >= 18)

```bash
npx -y github:The-darknova/brief-xd examples/security-audit.yaml
```

### Option 2: Install globally (npm or Bun)

```bash
# Using npm (Node.js >= 18)
npm install -g github:The-darknova/brief-xd

# Or using Bun
bun add -g github:The-darknova/brief-xd
```

To also install the `brief-xd` AI agent skill:

```bash
npx skills add The-darknova/brief-xd --skill brief-xd
```

### Option 3: Build from source (Local Development)

Requires [Bun](https://bun.sh/).

```bash
git clone https://github.com/The-darknova/brief-xd.git
cd brief-xd
bun install
make build
make check
```

To link `brief-xd` globally from your local checkout:

```bash
bun link
```

### Option 4: Ask your AI agent to install it

Paste this prompt into your AI coding agent (Antigravity, Claude Code, Codex, Cursor, etc.) to have it install `brief-xd` and its skill automatically:

```text
Install brief-xd globally and add its agent skill so you can generate interactive HTML reports for me:

1. Install the CLI globally using Bun (`bun add -g github:The-darknova/brief-xd`) or npm (`npm install -g github:The-darknova/brief-xd`).
2. Install the skill: `npx skills add The-darknova/brief-xd --skill brief-xd`.
3. Verify the installation by running `brief-xd --help` and `brief-xd schema`.
```

## Quick Start & CLI Usage

```bash
# Validate a report spec against the Zod schema
brief-xd validate examples/security-audit.yaml

# Start the local server, watch for changes, and open in the browser
brief-xd examples/security-audit.yaml

# Build a 100% self-contained offline HTML file
brief-xd build examples/security-audit.yaml --out /tmp/report.html

# Print the ReportSpec JSON Schema
brief-xd schema
```

### All Commands

| Command | Description |
| :--- | :--- |
| `brief-xd <spec> [--no-open]` | Validate spec, start background server, watch file, and open browser |
| `brief-xd build <spec> [--out file.html]` | Compile a standalone single-file HTML report |
| `brief-xd validate <spec>` | Validate JSON/YAML spec against `ReportSpecSchema` |
| `brief-xd schema` | Print the `ReportSpec` JSON Schema to stdout |
| `brief-xd poll <spec\|sessionId>` | Long-poll for `Flag / Ask` feedback submitted from the browser |
| `brief-xd reply <spec\|sessionId> --message M` | Send a reply to the browser session and trigger reload |
| `brief-xd end <spec\|sessionId>` | End an active report session |
| `brief-xd stop` | Stop the background `brief-xd` server |

## License

This project is licensed under the [MIT License](./LICENSE).
