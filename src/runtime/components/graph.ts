import * as echarts from "echarts";
import type { GraphBlock, GraphNode } from "../../schema/report.ts";
import { el, statusColorHex } from "../utils.ts";
import type { ThemeObserver } from "./chart.ts";
import type { FlagHandler } from "./kpi.ts";

function computeDagCoords(block: GraphBlock): Map<string, { x: number; y: number }> {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of block.nodes) {
    indeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of block.edges) {
    if (indeg.has(e.target) && adj.has(e.source)) {
      indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
      adj.get(e.source)!.push(e.target);
    }
  }
  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, d] of indeg.entries()) {
    if (d === 0) {
      queue.push(id);
      layer.set(id, 0);
    }
  }
  while (queue.length > 0) {
    const u = queue.shift()!;
    const lu = layer.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      layer.set(v, Math.max(layer.get(v) ?? 0, lu + 1));
      indeg.set(v, (indeg.get(v) ?? 1) - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }
  const buckets = new Map<number, string[]>();
  for (const n of block.nodes) {
    const l = layer.get(n.id) ?? 0;
    if (!buckets.has(l)) buckets.set(l, []);
    buckets.get(l)!.push(n.id);
  }
  const coords = new Map<string, { x: number; y: number }>();
  for (const [l, ids] of buckets.entries()) {
    ids.forEach((id, idx) => {
      coords.set(id, { x: l * 220, y: idx * 110 });
    });
  }
  return coords;
}

export function renderGraphBlock(
  block: GraphBlock,
  onThemeChange: ThemeObserver,
  onFlag?: FlagHandler,
): HTMLElement {
  const card = el("div", { class: "bx-card" });

  const head = el("div", { class: "bx-card-head" });
  const left = el("div");
  if (block.title) left.appendChild(el("h3", { class: "bx-card-title" }, block.title));
  if (block.description) left.appendChild(el("p", { class: "bx-card-desc" }, block.description));
  head.appendChild(left);
  head.appendChild(el("span", { class: "bx-badge bx-status-neutral" }, block.layout ?? "force"));
  card.appendChild(head);

  const box = el("div", {
    class: "bx-chart-box",
    style: `height:${block.height ?? 420}px;`,
  });
  const detailBox = el("div", { class: "bx-graph-detail", style: "display:none;" });
  card.append(box, detailBox);

  let chart: echarts.ECharts | null = null;
  const dagCoords = block.layout === "dag" ? computeDagCoords(block) : null;

  const buildOption = (isDark: boolean): echarts.EChartsOption => {
    const textColor = isDark ? "#e2e8f0" : "#0f172a";
    const edgeColor = isDark ? "#64748b" : "#94a3b8";

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        formatter: (params: unknown) => {
          const p = params as { dataType?: string; data?: { id?: string; name?: string; source?: string; target?: string } };
          if (p.dataType === "node" && p.data) {
            const node = block.nodes.find((n) => n.id === p.data?.id);
            return `<strong>${p.data.name ?? ""}</strong>${node?.detail ? `<br/>${node.detail}` : ""}`;
          }
          if (p.dataType === "edge" && p.data) {
            return `${p.data.source ?? ""} → ${p.data.target ?? ""}`;
          }
          return "";
        },
      },
      series: [
        {
          type: "graph",
          layout: block.layout === "dag" ? "none" : block.layout === "circular" ? "circular" : "force",
          roam: true,
          draggable: true,
          force: { repulsion: 260, edgeLength: [80, 160] },
          edgeSymbol: ["none", "arrow"],
          edgeSymbolSize: [4, 8],
          label: { show: true, position: "right", color: textColor, fontSize: 12 },
          edgeLabel: { show: true, fontSize: 10, color: textColor },
          data: block.nodes.map((n) => {
            const pos = dagCoords?.get(n.id);
            return {
              id: n.id,
              name: n.label,
              category: n.category,
              value: n.value ?? 20,
              symbolSize: Math.max(18, Math.min(44, (n.value ?? 20) + 8)),
              x: n.x ?? pos?.x,
              y: n.y ?? pos?.y,
              itemStyle: { color: statusColorHex(n.status, isDark) },
            };
          }),
          links: block.edges.map((e) => ({
            source: e.source,
            target: e.target,
            value: e.weight,
            label: e.label ? { show: true, formatter: e.label } : { show: false },
            lineStyle: {
              color: e.status && e.status !== "neutral" ? statusColorHex(e.status, isDark) : edgeColor,
              width: e.weight ?? 1.75,
              curveness: 0.12,
            },
          })),
        },
      ],
    };
  };

  requestAnimationFrame(() => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    chart = echarts.init(box);
    chart.setOption(buildOption(isDark));
    chart.on("click", (params: unknown) => {
      const p = params as { dataType?: string; data?: { id?: string } };
      if (p.dataType === "node" && p.data?.id) {
        const node: GraphNode | undefined = block.nodes.find((n) => n.id === p.data!.id);
        if (!node) return;
        detailBox.style.display = "block";
        detailBox.innerHTML = "";
        const top = el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;" });
        top.appendChild(el("strong", null, `${node.label} (${node.id})`));
        if (onFlag) {
          const btn = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag node");
          btn.addEventListener("click", () => onFlag({ kind: "graph-node", label: node.label, context: node }));
          top.appendChild(btn);
        }
        detailBox.appendChild(top);
        if (node.detail) detailBox.appendChild(el("p", { style: "margin:6px 0 0;color:var(--text-muted);" }, node.detail));
      }
    });
    window.addEventListener("resize", () => chart?.resize());
  });

  onThemeChange((isDark) => {
    chart?.setOption(buildOption(isDark), true);
  });

  return card;
}
