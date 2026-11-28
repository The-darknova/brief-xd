import type { ColumnDef, TableBlock } from "../../schema/report.ts";
import { downloadText, el } from "../utils.ts";
import type { FlagHandler } from "./kpi.ts";

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function statusFromBadge(val: string): string {
  const v = val.toLowerCase();
  if (/^(pass|ok|good|healthy|low|resolved|done|success|true)$/.test(v)) return "good";
  if (/^(warn|warning|medium|med|degraded|pending|partial)$/.test(v)) return "warn";
  if (/^(fail|failed|bad|critical|high|error|false|down)$/.test(v)) return "bad";
  if (/^(info|note|new|open)$/.test(v)) return "info";
  return "neutral";
}

function renderCellValue(col: ColumnDef, raw: unknown): HTMLElement | string {
  const str = cellToString(raw);
  switch (col.type) {
    case "badge":
      return el("span", { class: `bx-badge bx-status-${statusFromBadge(str)}` }, str);
    case "code":
      return el("code", { style: "font-family:var(--font-mono);font-size:12px;" }, str);
    case "link":
      if (/^https?:\/\//i.test(str)) {
        return el("a", { href: str, target: "_blank", rel: "noopener noreferrer" }, str);
      }
      return str;
    case "percent":
      return el("span", { class: "bx-num" }, str.endsWith("%") ? str : `${str}%`);
    case "number":
      return el("span", { class: "bx-num" }, str);
    default:
      return str;
  }
}

