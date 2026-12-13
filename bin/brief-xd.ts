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
  type SessionSummary,
} from "../src/server/server.ts";

// Ensure local loopback requests to the brief-xd server never route through an outbound HTTP proxy.
function ensureLoopbackNoProxy(): void {
  const existing = process.env.NO_PROXY ?? process.env.no_proxy ?? "";
  const entries = existing
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const host of ["127.0.0.1", "localhost"]) {
    if (!entries.includes(host)) entries.push(host);
  }
  const merged = entries.join(",");
  process.env.NO_PROXY = merged;
  process.env.no_proxy = merged;
}

ensureLoopbackNoProxy();

const HELP = `brief-xd - Compile and serve interactive AI agent reports

Usage:
  brief-xd <spec.yaml|spec.json> [--no-open]            Validate, start server, open in browser
  brief-xd serve [--port <port>] [spec...]              Start foreground server and register specs
  brief-xd list [--json]                                List registered report sessions
  brief-xd build <spec> [--out <file.html>]             Compile 100% self-contained single-file HTML
  brief-xd validate <spec>                              Validate JSON/YAML report spec against schema
  brief-xd schema                                       Print ReportSpec JSON Schema
  brief-xd poll <spec|sessionId> [--timeout <sec>]      Long-poll for Flag/Ask feedback from browser
  brief-xd reply <spec|sessionId> --message M           Send agent reply & broadcast live message event
  brief-xd end <spec|sessionId>                         End a report session
  brief-xd stop                                         Stop the background brief-xd server
  brief-xd --help                                       Show this help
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
  const eqPrefix = `${flag}=`;
  const eqArg = args.find((a) => a.startsWith(eqPrefix));
  if (eqArg) return eqArg.slice(eqPrefix.length);
  return undefined;
}

interface ParsedCommandArgs {
  positional: string[];
  values: Record<string, string>;
  booleans: Set<string>;
}

function parseCommandArgs(
  rawArgs: string[],
  valueFlags: string[],
  booleanFlags: string[] = [],
): ParsedCommandArgs {
  const positional: string[] = [];
  const values: Record<string, string> = {};
  const booleans = new Set<string>();
  const valueSet = new Set(valueFlags);
  const booleanSet = new Set(booleanFlags);

  for (let i = 0; i < rawArgs.length; i++) {
    const token = rawArgs[i]!;
    if (booleanSet.has(token)) {
      booleans.add(token);
      continue;
    }
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      const flag = token.slice(0, eqIdx);
      if (valueSet.has(flag)) {
        values[flag] = token.slice(eqIdx + 1);
        continue;
      }
    }
    if (valueSet.has(token)) {
      const next = rawArgs[i + 1];
      if (next === undefined) {
        console.error(`Missing value for ${token}`);
        process.exit(1);
      }
      values[token] = next;
      i += 1;
      continue;
    }
    positional.push(token);
  }

  return { positional, values, booleans };
}

function parsePortValue(raw: string | undefined, fallback = 0): number {
  if (raw === undefined) return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid port: "${raw}". Must be an integer between 0 and 65535.`);
    process.exit(1);
  }
  return port;
}

async function resolveTargetServerUrl(values: Record<string, string>): Promise<string> {
  if (values["--url"]) {
    return values["--url"].replace(/\/+$/, "");
  }
  if (values["--port"] !== undefined) {
    const port = parsePortValue(values["--port"]);
    return `http://127.0.0.1:${port}`;
  }
  const st = readServerState();
  if (!(await isServerAlive(st))) {
    console.error("brief-xd server is not running.");
    process.exit(1);
  }
  return st!.url;
}

const args = process.argv.slice(2);

if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}

