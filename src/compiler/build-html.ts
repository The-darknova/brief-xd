import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReportSpec } from "../schema/report.ts";

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

function resolveDistDir(): string {
  // Resolve relative to package root (works from src/, dist/, or bin/)
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    here,
    resolve(here, "../../dist"),
    resolve(here, "../dist"),
    resolve(process.cwd(), "dist"),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, "runtime.js")) && existsSync(resolve(dir, "runtime.css"))) {
      return dir;
    }
  }
  throw new Error(
    "Missing bundled runtime assets (dist/runtime.js, dist/runtime.css). Run `bun run build` first.",
  );
}

export interface BuildHtmlOptions {
  liveReload?: boolean;
  sessionId?: string;
}

/**
 * Compile a validated ReportSpec into a 100% self-contained single-file HTML report.
 */
export function buildReportHtml(spec: ReportSpec, options: BuildHtmlOptions = {}): string {
  const distDir = resolveDistDir();
  const runtimeJs = readFileSync(resolve(distDir, "runtime.js"), "utf8");
  const runtimeCss = readFileSync(resolve(distDir, "runtime.css"), "utf8");

  const themeAttr = spec.theme === "light" || spec.theme === "dark" ? spec.theme : "light";
  const metaJson = safeJsonForScript({
    liveReload: Boolean(options.liveReload),
    sessionId: options.sessionId ?? null,
    defaultTheme: spec.theme ?? "auto",
  });

  return `<!DOCTYPE html>
<html lang="en" data-theme="${themeAttr}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="generator" content="brief-xd" />
  <title>${escapeHtml(spec.title)}</title>
  <style>${runtimeCss}</style>
</head>
<body>
  <div id="brief-xd-root"></div>
  <script id="brief-xd-data" type="application/json">${safeJsonForScript(spec)}</script>
  <script id="brief-xd-config" type="application/json">${metaJson}</script>
  <script>${runtimeJs}</script>
</body>
</html>
`;
}