export function renderTableBlock(block: TableBlock, onFlag?: FlagHandler): HTMLElement {
  const card = el("div", { class: "bx-card" });

  if (block.title || block.description) {
    const head = el("div", { class: "bx-card-head" });
    const left = el("div");
    if (block.title) left.appendChild(el("h3", { class: "bx-card-title" }, block.title));
    if (block.description) left.appendChild(el("p", { class: "bx-card-desc" }, block.description));
    head.appendChild(left);
    card.appendChild(head);
  }

  let searchQuery = "";
  const colFilters: Record<string, string> = {};
  let sortKey: string | null = block.defaultSort?.key ?? null;
  let sortDir: "asc" | "desc" = block.defaultSort?.dir ?? "asc";
  let page = 1;
  const pageSize = block.pageSize ?? 15;
  const hiddenCols = new Set(block.columns.filter((c) => c.hidden).map((c) => c.key));

  const toolbar = el("div", { class: "bx-table-toolbar" });
  const leftCtrl = el("div", { class: "bx-table-controls" });
  const rightCtrl = el("div", { class: "bx-table-controls" });

  if (block.searchable !== false) {
    const search = el("input", {
      type: "search",
      class: "bx-search-input",
      placeholder: "Filter rows...",
      style: "width:180px;",
    }) as HTMLInputElement;
    search.addEventListener("input", () => {
      searchQuery = search.value.trim().toLowerCase();
      page = 1;
      renderBody();
    });
    leftCtrl.appendChild(search);
  }

  // Column visibility dropdown
  const colMenuWrap = el("details", { style: "position:relative;" });
  colMenuWrap.appendChild(el("summary", { class: "bx-btn bx-btn-sm", style: "list-style:none;" }, "Columns"));
  const colMenu = el("div", {
    style:
      "position:absolute;right:0;top:100%;margin-top:4px;z-index:20;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px;min-width:160px;box-shadow:var(--shadow);display:flex;flex-direction:column;gap:4px;",
  });
  for (const col of block.columns) {
    const lbl = el("label", { style: "display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;" });
    const cb = el("input", { type: "checkbox", checked: !hiddenCols.has(col.key) }) as HTMLInputElement;
    cb.addEventListener("change", () => {
      if (cb.checked) hiddenCols.delete(col.key);
      else hiddenCols.add(col.key);
      renderAll();
    });
    lbl.append(cb, col.label);
    colMenu.appendChild(lbl);
  }
  colMenuWrap.appendChild(colMenu);
  rightCtrl.appendChild(colMenuWrap);

  const getFilteredSortedRows = (): Record<string, unknown>[] => {
    let rows = block.rows.filter((row) => {
      if (searchQuery) {
        const hay = block.columns.map((c) => cellToString(row[c.key])).join(" ").toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      for (const [k, fval] of Object.entries(colFilters)) {
        if (!fval) continue;
        if (!cellToString(row[k]).toLowerCase().includes(fval.toLowerCase())) return false;
      }
      return true;
    });

    if (sortKey) {
      const key = sortKey;
      const dir = sortDir === "asc" ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
        const an = Number(av);
        const bn = Number(bv);
        if (!Number.isNaN(an) && !Number.isNaN(bn) && av !== "" && bv !== "") {
          return (an - bn) * dir;
        }
        return cellToString(av).localeCompare(cellToString(bv)) * dir;
      });
    }
    return rows;
  };

  if (block.exportable !== false) {
    const csvBtn = el("button", { class: "bx-btn bx-btn-sm", type: "button" }, "CSV");
    csvBtn.addEventListener("click", () => {
      const visible = block.columns.filter((c) => !hiddenCols.has(c.key));
      const rows = getFilteredSortedRows();
      const csvEscape = (s: string) => `"${s.replaceAll('"', '""')}"`;
      const lines = [
        visible.map((c) => csvEscape(c.label)).join(","),
        ...rows.map((r) => visible.map((c) => csvEscape(cellToString(r[c.key]))).join(",")),
      ];
      downloadText(`${block.id ?? "table"}.csv`, lines.join("\n"), "text/csv;charset=utf-8");
    });

    const jsonBtn = el("button", { class: "bx-btn bx-btn-sm", type: "button" }, "JSON");
    jsonBtn.addEventListener("click", () => {
      const rows = getFilteredSortedRows();
      downloadText(`${block.id ?? "table"}.json`, JSON.stringify(rows, null, 2), "application/json");
    });
    rightCtrl.append(csvBtn, jsonBtn);
  }

  toolbar.append(leftCtrl, rightCtrl);
  card.appendChild(toolbar);

  const tableWrap = el("div", { class: "bx-table-wrap" });
  const table = el("table", { class: "bx-table" });
  const thead = el("thead");
  const tbody = el("tbody");
  table.append(thead, tbody);
  tableWrap.appendChild(table);
  card.appendChild(tableWrap);

  const foot = el("div", { class: "bx-table-foot" });
  card.appendChild(foot);

  function renderHeader(): void {
    thead.innerHTML = "";
    const visible = block.columns.filter((c) => !hiddenCols.has(c.key));
    const headRow = el("tr");

    for (const col of visible) {
      const th = el("th", {
        class: col.sortable !== false ? "sortable" : "",
        style: col.align ? `text-align:${col.align};` : "",
      });
      const indicator = sortKey === col.key ? (sortDir === "asc" ? " ▲" : " ▼") : "";
      th.textContent = `${col.label}${indicator}`;
      if (col.sortable !== false) {
        th.addEventListener("click", () => {
          if (sortKey === col.key) {
            sortDir = sortDir === "asc" ? "desc" : "asc";
          } else {
            sortKey = col.key;
            sortDir = "asc";
          }
          renderHeader();
          renderBody();
        });
      }
      headRow.appendChild(th);
    }
    if (onFlag) {
      headRow.appendChild(el("th", { style: "width:54px;" }, ""));
    }
    thead.appendChild(headRow);

    if (visible.some((c) => c.filterable)) {
      const filterRow = el("tr", { class: "bx-table-filter-row" });
      for (const col of visible) {
        const th = el("th");
        if (col.filterable) {
          const inp = el("input", {
            type: "text",
            placeholder: "Filter...",
            value: colFilters[col.key] ?? "",
          }) as HTMLInputElement;
          inp.addEventListener("input", () => {
            colFilters[col.key] = inp.value;
            page = 1;
            renderBody();
          });
          th.appendChild(inp);
        }
        filterRow.appendChild(th);
      }
      if (onFlag) filterRow.appendChild(el("th"));
      thead.appendChild(filterRow);
    }
  }

  function renderBody(): void {
    tbody.innerHTML = "";
    foot.innerHTML = "";
    const visible = block.columns.filter((c) => !hiddenCols.has(c.key));
    const rows = getFilteredSortedRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (page > totalPages) page = totalPages;
    const start = (page - 1) * pageSize;
    const slice = rows.slice(start, start + pageSize);

    if (slice.length === 0) {
      const tr = el("tr");
      tr.appendChild(
        el(
          "td",
          {
            colspan: visible.length + (onFlag ? 1 : 0),
            style: "text-align:center;color:var(--text-subtle);padding:18px;",
          },
          "No matching rows",
        ),
      );
      tbody.appendChild(tr);
    } else {
      for (const row of slice) {
        const tr = el("tr");
        for (const col of visible) {
          const td = el("td", { style: col.align ? `text-align:${col.align};` : "" });
          const rendered = renderCellValue(col, row[col.key]);
          if (typeof rendered === "string") td.textContent = rendered;
          else td.appendChild(rendered);
          tr.appendChild(td);
        }
        if (onFlag) {
          const td = el("td");
          const btn = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag");
          btn.addEventListener("click", () =>
            onFlag({
              kind: "table-row",
              label: `${block.title ?? "Table"} row`,
              context: row,
            }),
          );
          td.appendChild(btn);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    }

    const info = el(
      "span",
      { class: "bx-num" },
      `Showing ${rows.length === 0 ? 0 : start + 1}-${Math.min(start + pageSize, rows.length)} of ${rows.length} rows`,
    );
    const pager = el("div", { style: "display:flex;align-items:center;gap:6px;" });
    const prev = el("button", { class: "bx-btn bx-btn-sm", type: "button", disabled: page <= 1 }, "Prev");
    prev.addEventListener("click", () => {
      if (page > 1) {
        page--;
        renderBody();
      }
    });
    const next = el("button", { class: "bx-btn bx-btn-sm", type: "button", disabled: page >= totalPages }, "Next");
    next.addEventListener("click", () => {
      if (page < totalPages) {
        page++;
        renderBody();
      }
    });
    pager.append(prev, el("span", { class: "bx-num" }, `${page}/${totalPages}`), next);
    foot.append(info, pager);
  }

  function renderAll(): void {
    renderHeader();
    renderBody();
  }

  renderAll();
  return card;
}
