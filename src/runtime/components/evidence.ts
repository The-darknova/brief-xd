import type { EvidenceBlock } from "../../schema/report.ts";
import { el } from "../utils.ts";
import type { FlagHandler } from "./kpi.ts";

export function renderEvidenceBlock(block: EvidenceBlock, onFlag?: FlagHandler): HTMLElement {
  const card = el("div", { class: "bx-card" });

  if (block.title || block.description) {
    const head = el("div", { class: "bx-card-head" });
    const left = el("div");
    if (block.title) left.appendChild(el("h3", { class: "bx-card-title" }, block.title));
    if (block.description) left.appendChild(el("p", { class: "bx-card-desc" }, block.description));
    head.appendChild(left);
    card.appendChild(head);
  }

  const list = el("div", { class: "bx-evidence-list" });
  for (const item of block.items) {
    const details = el("details", {
      class: "bx-evidence-item",
      open: item.collapsed === false,
    });

    const summary = el("summary");
    const left = el("span", { style: "display:flex;align-items:center;gap:8px;" });
    left.appendChild(el("span", { class: "bx-badge bx-status-info" }, item.kind ?? "text"));
    left.appendChild(el("span", null, item.title));
    if (item.badge) left.appendChild(el("span", { class: "bx-badge bx-status-neutral" }, item.badge));

    const right = el("span", { style: "display:flex;align-items:center;gap:8px;color:var(--text-subtle);font-size:11px;" });
    if (item.source) right.appendChild(el("span", null, item.source));
    if (onFlag) {
      const btn = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag");
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onFlag({ kind: "evidence", label: item.title, context: { source: item.source, kind: item.kind } });
      });
      right.appendChild(btn);
    }

    summary.append(left, right);

    const body = el("div", { class: "bx-evidence-body" });
    if (item.kind === "citation" || item.kind === "text") {
      body.appendChild(el("p", { style: "margin:10px 0 0;color:var(--text-muted);white-space:pre-wrap;" }, item.content));
    } else {
      const pre = el("pre", { class: "bx-code-block" });
      pre.appendChild(el("code", null, item.content));
      body.appendChild(pre);
    }

    details.append(summary, body);
    list.appendChild(details);
  }

  card.appendChild(list);
  return card;
}
