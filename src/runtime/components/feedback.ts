import { el } from "../utils.ts";

export interface FlaggedItem {
  kind: string;
  label: string;
  context?: unknown;
}

export interface FeedbackController {
  drawer: HTMLElement;
  openWithFlag: (item: FlaggedItem) => void;
  toggle: () => void;
}

export function createFeedbackController(sessionId: string | null): FeedbackController {
  const flagged: FlaggedItem[] = [];
  const drawer = el("div", { class: "bx-drawer" });

  const header = el(
    "div",
    { style: "display:flex;justify-content:space-between;align-items:center;" },
    el("strong", null, "Flag / Ask Agent"),
  );
  const closeBtn = el("button", { class: "bx-btn bx-btn-sm", type: "button" }, "Close");
  closeBtn.addEventListener("click", () => drawer.classList.remove("open"));
  header.appendChild(closeBtn);

  const flagList = el("div", { class: "bx-flag-list" });
  const textarea = el("textarea", {
    placeholder: "Ask a follow-up question or request a deeper drill-down...",
  }) as HTMLTextAreaElement;
  const statusMsg = el("div", { style: "font-size:12px;color:var(--text-subtle);" });

  const actions = el("div", { style: "display:flex;justify-content:flex-end;gap:8px;" });
  const clearBtn = el("button", { class: "bx-btn bx-btn-sm", type: "button" }, "Clear");
  clearBtn.addEventListener("click", () => {
    flagged.length = 0;
    textarea.value = "";
    statusMsg.textContent = "";
    renderFlags();
  });

  const sendBtn = el("button", { class: "bx-btn bx-btn-primary bx-btn-sm", type: "button" }, "Send to Agent");
  sendBtn.addEventListener("click", async () => {
    const prompt = textarea.value.trim();
    if (!prompt && flagged.length === 0) return;

    if (!sessionId) {
      statusMsg.textContent = "Offline mode: open via `brief-xd <file>` to send live prompts to an agent.";
      return;
    }

    sendBtn.setAttribute("disabled", "true");
    statusMsg.textContent = "Sending...";
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, prompt, flagged }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      flagged.length = 0;
      textarea.value = "";
      renderFlags();
      statusMsg.textContent = "Sent! Waiting for agent...";
    } catch (err) {
      statusMsg.textContent = `Failed to send: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      sendBtn.removeAttribute("disabled");
    }
  });
  actions.append(clearBtn, sendBtn);

  drawer.append(header, flagList, textarea, statusMsg, actions);

  function renderFlags(): void {
    flagList.innerHTML = "";
    for (let i = 0; i < flagged.length; i++) {
      const item = flagged[i]!;
      const pill = el(
        "div",
        { class: "bx-flag-pill" },
        el("span", null, `[${item.kind}] ${item.label}`),
      );
      const rm = el("button", { class: "bx-btn bx-btn-sm", type: "button", style: "padding:0 5px;" }, "×");
      rm.addEventListener("click", () => {
        flagged.splice(i, 1);
        renderFlags();
      });
      pill.appendChild(rm);
      flagList.appendChild(pill);
    }
  }

  return {
    drawer,
    openWithFlag(item: FlaggedItem) {
      flagged.push(item);
      renderFlags();
      drawer.classList.add("open");
      textarea.focus();
    },
    toggle() {
      drawer.classList.toggle("open");
    },
  };
}
