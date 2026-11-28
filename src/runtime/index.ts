import type { Block, ReportSpec } from "../schema/report.ts";
import { renderChartBlock } from "./components/chart.ts";
import { renderEvidenceBlock } from "./components/evidence.ts";
import { createFeedbackController } from "./components/feedback.ts";
import { renderGraphBlock } from "./components/graph.ts";
import { renderKpiGrid, type FlagHandler } from "./components/kpi.ts";
import { renderMatrixBlock } from "./components/matrix.ts";
import { renderTableBlock } from "./components/table.ts";
import { el, renderMarkdownLite } from "./utils.ts";

interface RuntimeConfig {
  liveReload?: boolean;
  sessionId?: string | null;
  defaultTheme?: "auto" | "light" | "dark";
}

function readJsonElement<T>(id: string): T {
  const node = document.getElementById(id);
  if (!node || !node.textContent) {
    throw new Error(`Missing embedded element #${id}`);
  }
  return JSON.parse(node.textContent) as T;
}

function mount(): void {
  const root = document.getElementById("brief-xd-root");
  if (!root) return;

  const spec = readJsonElement<ReportSpec>("brief-xd-data");
  const config = readJsonElement<RuntimeConfig>("brief-xd-config");

  const themeListeners: Array<(isDark: boolean) => void> = [];
  const onThemeChange = (cb: (isDark: boolean) => void) => {
    themeListeners.push(cb);
  };

  const applyTheme = (theme: "light" | "dark") => {
    document.documentElement.setAttribute("data-theme", theme);
    for (const cb of themeListeners) cb(theme === "dark");
  };

  const initialDark =
    config.defaultTheme === "dark" ||
    (config.defaultTheme !== "light" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  applyTheme(initialDark ? "dark" : "light");

  const feedback = createFeedbackController(config.sessionId ?? null);
  const onFlag: FlagHandler = (item) => feedback.openWithFlag(item);

  // Topbar
  const topbar = el("header", { class: "bx-topbar" });
  const brand = el(
    "div",
    { class: "bx-brand" },
    el("span", { class: "bx-logo" }, "brief-xd"),
    el("span", { class: "bx-topbar-title" }, spec.title),
  );

  const actions = el("div", { class: "bx-topbar-actions" });
  const globalSearch = el("input", {
    type: "search",
    class: "bx-search-input",
    placeholder: "Search report...",
  }) as HTMLInputElement;

  const flagToggleBtn = el("button", { class: "bx-btn", type: "button" }, "Flag / Ask");
  flagToggleBtn.addEventListener("click", () => feedback.toggle());

  const printBtn = el("button", { class: "bx-btn", type: "button" }, "Print / PDF");
  printBtn.addEventListener("click", () => window.print());

  const themeBtn = el("button", { class: "bx-btn", type: "button" }, initialDark ? "Light" : "Dark");
  themeBtn.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    themeBtn.textContent = next === "dark" ? "Light" : "Dark";
  });

  actions.append(globalSearch, flagToggleBtn, printBtn, themeBtn);
  topbar.append(brand, actions);

  // Shell
  const shell = el("div", { class: "bx-shell" });
  const sidebar = el("aside", { class: "bx-sidebar" });
  const tocLabel = el("div", { class: "bx-toc-label" }, "Contents");
  const tocList = el("ul", { class: "bx-toc-list" });
  sidebar.append(tocLabel, tocList);

  const main = el("main", { class: "bx-main" });

  // Report Header
  const header = el("section", { class: "bx-header" });
  header.appendChild(el("h1", null, spec.title));
  if (spec.subtitle) header.appendChild(el("p", { class: "bx-subtitle" }, spec.subtitle));

  if (spec.metadata) {
    const metaRow = el("div", { class: "bx-meta-row" });
    if (spec.metadata.author) metaRow.appendChild(el("span", null, `Author: ${spec.metadata.author}`));
    if (spec.metadata.date) metaRow.appendChild(el("span", null, `Date: ${spec.metadata.date}`));
    if (spec.metadata.environment) metaRow.appendChild(el("span", null, `Env: ${spec.metadata.environment}`));
    if (spec.metadata.scope) metaRow.appendChild(el("span", null, `Scope: ${spec.metadata.scope}`));
    if (spec.metadata.status) {
      metaRow.appendChild(el("span", { class: "bx-badge bx-status-info" }, spec.metadata.status));
    }
    if (spec.metadata.tags?.length) {
      for (const t of spec.metadata.tags) {
        metaRow.appendChild(el("span", { class: "bx-badge bx-status-neutral" }, t));
      }
    }
    header.appendChild(metaRow);
  }

  if (spec.summary) {
    const sum = el("div", { class: "bx-summary bx-prose" });
    sum.innerHTML = renderMarkdownLite(spec.summary);
    header.appendChild(sum);
  }
  main.appendChild(header);

  // Top-level KPIs
  if (spec.kpis && spec.kpis.length > 0) {
    main.appendChild(renderKpiGrid(spec.kpis, onFlag));
  }

  // Optional Tabs
  const tabs = Array.from(new Set(spec.sections.map((s) => s.tab).filter(Boolean))) as string[];
  let activeTab = "ALL";
  const sectionNodes: Array<{ el: HTMLElement; tab?: string; tocEl: HTMLElement }> = [];

  if (tabs.length > 0) {
    const tabBar = el("div", { class: "bx-tabs" });
    const renderTabBar = () => {
      tabBar.innerHTML = "";
      for (const t of ["ALL", ...tabs]) {
        const btn = el(
          "button",
          { class: `bx-tab ${activeTab === t ? "active" : ""}`, type: "button" },
          t === "ALL" ? "All Sections" : t,
        );
        btn.addEventListener("click", () => {
          activeTab = t;
          renderTabBar();
          applyVisibility();
        });
        tabBar.appendChild(btn);
      }
    };
    renderTabBar();
    main.appendChild(tabBar);
  }

  const renderBlock = (block: Block): HTMLElement => {
    switch (block.type) {
      case "kpis": {
        const wrap = el("div");
        if (block.title) wrap.appendChild(el("h3", { class: "bx-card-title", style: "margin-bottom:8px;" }, block.title));
        wrap.appendChild(renderKpiGrid(block.items, onFlag));
        return wrap;
      }
      case "table":
        return renderTableBlock(block, onFlag);
      case "matrix":
        return renderMatrixBlock(block, onFlag);
      case "chart":
        return renderChartBlock(block, onThemeChange, onFlag);
      case "graph":
        return renderGraphBlock(block, onThemeChange, onFlag);
      case "evidence":
        return renderEvidenceBlock(block, onFlag);
      case "prose": {
        const cls = block.callout ? `bx-card bx-callout bx-callout-${block.callout}` : "bx-card";
        const card = el("div", { class: cls });
        if (block.title) {
          const head = el("div", { class: "bx-card-head" });
          head.appendChild(el("h3", { class: "bx-card-title" }, block.title));
          card.appendChild(head);
        }
        const body = el("div", { class: "bx-prose" });
        body.innerHTML = renderMarkdownLite(block.content);
        card.appendChild(body);
        return card;
      }
    }
  };

  for (const section of spec.sections) {
    const secEl = el("section", { class: "bx-section", id: `sec-${section.id}` });
    const secHead = el("div", { class: "bx-section-head" });
    const headLeft = el("div");
    headLeft.appendChild(el("h2", null, section.title));
    if (section.description) headLeft.appendChild(el("p", { class: "bx-section-desc" }, section.description));
    secHead.appendChild(headLeft);

    const secFlag = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag section");
    secFlag.addEventListener("click", () =>
      onFlag({ kind: "section", label: section.title, context: { sectionId: section.id } }),
    );
    secHead.appendChild(secFlag);
    secEl.appendChild(secHead);

    for (const block of section.blocks) {
      secEl.appendChild(renderBlock(block));
    }

    const tocLink = el("a", { class: "bx-toc-link", href: `#sec-${section.id}` }, section.title);
    const tocItem = el("li", null, tocLink);
    tocList.appendChild(tocItem);

    sectionNodes.push({ el: secEl, tab: section.tab, tocEl: tocLink });
    main.appendChild(secEl);
  }

  function applyVisibility(): void {
    const q = globalSearch.value.trim().toLowerCase();
    for (const s of sectionNodes) {
      const tabMatch = activeTab === "ALL" || s.tab === activeTab;
      const textMatch = !q || (s.el.textContent ?? "").toLowerCase().includes(q);
      const show = tabMatch && textMatch;
      s.el.style.display = show ? "" : "none";
      s.tocEl.style.display = show ? "" : "none";
    }
  }

  globalSearch.addEventListener("input", applyVisibility);

  // Active TOC highlight
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            for (const s of sectionNodes) {
              s.tocEl.classList.toggle("active", s.el === entry.target);
            }
          }
        }
      },
      { rootMargin: "-20% 0px -65% 0px" },
    );
    for (const s of sectionNodes) observer.observe(s.el);
  }

  shell.append(sidebar, main);
  root.append(topbar, shell, feedback.drawer);

  // Live reload via WebSocket when served by brief-xd
  if (config.liveReload && location.protocol.startsWith("http")) {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    ws.addEventListener("message", (ev) => {
      if (ev.data === "reload") {
        location.reload();
      }
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount);
} else {
  mount();
}
