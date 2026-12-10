import { existsSync, mkdirSync, readFileSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { buildReportHtml } from "../compiler/build-html.ts";
import { parseReportFile } from "../compiler/parse.ts";
import type { ReportSpec } from "../schema/report.ts";

export type ReportMetadata = NonNullable<ReportSpec["metadata"]>;

export interface FlaggedContext {
  kind: string;
  label: string;
  context?: unknown;
}

export interface FeedbackEntry {
  prompt: string;
  flagged: FlaggedContext[];
  timestamp: string;
}

export type ChatRole = "user" | "agent" | "system";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  flagged?: FlaggedContext[];
  timestamp: string;
}

export type SessionStatus = "active" | "ended";

export interface SessionRecord {
  id: string;
  specPath: string;
  title: string;
  metadata: ReportMetadata;
  status: SessionStatus;
  agentListening: boolean;
  queue: FeedbackEntry[];
  messages: ChatMessage[];
  ended: boolean;
  lastReply?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  specPath: string;
  metadata: ReportMetadata;
  status: SessionStatus;
  agentListening: boolean;
  messageCount: number;
  pendingFeedbackCount: number;
  updatedAt: string;
  ended: boolean;
}

export interface SessionStateResponse {
  ok: true;
  id: string;
  title: string;
  specPath: string;
  metadata: ReportMetadata;
  status: SessionStatus;
  agentListening: boolean;
  ended: boolean;
  messages: ChatMessage[];
  pendingFeedbackCount: number;
  updatedAt: string;
}

export type ServerWsEvent =
  | {
      type: "message";
      sessionId: string;
      message: ChatMessage;
    }
  | {
      type: "agent_status";
      sessionId: string;
      listening: boolean;
      agentListening: boolean;
      timestamp: string;
    }
  | {
      type: "spec_updated";
      sessionId: string;
      title: string;
      metadata: ReportMetadata;
      updatedAt: string;
      timestamp: string;
    };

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
  registerSession: (specPath: string) => { sessionId: string; url: string };
}

export interface StartServerOptions {
  /** Idle timeout in milliseconds before auto-stopping. Set to 0 to disable. */
  idleTimeoutMs?: number;
}

interface PollWaiter {
  resolve: (payload: unknown) => void;
  cancel: () => void;
}

