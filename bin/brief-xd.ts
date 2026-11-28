#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { buildReportHtml } from "../src/compiler/build-html.ts";
import { parseReportFile } from "../src/compiler/parse.ts";
import { ReportSpecSchema } from "../src/schema/report.ts";
import {
  clearServerState,
  isServerAlive,
  readServerState,
  startBriefServer,
  writeServerState,
} from "../src/server/server.ts";

const HELP = `brief-xd - Compile and serve interactive AI agent reports

Usage:
  brief-xd <spec.yaml|spec.json> [--no-open]   Validate, start server, open in browser
  brief-xd build <spec> [--out <file.html>]    Compile 100% self-contained single-file HTML
  brief-xd validate <spec>                     Validate JSON/YAML report spec against schema
  brief-xd schema                              Print ReportSpec JSON Schema
  brief-xd poll <spec|sessionId>               Long-poll for Flag/Ask feedback from browser
  brief-xd reply <spec|sessionId> --message M  Send agent reply & trigger browser reload
  brief-xd end <spec|sessionId>                End a report session
  brief-xd stop                                Stop the background brief-xd server
  brief-xd --help                              Show this help
`;

function openInBrowser(url: string): void {
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    const child = spawn(opener, [url], { stdio: "ignore", detached: true });
    child.unref();
  } catch {
    // ignore if headless
  }
}

async function ensureServerRunning(): Promise<string> {
  const existing = readServerState();
  if (await isServerAlive(existing)) {
    return existing!.url;
  }
  clearServerState();

  const selfPath = fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, [selfPath, "--serve-daemon"], {
    stdio: "ignore",
    detached: true,
  });
  child.unref();

  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const st = readServerState();
    if (await isServerAlive(st)) {
      return st!.url;
    }
  }
  throw new Error("Timed out waiting for brief-xd background server to start.");
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

const args = process.argv.slice(2);

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}

if (args[0] === "--serve-daemon") {
  const port = Number(getFlagValue(args, "--port") ?? 0);
  const srv = await startBriefServer(port, true);
  writeServerState({
    pid: process.pid,
    port: srv.port,
    url: srv.url,
  });
  process.on("SIGTERM", () => {
    clearServerState();
    process.exit(0);
  });
  process.on("SIGINT", () => {
    clearServerState();
    process.exit(0);
  });
  await new Promise(() => {});
}

const cmd = args[0]!;

if (cmd === "schema") {
  console.log(JSON.stringify(z.toJSONSchema(ReportSpecSchema), null, 2));
  process.exit(0);
}

if (cmd === "stop") {
  const st = readServerState();
  if (!(await isServerAlive(st))) {
    clearServerState();
    console.log("brief-xd server is not running.");
    process.exit(0);
  }
  await fetch(`${st!.url}/api/stop`, { method: "POST" });
  clearServerState();
  console.log("brief-xd server stopped.");
  process.exit(0);
}

if (cmd === "validate") {
  const file = args[1];
  if (!file) {
    console.error("Usage: brief-xd validate <spec.yaml|spec.json>");
    process.exit(1);
  }
  const parsed = parseReportFile(resolve(file));
  if (!parsed.ok) {
    console.error("Validation failed:");
    for (const e of parsed.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`Valid ReportSpec: "${parsed.spec.title}" (${parsed.spec.sections.length} sections)`);
  process.exit(0);
}

if (cmd === "build") {
  const file = args[1];
  if (!file) {
    console.error("Usage: brief-xd build <spec.yaml|spec.json> [--out <file.html>]");
    process.exit(1);
  }
  const abs = resolve(file);
  const parsed = parseReportFile(abs);
  if (!parsed.ok) {
    console.error("Validation failed:");
    for (const e of parsed.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  const outArg = getFlagValue(args, "--out");
  const outPath = resolve(outArg ?? abs.replace(new RegExp(`${extname(abs)}$`), ".html"));
  mkdirSync(dirname(outPath), { recursive: true });
  const html = buildReportHtml(parsed.spec, { liveReload: false });
  writeFileSync(outPath, html, "utf8");
  console.log(outPath);
  process.exit(0);
}

if (cmd === "poll") {
  const target = args[1];
  if (!target) {
    console.error("Usage: brief-xd poll <spec|sessionId>");
    process.exit(1);
  }
  const st = readServerState();
  if (!(await isServerAlive(st))) {
    console.error("brief-xd server is not running.");
    process.exit(1);
  }
  const res = await fetch(`${st!.url}/api/poll?sessionId=${encodeURIComponent(target)}`);
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  process.exit(res.ok ? 0 : 1);
}

if (cmd === "reply") {
  const target = args[1];
  const message = getFlagValue(args, "--message") ?? "";
  if (!target) {
    console.error("Usage: brief-xd reply <spec|sessionId> --message \"...\"");
    process.exit(1);
  }
  const st = readServerState();
  if (!(await isServerAlive(st))) {
    console.error("brief-xd server is not running.");
    process.exit(1);
  }
  const res = await fetch(`${st!.url}/api/reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: target, message }),
  });
  console.log(JSON.stringify(await res.json()));
  process.exit(res.ok ? 0 : 1);
}

if (cmd === "end") {
  const target = args[1];
  if (!target) {
    console.error("Usage: brief-xd end <spec|sessionId>");
    process.exit(1);
  }
  const st = readServerState();
  if (!(await isServerAlive(st))) {
    console.error("brief-xd server is not running.");
    process.exit(1);
  }
  const res = await fetch(`${st!.url}/api/end`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: target }),
  });
  console.log(JSON.stringify(await res.json()));
  process.exit(res.ok ? 0 : 1);
}

// Default: `brief-xd <spec>` or `brief-xd open <spec>`
const specArg = cmd === "open" ? args[1] : cmd;
if (!specArg) {
  console.error(HELP);
  process.exit(1);
}

const absSpec = resolve(specArg);
const parsed = parseReportFile(absSpec);
if (!parsed.ok) {
  console.error("Validation failed:");
  for (const e of parsed.errors) console.error(`  - ${e}`);
  process.exit(1);
}

const baseUrl = await ensureServerRunning();
const regRes = await fetch(`${baseUrl}/api/sessions`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ specPath: absSpec }),
});
const reg = (await regRes.json()) as { sessionId: string; url: string; error?: string };
if (!regRes.ok) {
  console.error(reg.error ?? "Failed to register session");
  process.exit(1);
}

console.log(`Report URL: ${reg.url}`);
console.log(`Session ID: ${reg.sessionId}`);
if (!args.includes("--no-open")) {
  openInBrowser(reg.url);
}
