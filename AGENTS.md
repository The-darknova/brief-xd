# brief-xd - Agent Instructions

`brief-xd` is a standalone Bun/TypeScript CLI and local server that compiles declarative JSON/YAML report specs into 100% self-contained, interactive single-file HTML reports (tables, matrices, charts, dependency graphs, KPIs, and evidence drawers).

This file is the **cross-tool source of truth**. Tool-specific bridges (`GEMINI.md`, `CLAUDE.md`) stay thin and must not duplicate rules.

## Repository Map

| Path | Purpose |
| :--- | :--- |
| `src/schema/` | Zod schema definitions for `ReportSpec` |
| `src/compiler/` | JSON/YAML parser and self-contained HTML compiler |
| `src/runtime/` | Browser-side interactive report runtime and Editorial Analytical CSS |
| `src/server/` | Bun HTTP + WebSocket live-reload and optional `poll`/`reply` server |
| `src/cli/` | `brief-xd` CLI entrypoint |
| `examples/` | Sample JSON/YAML report specs |
| `tests/` | Bun unit and integration tests |
| `docs/` | Architecture docs, ADRs (`docs/adr/`), and `ROADMAP.md` |
| `.agents/` | Project-local agent rules and skills |
| `.no-mistakes.yaml` | Quality, review, lint, and test gate configuration |
| `Makefile` | Unified task runner entrypoints |

## Commands

```bash
make build    # Bundle browser runtime and compile CLI artifacts
make check    # Run typecheck and tests
make test     # Run bun test suite
make lint     # Run tsc --noEmit
```

## Conventions

- Always use `bun` (not `npm`/`node`) for running scripts, building, and testing.
- Keep compiled HTML output 100% self-contained (zero external CDN requirements).
- Keep `docs/` updated when architecture or public interfaces change.
- Record significant architectural decisions as ADRs in `docs/adr/`.
- Never commit secrets or `.env` files.
