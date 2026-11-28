export function esc(val: unknown): string {
  const str = val === null || val === undefined ? "" : String(val);
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | boolean | undefined | null> | null,
  ...children: Array<Node | string | number | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (v === true) {
        node.setAttribute(k, "");
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Lightweight, XSS-safe markdown renderer for prose blocks and summaries.
 */
export function renderMarkdownLite(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inList = false;
  let inCode = false;
  let codeLines: string[] = [];

  const formatInline = (text: string): string => {
    let s = esc(text);
    // Inline code
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    // Bold
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    // Italic
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    // Links (http/https/relative only)
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
      const cleanHref = href.trim();
      if (/^(https?:\/\/|\/|#|\.\/)/i.test(cleanHref)) {
        return `<a href="${cleanHref}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      }
      return label;
    });
    return s;
  };

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        out.push(`<pre class="bx-code-block"><code>${esc(codeLines.join("\n"))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      closeList();
      const level = Math.min(4, heading[1]!.length + 1);
      out.push(`<h${level}>${formatInline(heading[2]!)}</h${level}>`);
      continue;
    }

    const listItem = trimmed.match(/^[-*]\s+(.*)$/);
    if (listItem) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${formatInline(listItem[1]!)}</li>`);
      continue;
    }

    const quote = trimmed.match(/^>\s+(.*)$/);
    if (quote) {
      closeList();
      out.push(`<blockquote>${formatInline(quote[1]!)}</blockquote>`);
      continue;
    }

    closeList();
    out.push(`<p>${formatInline(trimmed)}</p>`);
  }

  closeList();
  if (inCode) {
    out.push(`<pre class="bx-code-block"><code>${esc(codeLines.join("\n"))}</code></pre>`);
  }
  return out.join("\n");
}

export function statusColorHex(status: string | undefined, isDark: boolean): string {
  switch (status) {
    case "good":
      return isDark ? "#34d399" : "#059669";
    case "warn":
      return isDark ? "#fbbf24" : "#d97706";
    case "bad":
      return isDark ? "#f87171" : "#dc2626";
    case "info":
      return isDark ? "#60a5fa" : "#2563eb";
    default:
      return isDark ? "#94a3b8" : "#64748b";
  }
}
