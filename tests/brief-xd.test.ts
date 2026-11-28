import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { buildReportHtml } from "../src/compiler/build-html.ts";
import { parseReportFile, parseReportString } from "../src/compiler/parse.ts";
import { createBriefServer } from "../src/server/server.ts";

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
    const { server } = createBriefServer(0);
    const baseUrl = `http://127.0.0.1:${server.port}`;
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
      server.stop(true);
    }
  });
});
