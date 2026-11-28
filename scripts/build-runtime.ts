import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(import.meta.path), "..");
const distDir = resolve(root, "dist");
mkdirSync(distDir, { recursive: true });

// 1. Browser runtime (self-contained IIFE)
const runtimeBuild = await Bun.build({
  entrypoints: [resolve(root, "src/runtime/index.ts")],
  outdir: distDir,
  naming: "runtime.js",
  target: "browser",
  format: "iife",
  minify: true,
  sourcemap: "none",
});

if (!runtimeBuild.success) {
  console.error("Failed to bundle browser runtime:");
  for (const log of runtimeBuild.logs) console.error(log);
  process.exit(1);
}

copyFileSync(resolve(root, "src/runtime/styles.css"), resolve(distDir, "runtime.css"));

// 2. Node-compatible CLI bundle (for npx / npm install -g)
const cliBuild = await Bun.build({
  entrypoints: [resolve(root, "bin/brief-xd.ts")],
  outdir: distDir,
  naming: "cli.js",
  target: "node",
  format: "esm",
  external: ["ws"],
  minify: true,
  sourcemap: "none",
});

if (!cliBuild.success) {
  console.error("Failed to bundle Node CLI:");
  for (const log of cliBuild.logs) console.error(log);
  process.exit(1);
}

chmodSync(resolve(distDir, "cli.js"), 0o755);
console.log("Built dist/runtime.js, dist/runtime.css, and dist/cli.js");
