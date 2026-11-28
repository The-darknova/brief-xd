# ADR 0001: Initial Architecture for brief-xd

- **Status**: Accepted
- **Date**: 2026-11-28

## Context
AI agents frequently produce dense analytical reports (audits, benchmarks, incident postmortems, comparisons) in plain markdown. Plain markdown struggles with sortable/filterable tables, interactive matrices, zoomable charts, dependency graphs, and collapsible evidence. Unlike `lavish-axi` (which focuses on human-in-the-loop review and revision of HTML plans), `brief-xd` is built specifically for analytical reports.

## Decision
1. **Standalone Bun + TypeScript CLI & Server**: Zero runtime dependency on `lavish-axi`.
2. **Declarative JSON/YAML Spec -> Self-Contained HTML**: Agents author a structured `ReportSpec` validated by Zod. `brief-xd` compiles the spec together with a pre-bundled browser runtime (including ECharts) into a single offline-capable `.html` file.
3. **Viewer-First with Optional Feedback**: The local server supports live reload and an optional Flag/Ask drawer (`poll`/`reply`) without requiring multi-round revision markers.
4. **Editorial Analytical Theme**: Light/dark toggle, tabular numerals, high-contrast semantic colors, sticky TOC, global search, and print-to-PDF CSS.

## Consequences
- Generated HTML files are ~1 MB self-contained bundles due to inlined ECharts, trading ~1 MB of file size for 100% offline portability and zero CDN breakage.
- Schema validation catches malformed data before rendering.