if (args[0] === "--serve-daemon") {
  const port = parsePortValue(getFlagValue(args, "--port"), 0);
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

if (cmd === "serve") {
  const { positional, values } = parseCommandArgs(args.slice(1), ["--port"]);
  const port = parsePortValue(values["--port"], 0);

  const absSpecs: string[] = [];
  for (const specArg of positional) {
    const abs = resolve(specArg);
    const parsed = parseReportFile(abs);
    if (!parsed.ok) {
      console.error(`Validation failed for ${specArg}:`);
      for (const e of parsed.errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    absSpecs.push(abs);
  }

  const srv = await startBriefServer(port, true, { idleTimeoutMs: 0 });
  writeServerState({
    pid: process.pid,
    port: srv.port,
    url: srv.url,
  });

  console.log(`Server URL: ${srv.url}`);
  for (const abs of absSpecs) {
    const reg = srv.registerSession(abs);
    console.log(`Report URL: ${reg.url}`);
    console.log(`Session ID: ${reg.sessionId}`);
  }

  const shutdown = () => {
    const current = readServerState();
    if (current?.pid === process.pid) {
      clearServerState();
    }
    srv.stop();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  await new Promise(() => {});
}

if (cmd === "list") {
  const { values, booleans } = parseCommandArgs(args.slice(1), ["--port", "--url"], ["--json"]);
  const baseUrl = await resolveTargetServerUrl(values);
  const res = await fetch(`${baseUrl}/api/sessions`);
  const data = (await res.json()) as { ok?: boolean; sessions?: SessionSummary[]; error?: string };
  if (!res.ok) {
    console.error(data.error ?? `Failed to list sessions (HTTP ${res.status})`);
    process.exit(1);
  }
  if (booleans.has("--json")) {
    console.log(JSON.stringify(data, null, 2));
    process.exit(0);
  }
  const sessions = data.sessions ?? [];
  if (sessions.length === 0) {
    console.log("No active sessions.");
    process.exit(0);
  }
  for (const s of sessions) {
    const presence = s.agentListening ? "listening" : "idle";
    console.log(
      `${s.id}\t${s.status}\t${presence}\tmsgs=${s.messageCount}\tpending=${s.pendingFeedbackCount}\t${s.title}\t${s.specPath}`,
    );
  }
  process.exit(0);
}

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
  const { positional, values } = parseCommandArgs(args.slice(1), ["--timeout", "--port", "--url"]);
  const target = positional[0];
  if (!target) {
    console.error("Usage: brief-xd poll <spec|sessionId> [--timeout <sec>]");
    process.exit(1);
  }

  let timeoutParam = "";
  if (values["--timeout"] !== undefined) {
    const sec = Number(values["--timeout"]);
    if (!Number.isFinite(sec) || sec < 0) {
      console.error(`Invalid timeout: "${values["--timeout"]}". Must be a non-negative number of seconds.`);
      process.exit(1);
    }
    timeoutParam = `&timeout=${encodeURIComponent(String(sec))}`;
  }

  const baseUrl = await resolveTargetServerUrl(values);
  const res = await fetch(`${baseUrl}/api/poll?sessionId=${encodeURIComponent(target)}${timeoutParam}`);
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  process.exit(res.ok ? 0 : 1);
}

if (cmd === "reply") {
  const { positional, values } = parseCommandArgs(args.slice(1), ["--message", "--port", "--url"]);
  const target = positional[0];
  const message = values["--message"] ?? "";
  if (!target) {
    console.error("Usage: brief-xd reply <spec|sessionId> --message \"...\"");
    process.exit(1);
  }
  const baseUrl = await resolveTargetServerUrl(values);
  const res = await fetch(`${baseUrl}/api/reply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: target, message }),
  });
  console.log(JSON.stringify(await res.json()));
  process.exit(res.ok ? 0 : 1);
}

if (cmd === "end") {
  const { positional, values } = parseCommandArgs(args.slice(1), ["--port", "--url"]);
  const target = positional[0];
  if (!target) {
    console.error("Usage: brief-xd end <spec|sessionId>");
    process.exit(1);
  }
  const baseUrl = await resolveTargetServerUrl(values);
  const res = await fetch(`${baseUrl}/api/end`, {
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
