import type { MatrixBlock, MatrixCell } from "../../schema/report.ts";
import { el } from "../utils.ts";
import type { FlagHandler } from "./kpi.ts";

function cellStyle(block: MatrixBlock, cell: MatrixCell | undefined): string {
  if (!cell) return "background:var(--surface-2);color:var(--text-subtle);";
  if (cell.status) {
    return `background:var(--${cell.status}-bg);color:var(--${cell.status});border-color:transparent;`;
  }
  if (block.variant === "heatmap" && typeof cell.score === "number") {
    const norm = cell.score > 1 ? Math.min(1, Math.max(0, cell.score / 100)) : Math.min(1, Math.max(0, cell.score));
    const alpha = (0.12 + norm * 0.55).toFixed(2);
    return `background:rgba(37, 99, 235, ${alpha});`;
  }
  return "background:var(--surface-2);";
}

export function renderMatrixBlock(block: MatrixBlock, onFlag?: FlagHandler): HTMLElement {
  const card = el("div", { class: "bx-card" });

  if (block.title || block.description) {
    const head = el("div", { class: "bx-card-head" });
    const left = el("div");
    if (block.title) left.appendChild(el("h3", { class: "bx-card-title" }, block.title));
    if (block.description) left.appendChild(el("p", { class: "bx-card-desc" }, block.description));
    head.appendChild(left);
    head.appendChild(el("span", { class: "bx-badge bx-status-neutral" }, block.variant));
    card.appendChild(head);
  }

  const cellMap = new Map<string, MatrixCell>();
  for (const c of block.cells) {
    cellMap.set(`${c.row}::${c.col}`, c);
  }

  const wrap = el("div", { class: "bx-matrix-wrap" });
  const table = el("table", { class: "bx-matrix" });

  const thead = el("thead");
  const htr = el("tr");
  htr.appendChild(el("th"));
  for (const col of block.cols) {
    htr.appendChild(el("th", null, col));
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const detailBox = el("div", { class: "bx-matrix-detail", style: "display:none;" });

  const tbody = el("tbody");
  for (const row of block.rows) {
    const tr = el("tr");
    tr.appendChild(el("th", { class: "bx-matrix-rowhead" }, row));
    for (const col of block.cols) {
      const cell = cellMap.get(`${row}::${col}`);
      const td = el("td", {
        class: "bx-matrix-cell",
        style: cellStyle(block, cell),
        title: cell?.detail ?? "",
      });
      td.textContent = cell ? String(cell.label ?? cell.value) : "-";
      td.addEventListener("click", () => {
        detailBox.style.display = "block";
        detailBox.innerHTML = "";
        const top = el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;" });
        top.appendChild(el("strong", null, `${row} × ${col}: ${cell ? cell.value : "No data"}`));
        if (onFlag) {
          const btn = el("button", { class: "bx-btn bx-flag-btn", type: "button" }, "Flag cell");
          btn.addEventListener("click", () =>
            onFlag({ kind: "matrix-cell", label: `${row} × ${col}`, context: cell ?? { row, col } }),
          );
          top.appendChild(btn);
        }
        detailBox.appendChild(top);
        if (cell?.detail) {
          detailBox.appendChild(el("p", { style: "margin:6px 0 0;color:var(--text-muted);" }, cell.detail));
        }
        if (cell?.evidence) {
          detailBox.appendChild(el("pre", { class: "bx-code-block" }, cell.evidence));
        }
      });
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  card.append(wrap, detailBox);
  return card;
}
