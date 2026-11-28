import { existsSync, mkdirSync, readFileSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { buildReportHtml } from "../compiler/build-html.ts";
import { parseReportFile } from "../compiler/parse.ts";

export interface FeedbackEntry {
  prompt: string;
  flagged: Array<{ kind: string; label: string; context?: unknown }>;
  timestamp: string;
}

export interface SessionRecord {
  id: string;
  specPath: string;
  title: string;
  queue: FeedbackEntry[];
  ended: boolean;
  lastReply?: string;
}

export interface ServerState {
  pid: number;
  port: number;
  url: string;
}

const STATE_DIR = resolve(homedir(), ".brief-xd");
const STATE_FILE = resolve(STATE_DIR, "server.json");

export function readServerState(): ServerState | null {
  try {
    if (!existsSync(STATE_FILE)) return null;
    return JSON.parse(readFileSync(STATE_FILE, "utf8")) as ServerState;
  } catch {
    return null;
  }
}

export function writeServerState(state: ServerState): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function clearServerState(): void {
  try {
    if (existsSync(STATE_FILE)) unlinkSync(STATE_FILE);
  } catch {
    // ignore
  }
}

export async function isServerAlive(state: ServerState | null): Promise<boolean> {
  if (!state) return false;
  try {
    const res = await fetch(`${state.url}/api/health`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

export function createBriefServer(port = 0) {
  const sessions = new Map<string, SessionRecord>();
  const pathToSession = new Map<string, string>();
  const watchers = new Map<string, FSWatcher>();
  const wsClients = new Set<{ send: (msg: string) => void }>();
  const pollWaiters = new Map<string, Array<(payload: unknown) => void>>();

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      shutdown();
    }, 30 * 60 * 1000);
  };

  const broadcastReload = () => {
    for (const ws of wsClients) {
      try {
        ws.send("reload");
      } catch {
        wsClients.delete(ws);
      }
    }
  };

  const ensureWatch = (specPath: string) => {
    if (watchers.has(specPath)) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    try {
      const w = watch(specPath, () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => {
          broadcastReload();
        }, 120);
      });
      watchers.set(specPath, w);
    } catch {
      // ignore watch failures on non-existent or unsupported filesystems
    }
  };

  const wakeWaiters = (sessionId: string) => {
    const session = sessions.get(sessionId);
    const waiters = pollWaiters.get(sessionId);
    if (!session || !waiters || waiters.length === 0) return;

    if (session.queue.length > 0) {
      const items = session.queue.splice(0, session.queue.length);
      const resolveAll = waiters.splice(0, waiters.length);
      for (const res of resolveAll) {
        res({ ok: true, ended: false, feedback: items });
      }
    } else if (session.ended) {
      const resolveAll = waiters.splice(0, waiters.length);
      for (const res of resolveAll) {
        res({ ok: true, ended: true, feedback: [] });
      }
    }
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(req, srv) {
      resetIdle();
      const url = new URL(req.url);

      if (url.pathname === "/ws") {
        if (srv.upgrade(req)) return undefined;
        return new Response("Upgrade failed", { status: 400 });
      }

      if (url.pathname === "/api/health") {
        return Response.json({ ok: true, sessions: sessions.size });
      }

      if (url.pathname === "/api/sessions" && req.method === "POST") {
        const body = (await req.json()) as { specPath?: string };
        if (!body.specPath) return Response.json({ error: "specPath required" }, { status: 400 });
        const abs = resolve(body.specPath);
        const parsed = parseReportFile(abs);
        if (!parsed.ok) {
          return Response.json({ error: "Invalid spec", details: parsed.errors }, { status: 400 });
        }

        let id = pathToSession.get(abs);
        if (!id) {
          id = `${basename(abs).replace(/[^a-zA-Z0-9_-]/g, "-")}-${Math.random().toString(36).slice(2, 7)}`;
          pathToSession.set(abs, id);
          sessions.set(id, {
            id,
            specPath: abs,
            title: parsed.spec.title,
            queue: [],
            ended: false,
          });
        } else {
          const existing = sessions.get(id)!;
          existing.title = parsed.spec.title;
          existing.ended = false;
        }
        ensureWatch(abs);
        return Response.json({
          sessionId: id,
          url: `http://127.0.0.1:${srv.port}/report/${id}`,
        });
      }

      if (url.pathname.startsWith("/report/")) {
        const id = url.pathname.slice("/report/".length);
        const session = sessions.get(id);
        if (!session) return new Response("Session not found", { status: 404 });
        const parsed = parseReportFile(session.specPath);
        if (!parsed.ok) {
          return new Response(
            `<html><body><h1>Spec validation error</h1><pre>${parsed.errors.join("\n")}</pre></body></html>`,
            { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
        const html = buildReportHtml(parsed.spec, { liveReload: true, sessionId: id });
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      if (url.pathname === "/api/feedback" && req.method === "POST") {
        const body = (await req.json()) as {
          sessionId?: string;
          prompt?: string;
          flagged?: Array<{ kind: string; label: string; context?: unknown }>;
        };
        const session = body.sessionId ? sessions.get(body.sessionId) : undefined;
        if (!session) return Response.json({ error: "Session not found" }, { status: 404 });
        session.queue.push({
          prompt: body.prompt ?? "",
          flagged: body.flagged ?? [],
          timestamp: new Date().toISOString(),
        });
        wakeWaiters(session.id);
        return Response.json({ ok: true });
      }

      if (url.pathname === "/api/poll") {
        const idOrPath = url.searchParams.get("sessionId") ?? "";
        const id = sessions.has(idOrPath)
          ? idOrPath
          : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return Response.json({ error: "Session not found" }, { status: 404 });

        if (session.queue.length > 0) {
          const items = session.queue.splice(0, session.queue.length);
          return Response.json({ ok: true, ended: false, feedback: items });
        }
        if (session.ended) {
          return Response.json({ ok: true, ended: true, feedback: [] });
        }

        const payload = await new Promise<unknown>((res) => {
          const list = pollWaiters.get(session.id) ?? [];
          list.push(res);
          pollWaiters.set(session.id, list);
        });
        return Response.json(payload);
      }

      if (url.pathname === "/api/reply" && req.method === "POST") {
        const body = (await req.json()) as { sessionId?: string; message?: string };
        const idOrPath = body.sessionId ?? "";
        const id = sessions.has(idOrPath) ? idOrPath : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return Response.json({ error: "Session not found" }, { status: 404 });
        session.lastReply = body.message ?? "";
        broadcastReload();
        return Response.json({ ok: true });
      }

      if (url.pathname === "/api/end" && req.method === "POST") {
        const body = (await req.json()) as { sessionId?: string };
        const idOrPath = body.sessionId ?? "";
        const id = sessions.has(idOrPath) ? idOrPath : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return Response.json({ error: "Session not found" }, { status: 404 });
        session.ended = true;
        wakeWaiters(session.id);
        return Response.json({ ok: true });
      }

      if (url.pathname === "/api/stop" && req.method === "POST") {
        setTimeout(shutdown, 50);
        return Response.json({ ok: true });
      }

      return new Response("Not found", { status: 404 });
    },
    websocket: {
      open(ws) {
        wsClients.add(ws);
      },
      close(ws) {
        wsClients.delete(ws);
      },
      message() {},
    },
  });

  function shutdown() {
    if (idleTimer) clearTimeout(idleTimer);
    for (const w of watchers.values()) w.close();
    watchers.clear();
    clearServerState();
    server.stop(true);
    process.exit(0);
  }

  resetIdle();
  return { server, shutdown };
}
