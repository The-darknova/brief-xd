import { afterAll, describe, expect, it } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { buildReportHtml } from "../src/compiler/build-html.ts";
import { parseReportFile, parseReportString } from "../src/compiler/parse.ts";
import type { ReportSpec } from "../src/schema/report.ts";
import {
  startBriefServer,
  type ChatMessage,
  type ServerWsEvent,
  type SessionStateResponse,
  type SessionSummary,
} from "../src/server/server.ts";

// Ensure loopback test requests bypass any outbound HTTP proxy in sandboxed environments.
const existingNoProxy = (process.env.NO_PROXY ?? process.env.no_proxy ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
for (const host of ["127.0.0.1", "localhost"]) {
  if (!existingNoProxy.includes(host)) existingNoProxy.push(host);
}
process.env.NO_PROXY = existingNoProxy.join(",");
process.env.no_proxy = existingNoProxy.join(",");

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "brief-xd-test-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

interface WsCollector {
  ws: WebSocket;
  rawMessages: string[];
  events: ServerWsEvent[];
  waitForEvent: (predicate: (ev: ServerWsEvent) => boolean, timeoutMs?: number) => Promise<ServerWsEvent>;
  close: () => void;
}

async function connectWs(url: string): Promise<WsCollector> {
  const ws = new WebSocket(url);
  const rawMessages: string[] = [];
  const events: ServerWsEvent[] = [];
  const waiters: Array<{
    predicate: (ev: ServerWsEvent) => boolean;
    resolve: (ev: ServerWsEvent) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  await new Promise<void>((resolveOpen, rejectOpen) => {
    ws.once("open", () => resolveOpen());
    ws.once("error", (err) => rejectOpen(err));
  });

  ws.on("message", (data) => {
    const raw = data.toString();
    rawMessages.push(raw);
    try {
      const parsed = JSON.parse(raw) as ServerWsEvent;
      events.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i]!;
        if (w.predicate(parsed)) {
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(parsed);
        }
      }
    } catch {
      // non-JSON frame
    }
  });

  const waitForEvent = (predicate: (ev: ServerWsEvent) => boolean, timeoutMs = 3000): Promise<ServerWsEvent> => {
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolveFn, rejectFn) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === resolveFn);
        if (idx !== -1) waiters.splice(idx, 1);
        rejectFn(new Error(`Timed out waiting for WS event after ${timeoutMs}ms (received: ${JSON.stringify(events)})`));
      }, timeoutMs);
      waiters.push({ predicate, resolve: resolveFn, reject: rejectFn, timer });
    });
  };

  return {
    ws,
    rawMessages,
    events,
    waitForEvent,
    close: () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    },
  };
}

function makeSampleSpec(title: string, author = "Test Author"): ReportSpec {
  return {
    version: "1",
    title,
    theme: "auto",
    metadata: {
      author,
      status: "draft",
      tags: ["audit"],
    },
    sections: [
      {
        id: "overview",
        title: "Overview",
        blocks: [{ type: "prose", content: `Report content for ${title}` }],
      },
    ],
  };
}

async function runCli(
  cliArgs: string[],
  envOverrides: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const cliPath = resolve(import.meta.dir, "../bin/brief-xd.ts");
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, ["run", cliPath, ...cliArgs], {
      env: { ...process.env, ...envOverrides },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", rejectRun);
    child.on("close", (code) => {
      resolveRun({ code: code ?? 1, stdout, stderr });
    });
  });
}

describe("brief-xd schema & parser", () => {
  it("validates the example security-audit.yaml", () => {
    const res = parseReportFile(resolve(import.meta.dir, "../examples/security-audit.yaml"));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.spec.title).toBe("Cluster Security & Latency Audit");
      expect(res.spec.sections.length).toBe(4);
    }
  });

  it("rejects invalid report specs with field paths", () => {
    const res = parseReportString(JSON.stringify({ title: "", sections: [] }), "json");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.length).toBeGreaterThan(0);
    }
  });
});