interface WatchEntry {
  watcher: FSWatcher;
  debounce: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export async function startBriefServer(
  port = 0,
  exitOnStop = true,
  options: StartServerOptions = {},
): Promise<RunningBriefServer> {
  const sessions = new Map<string, SessionRecord>();
  const pathToSession = new Map<string, string>();
  const watchers = new Map<string, WatchEntry>();
  const sessionSubscribers = new Map<string, Set<WebSocket>>();
  const globalSubscribers = new Set<WebSocket>();
  const wsTargetSession = new Map<WebSocket, string | null>();
  const pollWaiters = new Map<string, PollWaiter[]>();
  const activePollers = new Map<string, number>();

  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let actualPort = port;
  let msgSeq = 0;

  const nextMessageId = (): string => {
    msgSeq += 1;
    return `msg-${Date.now()}-${msgSeq}`;
  };

  const resolveSession = (idOrPath: string | undefined | null): SessionRecord | undefined => {
    if (!idOrPath) return undefined;
    const direct = sessions.get(idOrPath);
    if (direct) return direct;
    const mappedId = pathToSession.get(resolve(idOrPath));
    return mappedId ? sessions.get(mappedId) : undefined;
  };

  const resolveSubscriptionTarget = (idOrPath: string | null): string | null => {
    if (!idOrPath) return null;
    const resolved = resolveSession(idOrPath);
    return resolved ? resolved.id : idOrPath;
  };

  const subscribeWs = (ws: WebSocket, sessionId: string | null) => {
    const prev = wsTargetSession.get(ws);
    if (prev !== undefined) {
      if (prev === null) {
        globalSubscribers.delete(ws);
      } else {
        const set = sessionSubscribers.get(prev);
        set?.delete(ws);
        if (set && set.size === 0) sessionSubscribers.delete(prev);
      }
    }

    const target = resolveSubscriptionTarget(sessionId);
    wsTargetSession.set(ws, target);
    if (target === null) {
      globalSubscribers.add(ws);
    } else {
      let set = sessionSubscribers.get(target);
      if (!set) {
        set = new Set();
        sessionSubscribers.set(target, set);
      }
      set.add(ws);
    }
  };

  const unsubscribeWs = (ws: WebSocket) => {
    const target = wsTargetSession.get(ws);
    wsTargetSession.delete(ws);
    globalSubscribers.delete(ws);
    if (target) {
      const set = sessionSubscribers.get(target);
      set?.delete(ws);
      if (set && set.size === 0) sessionSubscribers.delete(target);
    }
  };

  const broadcastToSession = (sessionId: string, event: ServerWsEvent) => {
    const payload = JSON.stringify(event);
    const sendToSet = (set: Set<WebSocket> | undefined) => {
      if (!set) return;
      for (const ws of set) {
        if (ws.readyState === ws.OPEN) {
          ws.send(payload);
        } else {
          unsubscribeWs(ws);
        }
      }
    };
    sendToSet(sessionSubscribers.get(sessionId));
    sendToSet(globalSubscribers);
  };

  const setPollerPresence = (session: SessionRecord, delta: 1 | -1) => {
    const current = activePollers.get(session.id) ?? 0;
    const next = Math.max(0, current + delta);
    if (next === 0) {
      activePollers.delete(session.id);
    } else {
      activePollers.set(session.id, next);
    }

    const listening = next > 0;
    if (session.agentListening !== listening) {
      session.agentListening = listening;
      const now = new Date().toISOString();
      session.updatedAt = now;
      broadcastToSession(session.id, {
        type: "agent_status",
        sessionId: session.id,
        listening,
        agentListening: listening,
        timestamp: now,
      });
    }
  };

  const appendMessage = (
    session: SessionRecord,
    role: ChatRole,
    content: string,
    flagged?: FlaggedContext[],
    timestamp = new Date().toISOString(),
  ): ChatMessage => {
    const msg: ChatMessage = {
      id: nextMessageId(),
      role,
      content,
      ...(flagged !== undefined ? { flagged } : {}),
      timestamp,
    };
    session.messages.push(msg);
    session.updatedAt = timestamp;
    return msg;
  };

  const ensureWatch = (specPath: string) => {
    if (watchers.has(specPath)) return;
    const attach = () => {
      const entry: WatchEntry = {
        debounce: null,
        watcher: null as unknown as FSWatcher,
      };
      try {
        const w = watch(specPath, (eventType) => {
          if (entry.debounce) clearTimeout(entry.debounce);
          entry.debounce = setTimeout(() => {
            entry.debounce = null;
            // Re-attach watcher after atomic rename replacements on Linux
            if (eventType === "rename" && existsSync(specPath)) {
              try {
                entry.watcher.close();
              } catch {
                // ignore
              }
              watchers.delete(specPath);
              ensureWatch(specPath);
            }
            const sessionId = pathToSession.get(specPath);
            const session = sessionId ? sessions.get(sessionId) : undefined;
            if (!session) return;

            const parsed = parseReportFile(specPath);
            if (!parsed.ok) return;

            const now = new Date().toISOString();
            session.title = parsed.spec.title;
            session.metadata = parsed.spec.metadata ?? {};
            session.updatedAt = now;
            broadcastToSession(session.id, {
              type: "spec_updated",
              sessionId: session.id,
              title: session.title,
              metadata: session.metadata,
              updatedAt: session.updatedAt,
              timestamp: now,
            });
          }, 100);
        });
        entry.watcher = w;
        watchers.set(specPath, entry);
      } catch {
        // ignore watch failures
      }
    };
    attach();
  };

  const wakeWaiters = (sessionId: string) => {
    const session = sessions.get(sessionId);
    const waiters = pollWaiters.get(sessionId);
    if (!session || !waiters || waiters.length === 0) return;

    if (session.queue.length > 0) {
      const items = session.queue.splice(0, session.queue.length);
      const resolveAll = waiters.splice(0, waiters.length);
      for (const waiter of resolveAll) {
        waiter.resolve({ ok: true, ended: false, feedback: items });
      }
    } else if (session.ended) {
      const resolveAll = waiters.splice(0, waiters.length);
      for (const waiter of resolveAll) {
        waiter.resolve({ ok: true, ended: true, feedback: [] });
      }
    }
  };

  const upsertSession = (
    specPath: string,
  ): { ok: true; sessionId: string; url: string } | { ok: false; errors: string[] } => {
    const abs = resolve(specPath);
    const parsed = parseReportFile(abs);
    if (!parsed.ok) {
      return { ok: false, errors: parsed.errors };
    }

    const now = new Date().toISOString();
    let id = pathToSession.get(abs);
    if (!id) {
      id = `${basename(abs).replace(/[^a-zA-Z0-9_-]/g, "-")}-${Math.random().toString(36).slice(2, 7)}`;
      pathToSession.set(abs, id);
      sessions.set(id, {
        id,
        specPath: abs,
        title: parsed.spec.title,
        metadata: parsed.spec.metadata ?? {},
        status: "active",
        agentListening: false,
        queue: [],
        messages: [],
        ended: false,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const existing = sessions.get(id)!;
      existing.title = parsed.spec.title;
      existing.metadata = parsed.spec.metadata ?? {};
      existing.status = "active";
      existing.ended = false;
      existing.updatedAt = now;
    }
    ensureWatch(abs);
    return {
      ok: true,
      sessionId: id,
      url: `http://127.0.0.1:${actualPort}/report/${id}`,
    };
  };

  const toSessionSummary = (s: SessionRecord): SessionSummary => ({
    id: s.id,
    title: s.title,
    specPath: s.specPath,
    metadata: s.metadata,
    status: s.status,
    agentListening: s.agentListening,
    messageCount: s.messages.length,
    pendingFeedbackCount: s.queue.length,
    updatedAt: s.updatedAt,
    ended: s.ended,
  });

  let server: Server;
  let wss: WebSocketServer;

  const stop = (shouldExit = false) => {
    if (idleTimer) clearTimeout(idleTimer);
    for (const entry of watchers.values()) {
      if (entry.debounce) clearTimeout(entry.debounce);
      try {
        entry.watcher.close();
      } catch {
        // ignore
      }
    }
    watchers.clear();

    for (const waiters of pollWaiters.values()) {
      for (const waiter of waiters.splice(0, waiters.length)) {
        waiter.cancel();
      }
    }
    pollWaiters.clear();

    for (const ws of wsTargetSession.keys()) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    wsTargetSession.clear();
    sessionSubscribers.clear();
    globalSubscribers.clear();
    wss.close();
    server.close();
    if (shouldExit) {
      clearServerState();
      process.exit(0);
    }
  };

  const resetIdle = () => {
    if (idleTimeoutMs <= 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stop(exitOnStop);
    }, idleTimeoutMs);
  };

  server = createServer(async (req, res) => {
    resetIdle();
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${actualPort}`);

    try {
      if (reqUrl.pathname === "/favicon.ico" && (req.method === "GET" || req.method === "HEAD")) {
        res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
        return res.end();
      }

      if (reqUrl.pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, sessions: sessions.size });
      }

      if (reqUrl.pathname === "/api/sessions" && req.method === "GET") {
        const list = Array.from(sessions.values()).map(toSessionSummary);
        return sendJson(res, 200, { ok: true, sessions: list });
      }

      if (reqUrl.pathname === "/api/sessions" && req.method === "POST") {
        const body = await readJsonBody<{ specPath?: string }>(req);
        if (!body.specPath) return sendJson(res, 400, { error: "specPath required" });
        const result = upsertSession(body.specPath);
        if (!result.ok) {
          return sendJson(res, 400, { error: "Invalid spec", details: result.errors });
        }
        return sendJson(res, 200, {
          sessionId: result.sessionId,
          url: result.url,
        });
      }

      const sessionSubMatch = reqUrl.pathname.match(/^\/api\/sessions\/([^/]+)\/(state|spec)$/);
      if (sessionSubMatch && req.method === "GET") {
        const rawId = decodeURIComponent(sessionSubMatch[1]!);
        const action = sessionSubMatch[2]!;
        const session = resolveSession(rawId);
        if (!session) return sendJson(res, 404, { error: "Session not found" });

        if (action === "state") {
          const statePayload: SessionStateResponse = {
            ok: true,
            id: session.id,
            title: session.title,
            specPath: session.specPath,
            metadata: session.metadata,
            status: session.status,
            agentListening: session.agentListening,
            ended: session.ended,
            messages: session.messages,
            pendingFeedbackCount: session.queue.length,
            updatedAt: session.updatedAt,
          };
          return sendJson(res, 200, statePayload);
        }

        const parsed = parseReportFile(session.specPath);
        if (!parsed.ok) {
          return sendJson(res, 400, { error: "Invalid spec", details: parsed.errors });
        }
        session.title = parsed.spec.title;
        session.metadata = parsed.spec.metadata ?? {};
        return sendJson(res, 200, parsed.spec);
      }

      if (reqUrl.pathname.startsWith("/report/")) {
        const id = decodeURIComponent(reqUrl.pathname.slice("/report/".length));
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
          flagged?: FlaggedContext[];
        }>(req);
        const session = resolveSession(body.sessionId);
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        const timestamp = new Date().toISOString();
        const prompt = body.prompt ?? "";
        const flagged = Array.isArray(body.flagged) ? body.flagged : [];

        session.queue.push({
          prompt,
          flagged,
          timestamp,
        });
        const msg = appendMessage(session, "user", prompt, flagged, timestamp);
        wakeWaiters(session.id);
        broadcastToSession(session.id, {
          type: "message",
          sessionId: session.id,
          message: msg,
        });
        return sendJson(res, 200, { ok: true, message: msg });
      }

      if (reqUrl.pathname === "/api/poll" && req.method === "GET") {
        const idOrPath = reqUrl.searchParams.get("sessionId") ?? "";
        const session = resolveSession(idOrPath);
        if (!session) return sendJson(res, 404, { error: "Session not found" });

        const timeoutParam = reqUrl.searchParams.get("timeout");
        let timeoutMs: number | undefined;
        if (timeoutParam !== null && timeoutParam !== "") {
          const parsedTimeout = Number(timeoutParam);
          if (!Number.isFinite(parsedTimeout) || parsedTimeout < 0) {
            return sendJson(res, 400, { error: "Invalid timeout parameter" });
          }
          timeoutMs = parsedTimeout * 1000;
        }

        if (session.queue.length > 0) {
          const items = session.queue.splice(0, session.queue.length);
          return sendJson(res, 200, { ok: true, ended: false, feedback: items });
        }
        if (session.ended) {
          return sendJson(res, 200, { ok: true, ended: true, feedback: [] });
        }
        if (timeoutMs === 0) {
          return sendJson(res, 200, { ok: true, ended: false, feedback: [], timedOut: true });
        }

        const payload = await new Promise<{ aborted: boolean; data?: unknown }>((resolvePromise) => {
          let settled = false;
          let timer: ReturnType<typeof setTimeout> | null = null;
          const waiterList = pollWaiters.get(session.id) ?? [];

          const cleanup = () => {
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
            const idx = waiterList.indexOf(waiter);
            if (idx !== -1) waiterList.splice(idx, 1);
            res.off("close", onClose);
            setPollerPresence(session, -1);
          };

          const finish = (result: { aborted: boolean; data?: unknown }) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolvePromise(result);
          };

          const waiter: PollWaiter = {
            resolve: (data) => finish({ aborted: false, data }),
            cancel: () => finish({ aborted: true }),
          };

          const onClose = () => {
            if (!res.writableEnded) {
              finish({ aborted: true });
            }
          };

          waiterList.push(waiter);
          pollWaiters.set(session.id, waiterList);
          setPollerPresence(session, 1);
          res.on("close", onClose);

          if (timeoutMs !== undefined) {
            timer = setTimeout(() => {
              finish({
                aborted: false,
                data: { ok: true, ended: session.ended, feedback: [], timedOut: true },
              });
            }, timeoutMs);
          }
        });

        if (payload.aborted || res.writableEnded) {
          return;
        }
        return sendJson(res, 200, payload.data);
      }

      if (reqUrl.pathname === "/api/reply" && req.method === "POST") {
        const body = await readJsonBody<{ sessionId?: string; message?: string }>(req);
        const session = resolveSession(body.sessionId);
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        const content = body.message ?? "";
        session.lastReply = content;
        const msg = appendMessage(session, "agent", content);
        broadcastToSession(session.id, {
          type: "message",
          sessionId: session.id,
          message: msg,
        });
        return sendJson(res, 200, { ok: true, message: msg });
      }

      if (reqUrl.pathname === "/api/end" && req.method === "POST") {
        const body = await readJsonBody<{ sessionId?: string }>(req);
        const session = resolveSession(body.sessionId);
        if (!session) return sendJson(res, 404, { error: "Session not found" });
        session.ended = true;
        session.status = "ended";
        const msg = appendMessage(session, "system", "Session ended");
        broadcastToSession(session.id, {
          type: "message",
          sessionId: session.id,
          message: msg,
        });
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
  wss.on("connection", (ws, req) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${actualPort}`);
    const initialSessionId = reqUrl.searchParams.get("sessionId");
    subscribeWs(ws, initialSessionId);

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString()) as { type?: string; sessionId?: string };
        if (data?.type === "subscribe" && typeof data.sessionId === "string") {
          subscribeWs(ws, data.sessionId);
        }
      } catch {
        // ignore malformed incoming WS frames
      }
    });

    ws.on("close", () => unsubscribeWs(ws));
    ws.on("error", () => unsubscribeWs(ws));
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
    registerSession: (specPath: string) => {
      const res = upsertSession(specPath);
      if (!res.ok) {
        throw new Error(`Invalid spec "${specPath}": ${res.errors.join("; ")}`);
      }
      return { sessionId: res.sessionId, url: res.url };
    },
  };
}
