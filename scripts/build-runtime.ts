import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(import.meta.path), "..");
const distDir = resolve(root, "dist");
mkdirSync(distDir, { recursive: true });

const result = await Bun.build({
  entrypoints: [resolve(root, "src/runtime/index.ts")],
  outdir: distDir,
  naming: "runtime.js",
  target: "browser",
  format: "iife",
  minify: true,
  sourcemap: "none",
});

if (!result.success) {
  console.error("Failed to bundle browser runtime:");
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

copyFileSync(resolve(root, "src/runtime/styles.css"), resolve(distDir, "runtime.css"));
console.log("Built dist/runtime.js and dist/runtime.css");
