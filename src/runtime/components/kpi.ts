import type { KpiItem } from "../../schema/report.ts";
import { el, esc } from "../utils.ts";

export type FlagHandler = (target: { kind: string; label: string; context?: unknown }) => void;

function renderSparkline(values: number[], status: string): SVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const w = 88;
  const h = 24;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));

  if (values.length < 2) return svg;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const poly = document.createElementNS(ns, "polyline");
  poly.setAttribute("fill", "none");
  poly.setAttribute(
    "stroke",
    status === "good"
      ? "var(--good)"
      : status === "bad"
        ? "var(--bad)"
        : status === "warn"
          ? "var(--warn)"
          : "var(--accent)",
  );
  poly.setAttribute("stroke-width", "1.75");
  poly.setAttribute("stroke-linecap", "round");
  poly.setAttribute("stroke-linejoin", "round");
  poly.setAttribute("points", pts);
  svg.appendChild(poly);
  return svg;
}

export function renderKpiGrid(items: KpiItem[], onFlag?: FlagHandler): HTMLElement {
  const grid = el("div", { class: "bx-kpi-grid" });

  for (const item of items) {
    const status = item.status ?? "neutral";
    const card = el("div", { class: "bx-kpi-card" });

    const top = el("div", { class: "bx-kpi-top" }, el("span", { class: "bx-kpi-label" }, item.label));
    if (onFlag) {
      const flagBtn = el("button", { class: "bx-btn bx-flag-btn", type: "button", title: "Flag / Ask about this KPI" }, "Flag");
      flagBtn.addEventListener("click", () =>
        onFlag({ kind: "kpi", label: item.label, context: item }),
      );
      top.appendChild(flagBtn);
    }

    const valRow = el(
      "div",
      { class: "bx-kpi-value-row" },
      el("span", { class: "bx-kpi-value" }, String(item.value)),
      item.unit ? el("span", { class: "bx-kpi-unit" }, item.unit) : null,
    );

    const foot = el("div", { class: "bx-kpi-foot" });
    const leftFoot = el("div", { style: "display:flex;align-items:center;gap:6px;flex-wrap:wrap;" });
    if (item.delta) {
      const arrow = item.trend === "up" ? "▲ " : item.trend === "down" ? "▼ " : "";
      leftFoot.appendChild(
        el("span", { class: `bx-badge bx-status-${status} bx-num` }, `${arrow}${item.delta}`),
      );
    }
    if (item.note) {
      leftFoot.appendChild(el("span", { style: "color:var(--text-subtle);" }, item.note));
    }
    foot.appendChild(leftFoot);

    if (item.sparkline && item.sparkline.length >= 2) {
      foot.appendChild(renderSparkline(item.sparkline, status));
    }

    card.append(top, valRow, foot);
    card.dataset.searchText = `${item.label} ${item.value} ${item.note ?? ""}`.toLowerCase();
    grid.appendChild(card);
  }

  return grid;
}
