const ICON_X = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 2l6 6M8 2L2 8"/></svg>';
const ICON_PLUS = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M5 1.5v7M1.5 5h7"/></svg>';

// The hint above the input says what the next message carries: the
// selection (as JSON, see selectionContext) or just the page.
// The page the agent last acted on (tool results' target.pageName).
let agentPage = "";

// Empty when there's nothing to say: the row folds to zero height.
function showContext() {
  const key = selection.map((n) => n.id || n.name || "").join(",");
  if (key !== selKey) { selKey = key; ctxExcluded = false; }
  const n = selection.length;
  const away = agentPage && fileInfo.page && agentPage !== fileInfo.page ? `Agent is working on ${agentPage}` : "";
  els.ctxRow.classList.toggle("on", n > 0 && !ctxExcluded);
  els.ctxRow.classList.toggle("empty", n === 0 && !away);
  els.ctxX.hidden = n === 0;
  if (n === 0) {
    els.ctx.textContent = away;
    els.ctx.title = away ? `${away}; you're viewing ${fileInfo.page}.` : "";
    return;
  }
  els.ctx.textContent = `${n} selected · ${ctxExcluded ? "not included" : "included with your message"}${away ? ` · ${away}` : ""}`;
  const lines = selection.slice(0, 10).map((x) => {
    const label = String(x.text || x.name || x.id || "").replace(/\s+/g, " ").slice(0, 60);
    return `• ${x.type ? `${String(x.type).toLowerCase().replace(/_/g, " ")}: ` : ""}${label}`;
  });
  if (n > 10) lines.push(`…and ${n - 10} more`);
  els.ctx.title = `${ctxExcluded ? "Not sent" : "Sent with your next message"}:\n${lines.join("\n")}`;
  els.ctxX.innerHTML = ctxExcluded ? ICON_PLUS : ICON_X;
  const action = ctxExcluded ? "Include the selection with your message" : "Don't include the selection";
  els.ctxX.title = action;
  els.ctxX.setAttribute("aria-label", action);
}

els.ctxX.onclick = () => {
  ctxExcluded = !ctxExcluded;
  showContext();
};

function selectionContext() {
  return selection.length && !ctxExcluded
    ? `\n\n[Current selection: ${JSON.stringify(selection).slice(0, 4000)}]`
    : "";
}

function setActivity(text) {
  els.cactivity.textContent = text ? `${text}…` : "Working…";
  if (running) liveSet(text || "Thinking");
}

function setRunning(on) {
  running = on;
  els.cprompt.hidden = on;
  els.cactivity.hidden = !on;
  els.newChat.disabled = on;
  if (on) setActivity("Thinking");
  else liveStop();
  paintInput();
}
