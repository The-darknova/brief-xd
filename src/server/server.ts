import { existsSync, mkdirSync, readFileSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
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

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return (raw ? JSON.parse(raw) : {}) as T;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

export interface RunningBriefServer {
  server: Server;
  port: number;
  url: string;
  stop: () => void;
}

export async function startBriefServer(port = 0, exitOnStop = true): Promise<RunningBriefServer> {
  const sessions = new Map<string, SessionRecord>();
  const pathToSession = new Map<string, string>();
  const watchers = new Map<string, FSWatcher>();
  const wsClients = new Set<WebSocket>();
  const pollWaiters = new Map<string, Array<(payload: unknown) => void>>();

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let actualPort = port;

  const broadcastReload = () => {
    for (const ws of wsClients) {
      if (ws.readyState === ws.OPEN) {
        ws.send("reload");
      } else {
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
      // ignore watch failures
    }
  };

  const wakeWaiters = (sessionId: string) => {
    const session = sessions.get(sessionId);
    const waiters = pollWaiters.get(sessionId);
    if (!session || !waiters || waiters.length === 0) return;

    if (session.queue.length > 0) {
      const items = session.queue.splice(0, session.queue.length);
      const resolveAll = waiters.splice(0, waiters.length);
      for (const resolveFn of resolveAll) {
        resolveFn({ ok: true, ended: false, feedback: items });
      }
    } else if (session.ended) {
      const resolveAll = waiters.splice(0, waiters.length);
      for (const resolveFn of resolveAll) {
        resolveFn({ ok: true, ended: true, feedback: [] });
      }
    }
  };

  let server: Server;
  let wss: WebSocketServer;

  const stop = (shouldExit = false) => {
    if (idleTimer) clearTimeout(idleTimer);
    for (const w of watchers.values()) w.close();
    watchers.clear();
    for (const ws of wsClients) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    wsClients.clear();
    wss.close();
    server.close();
    if (shouldExit) {
      clearServerState();
      process.exit(0);
    }
  };

  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stop(exitOnStop);
    }, 30 * 60 * 1000);
  };

  server = createServer(async (req, res) => {
    resetIdle();
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${actualPort}`);

    try {
      if (reqUrl.pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, sessions: sessions.size });
      }

      if (reqUrl.pathname === "/api/sessions" && req.method === "POST") {
        const body = await readJsonBody<{ specPath?: string }>(req);
        if (!body.specPath) return sendJson(res, 400, { error: "specPath required" });
        const abs = resolve(body.specPath);
        const parsed = parseReportFile(abs);
        if (!parsed.ok) {
          return sendJson(res, 400, { error: "Invalid spec", details: parsed.errors });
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
        return sendJson(res, 200, {
          sessionId: id,
          url: `http://127.0.0.1:${actualPort}/report/${id}`,
        });
      }

      if (reqUrl.pathname.startsWith("/report/")) {
        const id = reqUrl.pathname.slice("/report/".length);
        const session = sessions.get(id);
        if (!session) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          return res.end("Session not found");
        }
        const parsed = parseReportFile(session.specPath);
        if (!parsed.ok) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(`<html><body><h1>Spec validation error</h1><pre>${parsed.errors.join("\n")}</pre></body></html>`);
        }
        const html = buildReportHtml(parsed.spec, { liveReload: true, sessionId: id });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }

      if (reqUrl.pathname === "/api/feedback" && req.method === "POST") {
        const body = await readJsonBody<{
          sessionId?: string;
          prompt?: string;
          flagged?: Array<{ kind: string; label: string; context?: unknown }>;
        }>(req);
        const session = body.sessionId ? sessions.get(body.sessionId) : undefined;
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        session.queue.push({
          prompt: body.prompt ?? "",
          flagged: body.flagged ?? [],
          timestamp: new Date().toISOString(),
        });
        wakeWaiters(session.id);
        return sendJson(res, 200, { ok: true });
      }

      if (reqUrl.pathname === "/api/poll") {
        const idOrPath = reqUrl.searchParams.get("sessionId") ?? "";
        const id = sessions.has(idOrPath) ? idOrPath : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return sendJson(res, 404, { error: "Session not found" });

        if (session.queue.length > 0) {
          const items = session.queue.splice(0, session.queue.length);
          return sendJson(res, 200, { ok: true, ended: false, feedback: items });
        }
        if (session.ended) {
          return sendJson(res, 200, { ok: true, ended: true, feedback: [] });
        }

        const payload = await new Promise<unknown>((resolveFn) => {
          const list = pollWaiters.get(session.id) ?? [];
          list.push(resolveFn);
          pollWaiters.set(session.id, list);
        });
        return sendJson(res, 200, payload);
      }

      if (reqUrl.pathname === "/api/reply" && req.method === "POST") {
        const body = await readJsonBody<{ sessionId?: string; message?: string }>(req);
        const idOrPath = body.sessionId ?? "";
        const id = sessions.has(idOrPath) ? idOrPath : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        session.lastReply = body.message ?? "";
        broadcastReload();
        return sendJson(res, 200, { ok: true });
      }

      if (reqUrl.pathname === "/api/end" && req.method === "POST") {
        const body = await readJsonBody<{ sessionId?: string }>(req);
        const idOrPath = body.sessionId ?? "";
        const id = sessions.has(idOrPath) ? idOrPath : pathToSession.get(resolve(idOrPath));
        const session = id ? sessions.get(id) : undefined;
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        session.ended = true;
        wakeWaiters(session.id);
        return sendJson(res, 200, { ok: true });
      }

      if (reqUrl.pathname === "/api/stop" && req.method === "POST") {
        sendJson(res, 200, { ok: true });
        setTimeout(() => stop(exitOnStop), 50);
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: msg });
    }
  });

  wss = new WebSocketServer({ noServer: true });
  wss.on("connection", (ws) => {
    wsClients.add(ws);
    ws.on("close", () => wsClients.delete(ws));
  });

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${actualPort}`);
    if (reqUrl.pathname === "/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  await new Promise<void>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        actualPort = addr.port;
      }
      resolveListen();
    });
  });

  resetIdle();
  return {
    server,
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    stop: () => stop(false),
  };
}
