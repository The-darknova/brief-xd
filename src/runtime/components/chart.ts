import * as echarts from "echarts";
import type { ChartBlock } from "../../schema/report.ts";
import { el } from "../utils.ts";
import type { FlagHandler } from "./kpi.ts";

export type ThemeObserver = (cb: (isDark: boolean) => void) => void;

export function renderChartBlock(
  block: ChartBlock,
  onThemeChange: ThemeObserver,
  onFlag?: FlagHandler,
): HTMLElement {
  const card = el("div", { class: "bx-card" });

  const head = el("div", { class: "bx-card-head" });
  const left = el("div");
  if (block.title) left.appendChild(el("h3", { class: "bx-card-title" }, block.title));
  if (block.description) left.appendChild(el("p", { class: "bx-card-desc" }, block.description));
  head.appendChild(left);
  if (onFlag) {
    const btn = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag chart");
    btn.addEventListener("click", () =>
      onFlag({ kind: "chart", label: block.title ?? block.chartType, context: { chartType: block.chartType } }),
    );
    head.appendChild(btn);
  }
  card.appendChild(head);

  const box = el("div", {
    class: "bx-chart-box",
    style: `height:${block.height ?? 340}px;`,
  });
  card.appendChild(box);

  let chart: echarts.ECharts | null = null;

  const buildOption = (isDark: boolean): echarts.EChartsOption => {
    const textColor = isDark ? "#cbd5e1" : "#475569";
    const splitColor = isDark ? "#1f2937" : "#e2e8f0";
    const isPie = block.chartType === "pie" || block.chartType === "donut";

    if (isPie) {
      const first = block.series[0]!;
      const pieData = first.data.map((d, idx) =>
        typeof d === "number"
          ? { name: block.xAxis?.categories?.[idx] ?? `Item ${idx + 1}`, value: d }
          : { name: d.name ?? block.xAxis?.categories?.[idx] ?? `Item ${idx + 1}`, value: Array.isArray(d.value) ? d.value[1] : d.value },
      );
      return {
        backgroundColor: "transparent",
        tooltip: { trigger: "item" },
        legend: { bottom: 0, textStyle: { color: textColor } },
        series: [
          {
            name: first.name,
            type: "pie",
            radius: block.chartType === "donut" ? ["44%", "72%"] : "72%",
            center: ["50%", "45%"],
            label: { color: textColor },
            data: pieData,
          },
        ],
      };
    }

    const eType: "bar" | "line" | "scatter" =
      block.chartType === "area" || block.chartType === "line"
        ? "line"
        : block.chartType === "scatter"
          ? "scatter"
          : "bar";
    return {
      backgroundColor: "transparent",
      tooltip: { trigger: block.chartType === "scatter" ? "item" : "axis" },
      legend: { top: 0, textStyle: { color: textColor } },
      grid: { left: 48, right: 20, top: 38, bottom: 38, containLabel: true },
      xAxis: {
        type: block.chartType === "scatter" ? "value" : "category",
        name: block.xAxis?.label,
        data: block.chartType === "scatter" ? undefined : block.xAxis?.categories,
        axisLabel: { color: textColor },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: {
        type: "value",
        name: block.yAxis?.label,
        min: block.yAxis?.min,
        max: block.yAxis?.max,
        axisLabel: {
          color: textColor,
          formatter: block.yAxis?.unit ? `{value} ${block.yAxis.unit}` : undefined,
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      dataZoom: [{ type: "inside" }],
      series: block.series.map((s) => ({
        name: s.name,
        type: eType,
        stack: block.stacked ? "total" : undefined,
        areaStyle: block.chartType === "area" ? { opacity: 0.2 } : undefined,
        smooth: block.chartType === "line" || block.chartType === "area",
        itemStyle: s.color ? { color: s.color } : undefined,
        data: s.data as never,
      })),
    };
  };

  requestAnimationFrame(() => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    chart = echarts.init(box);
    chart.setOption(buildOption(isDark));
    window.addEventListener("resize", () => chart?.resize());
  });

  onThemeChange((isDark) => {
    chart?.setOption(buildOption(isDark), true);
  });

  return card;
}