describe("brief-xd self-contained HTML compiler", () => {
  it("builds offline single-file HTML with no external CDN links", () => {
    const parsed = parseReportFile(resolve(import.meta.dir, "../examples/security-audit.yaml"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const html = buildReportHtml(parsed.spec);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('id="brief-xd-data"');
    expect(html).not.toContain("https://cdn.jsdelivr.net");
    expect(html).not.toContain("https://unpkg.com");
  });

  it("escapes </script> sequences inside embedded JSON", () => {
    const parsed = parseReportString(
      JSON.stringify({
        title: "XSS Test",
        sections: [
          {
            id: "s1",
            title: "Section 1",
            blocks: [{ type: "prose", content: "</script><script>alert(1)</script>" }],
          },
        ],
      }),
      "json",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const html = buildReportHtml(parsed.spec);
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script>");
  });
});

describe("brief-xd server & feedback loop", () => {
  it("registers a session, serves HTML, and delivers feedback via poll", async () => {
    const srv = await startBriefServer(0, false);
    const baseUrl = srv.url;
    try {
      const specPath = resolve(import.meta.dir, "../examples/security-audit.yaml");
      const regRes = await fetch(`${baseUrl}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ specPath }),
      });
      expect(regRes.status).toBe(200);
      const reg = (await regRes.json()) as { sessionId: string; url: string };
      expect(reg.url).toContain(`/report/${reg.sessionId}`);

      const htmlRes = await fetch(reg.url);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("Cluster Security &amp; Latency Audit");

      // Favicon requests should not 404 in browser sessions
      const favRes = await fetch(`${baseUrl}/favicon.ico`);
      expect(favRes.status).toBe(204);

      // Queue feedback then poll
      const fbRes = await fetch(`${baseUrl}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: reg.sessionId,
          prompt: "Drill into SEC-104",
          flagged: [{ kind: "table-row", label: "SEC-104" }],
        }),
      });
      expect(fbRes.status).toBe(200);

      const pollRes = await fetch(`${baseUrl}/api/poll?sessionId=${encodeURIComponent(reg.sessionId)}`);
      expect(pollRes.status).toBe(200);
      const poll = (await pollRes.json()) as { ok: boolean; ended: boolean; feedback: Array<{ prompt: string }> };
      expect(poll.ok).toBe(true);
      expect(poll.ended).toBe(false);
      expect(poll.feedback[0]?.prompt).toBe("Drill into SEC-104");
    } finally {
      srv.stop();
    }
  });

  it("lists sessions via GET /api/sessions and serves state and fresh spec JSON", async () => {
    const dir = makeTempDir();
    const specPath = join(dir, "report.json");
    writeFileSync(specPath, JSON.stringify(makeSampleSpec("Initial Title", "Alice")), "utf8");

    const srv = await startBriefServer(0, false);
    try {
      const reg = srv.registerSession(specPath);

      const listRes = await fetch(`${srv.url}/api/sessions`);
      expect(listRes.status).toBe(200);
      const listData = (await listRes.json()) as { ok: boolean; sessions: SessionSummary[] };
      expect(listData.ok).toBe(true);
      expect(listData.sessions.length).toBe(1);

      const summary = listData.sessions[0]!;
      expect(summary.id).toBe(reg.sessionId);
      expect(summary.title).toBe("Initial Title");
      expect(summary.specPath).toBe(resolve(specPath));
      expect(summary.metadata).toEqual({ author: "Alice", status: "draft", tags: ["audit"] });
      expect(summary.status).toBe("active");
      expect(summary.agentListening).toBe(false);
      expect(summary.messageCount).toBe(0);
      expect(summary.pendingFeedbackCount).toBe(0);
      expect(typeof summary.updatedAt).toBe("string");

      const stateRes = await fetch(`${srv.url}/api/sessions/${encodeURIComponent(reg.sessionId)}/state`);
      expect(stateRes.status).toBe(200);
      const state = (await stateRes.json()) as SessionStateResponse;
      expect(state.id).toBe(reg.sessionId);
      expect(state.metadata).toEqual({ author: "Alice", status: "draft", tags: ["audit"] });
      expect(state.agentListening).toBe(false);
      expect(state.ended).toBe(false);
      expect(state.messages).toEqual([]);

      // Update file on disk and verify GET /api/sessions/:id/spec returns freshly parsed spec
      writeFileSync(specPath, JSON.stringify(makeSampleSpec("Updated Title", "Bob")), "utf8");
      const specRes = await fetch(`${srv.url}/api/sessions/${encodeURIComponent(reg.sessionId)}/spec`);
      expect(specRes.status).toBe(200);
      const freshSpec = (await specRes.json()) as ReportSpec;
      expect(freshSpec.title).toBe("Updated Title");
      expect(freshSpec.metadata?.author).toBe("Bob");

      // Unknown session returns 404
      const missingState = await fetch(`${srv.url}/api/sessions/does-not-exist/state`);
      expect(missingState.status).toBe(404);
      const missingSpec = await fetch(`${srv.url}/api/sessions/does-not-exist/spec`);
      expect(missingSpec.status).toBe(404);
    } finally {
      srv.stop();
    }
  });

  it("tracks ordered threaded messages and broadcasts typed WS events per session without reload", async () => {
    const dir = makeTempDir();
    const specA = join(dir, "spec-a.json");
    const specB = join(dir, "spec-b.json");
    writeFileSync(specA, JSON.stringify(makeSampleSpec("Session A")), "utf8");
    writeFileSync(specB, JSON.stringify(makeSampleSpec("Session B")), "utf8");

    const srv = await startBriefServer(0, false);
    const wsBase = srv.url.replace("http://", "ws://");
    let wsA: WsCollector | undefined;
    let wsB: WsCollector | undefined;

    try {
      const regA = srv.registerSession(specA);
      const regB = srv.registerSession(specB);

      wsA = await connectWs(`${wsBase}/ws?sessionId=${encodeURIComponent(regA.sessionId)}`);
      wsB = await connectWs(`${wsBase}/ws?sessionId=${encodeURIComponent(regB.sessionId)}`);

      // 1. User feedback on session A
      const fbRes = await fetch(`${srv.url}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: regA.sessionId,
          prompt: "Check latency spike",
          flagged: [{ kind: "chart-point", label: "p99 @ 12:00", context: { ms: 840 } }],
        }),
      });
      expect(fbRes.status).toBe(200);

      const userMsgEv = await wsA.waitForEvent(
        (ev) => ev.type === "message" && ev.message.role === "user",
      );
      expect(userMsgEv.type).toBe("message");
      if (userMsgEv.type === "message") {
        expect(userMsgEv.sessionId).toBe(regA.sessionId);
        expect(userMsgEv.message.content).toBe("Check latency spike");
        expect(userMsgEv.message.flagged).toEqual([
          { kind: "chart-point", label: "p99 @ 12:00", context: { ms: 840 } },
        ]);
        expect(typeof userMsgEv.message.timestamp).toBe("string");
      }

      // Check pendingFeedbackCount before polling
      const midList = (await (await fetch(`${srv.url}/api/sessions`)).json()) as { sessions: SessionSummary[] };
      const sumA = midList.sessions.find((s) => s.id === regA.sessionId)!;
      expect(sumA.messageCount).toBe(1);
      expect(sumA.pendingFeedbackCount).toBe(1);

      // 2. Agent reply on session A (must emit typed message event, never raw "reload")
      const replyRes = await fetch(`${srv.url}/api/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: regA.sessionId,
          message: "Investigated p99 spike: caused by GC pause.",
        }),
      });
      expect(replyRes.status).toBe(200);

      const agentMsgEv = await wsA.waitForEvent(
        (ev) => ev.type === "message" && ev.message.role === "agent",
      );
      if (agentMsgEv.type === "message") {
        expect(agentMsgEv.message.content).toBe("Investigated p99 spike: caused by GC pause.");
      }
      expect(wsA.rawMessages).not.toContain("reload");

      // 3. End session A -> appends system message & sets ended=true
      const endRes = await fetch(`${srv.url}/api/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: regA.sessionId }),
      });
      expect(endRes.status).toBe(200);

      const sysMsgEv = await wsA.waitForEvent(
        (ev) => ev.type === "message" && ev.message.role === "system",
      );
      expect(sysMsgEv.type).toBe("message");

      // Session B subscriber must not have received session A's events
      expect(wsB.events.length).toBe(0);

      // Verify full ordered state
      const state = (await (
        await fetch(`${srv.url}/api/sessions/${encodeURIComponent(regA.sessionId)}/state`)
      ).json()) as SessionStateResponse;
      expect(state.ended).toBe(true);
      expect(state.status).toBe("ended");
      expect(state.messages.map((m: ChatMessage) => m.role)).toEqual(["user", "agent", "system"]);
      expect(state.messages[0]?.flagged?.[0]?.label).toBe("p99 @ 12:00");
      expect(state.messages[1]?.content).toBe("Investigated p99 spike: caused by GC pause.");
    } finally {
      wsA?.close();
      wsB?.close();
      srv.stop();
    }
  });

  it("tracks agentListening presence on poll connect/disconnect and handles poll timeout", async () => {
    const dir = makeTempDir();
    const specPath = join(dir, "poll-presence.json");
    writeFileSync(specPath, JSON.stringify(makeSampleSpec("Poll Presence")), "utf8");

    const srv = await startBriefServer(0, false);
    const wsBase = srv.url.replace("http://", "ws://");
    let wsClient: WsCollector | undefined;

    try {
      const reg = srv.registerSession(specPath);
      wsClient = await connectWs(`${wsBase}/ws?sessionId=${encodeURIComponent(reg.sessionId)}`);

      // 1. Poll with timeout that expires cleanly
      const timeoutPollPromise = fetch(
        `${srv.url}/api/poll?sessionId=${encodeURIComponent(reg.sessionId)}&timeout=0.15`,
      );

      const listeningTrue = await wsClient.waitForEvent(
        (ev) => ev.type === "agent_status" && ev.listening === true,
      );
      expect(listeningTrue.type).toBe("agent_status");

      const duringState = (await (
        await fetch(`${srv.url}/api/sessions/${encodeURIComponent(reg.sessionId)}/state`)
      ).json()) as SessionStateResponse;
      expect(duringState.agentListening).toBe(true);

      const timeoutRes = await timeoutPollPromise;
      expect(timeoutRes.status).toBe(200);
      const timeoutData = (await timeoutRes.json()) as {
        ok: boolean;
        ended: boolean;
        feedback: unknown[];
        timedOut?: boolean;
      };
      expect(timeoutData.ok).toBe(true);
      expect(timeoutData.ended).toBe(false);
      expect(timeoutData.feedback).toEqual([]);
      expect(timeoutData.timedOut).toBe(true);

      const listeningFalse = await wsClient.waitForEvent(
        (ev) => ev.type === "agent_status" && ev.listening === false,
      );
      expect(listeningFalse.type).toBe("agent_status");

      // 2. Poll aborted by client disconnect resets agentListening and emits agent_status(false)
      wsClient.events.length = 0;
      const ac = new AbortController();
      const abortedPoll = fetch(
        `${srv.url}/api/poll?sessionId=${encodeURIComponent(reg.sessionId)}&timeout=10`,
        { signal: ac.signal },
      ).catch(() => null);

      await wsClient.waitForEvent((ev) => ev.type === "agent_status" && ev.listening === true);
      ac.abort();
      await abortedPoll;

      await wsClient.waitForEvent((ev) => ev.type === "agent_status" && ev.listening === false);

      const afterState = (await (
        await fetch(`${srv.url}/api/sessions/${encodeURIComponent(reg.sessionId)}/state`)
      ).json()) as SessionStateResponse;
      expect(afterState.agentListening).toBe(false);

      // Invalid timeout returns 400
      const badTimeout = await fetch(
        `${srv.url}/api/poll?sessionId=${encodeURIComponent(reg.sessionId)}&timeout=-1`,
      );
      expect(badTimeout.status).toBe(400);
    } finally {
      wsClient?.close();
      srv.stop();
    }
  });

  it("broadcasts typed spec_updated WS event and updates session metadata when spec file changes", async () => {
    const dir = makeTempDir();
    const specPath = join(dir, "watched.json");
    writeFileSync(specPath, JSON.stringify(makeSampleSpec("Before Watch", "Carol")), "utf8");

    const srv = await startBriefServer(0, false);
    const wsBase = srv.url.replace("http://", "ws://");
    let wsClient: WsCollector | undefined;

    try {
      const reg = srv.registerSession(specPath);
      wsClient = await connectWs(`${wsBase}/ws?sessionId=${encodeURIComponent(reg.sessionId)}`);

      // Modify spec on disk
      writeFileSync(specPath, JSON.stringify(makeSampleSpec("After Watch", "Dave")), "utf8");

      const updatedEv = await wsClient.waitForEvent((ev) => ev.type === "spec_updated", 4000);
      expect(updatedEv.type).toBe("spec_updated");
      if (updatedEv.type === "spec_updated") {
        expect(updatedEv.sessionId).toBe(reg.sessionId);
        expect(updatedEv.title).toBe("After Watch");
        expect(updatedEv.metadata.author).toBe("Dave");
      }

      const listData = (await (await fetch(`${srv.url}/api/sessions`)).json()) as {
        sessions: SessionSummary[];
      };
      expect(listData.sessions[0]?.title).toBe("After Watch");
      expect(listData.sessions[0]?.metadata.author).toBe("Dave");
    } finally {
      wsClient?.close();
      srv.stop();
    }
  });
});

describe("brief-xd CLI commands (serve, list, poll --timeout)", () => {
  it("runs foreground serve, queries sessions with list, and polls with --timeout", async () => {
    const fakeHome = makeTempDir();
    const specPath = resolve(import.meta.dir, "../examples/security-audit.yaml");
    const cliPath = resolve(import.meta.dir, "../bin/brief-xd.ts");

    const child = spawn(process.execPath, ["run", cliPath, "serve", "--port", "0", specPath], {
      env: { ...process.env, HOME: fakeHome },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });

    try {
      // Wait for serve to print Server URL and Session ID
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (stdout.includes("Server URL:") && stdout.includes("Session ID:")) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(stdout).toContain("Server URL:");
      expect(stdout).toContain("Session ID:");

      const urlMatch = stdout.match(/Server URL:\s*(http:\/\/\S+)/);
      const idMatch = stdout.match(/Session ID:\s*(\S+)/);
      expect(urlMatch).toBeTruthy();
      expect(idMatch).toBeTruthy();
      const serverUrl = urlMatch![1]!;
      const sessionId = idMatch![1]!;

      // Health endpoint should respond 200
      const health = await fetch(`${serverUrl}/api/health`);
      expect(health.status).toBe(200);

      // `brief-xd list` reads ~/.brief-xd/server.json in fakeHome
      const listRes = await runCli(["list"], { HOME: fakeHome });
      expect(listRes.code).toBe(0);
      expect(listRes.stdout).toContain(sessionId);
      expect(listRes.stdout).toContain("Cluster Security & Latency Audit");

      const listJsonRes = await runCli(["list", "--json"], { HOME: fakeHome });
      expect(listJsonRes.code).toBe(0);
      const parsedList = JSON.parse(listJsonRes.stdout) as { sessions: SessionSummary[] };
      expect(parsedList.sessions.length).toBe(1);
      expect(parsedList.sessions[0]?.id).toBe(sessionId);

      // `brief-xd poll <id> --timeout 0.1` times out cleanly
      const timeoutPoll = await runCli(["poll", sessionId, "--timeout", "0.1"], { HOME: fakeHome });
      expect(timeoutPoll.code).toBe(0);
      const timeoutPayload = JSON.parse(timeoutPoll.stdout) as {
        ok: boolean;
        feedback: unknown[];
        timedOut?: boolean;
      };
      expect(timeoutPayload.ok).toBe(true);
      expect(timeoutPayload.feedback).toEqual([]);
      expect(timeoutPayload.timedOut).toBe(true);

      // `brief-xd poll <id> --timeout 5` receives feedback when posted
      const pollPromise = runCli(["poll", sessionId, "--timeout", "5"], { HOME: fakeHome });
      // Wait briefly until server reflects agentListening = true
      const listenDeadline = Date.now() + 2000;
      while (Date.now() < listenDeadline) {
        const stRes = (await (
          await fetch(`${serverUrl}/api/sessions/${encodeURIComponent(sessionId)}/state`)
        ).json()) as SessionStateResponse;
        if (stRes.agentListening) break;
        await new Promise((r) => setTimeout(r, 30));
      }

      await fetch(`${serverUrl}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          prompt: "CLI poll verification",
          flagged: [{ kind: "kpi", label: "Critical Findings" }],
        }),
      });

      const pollResult = await pollPromise;
      expect(pollResult.code).toBe(0);
      const pollPayload = JSON.parse(pollResult.stdout) as {
        ok: boolean;
        feedback: Array<{ prompt: string }>;
      };
      expect(pollPayload.ok).toBe(true);
      expect(pollPayload.feedback[0]?.prompt).toBe("CLI poll verification");

      // `brief-xd stop` shuts down the foreground serve process cleanly
      const stopRes = await runCli(["stop"], { HOME: fakeHome });
      expect(stopRes.code).toBe(0);
    } finally {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
      await new Promise((r) => {
        if (child.exitCode !== null) return r(undefined);
        child.once("exit", () => r(undefined));
        setTimeout(() => r(undefined), 1000);
      });
      if (stderr) {
        // Keep stderr visible only if unexpected failure occurred
      }
    }
  });
});
