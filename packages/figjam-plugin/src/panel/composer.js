// ---------------------------------------------------------------- Maximal

function headers() {
  const h = { "content-type": "application/json", "anthropic-version": "2023-06-01" };
  if (settings.apiKey) h["x-api-key"] = settings.apiKey;
  return h;
}

function setStatus(text, state, short) {
  connState = { text, state: state || "", short: short || text };
  paintInput();
}

// State lives in the input: placeholder + enabled, and the send/stop or
// Reconnect button. Maximal trouble disables the input; bridge trouble only
// changes the placeholder (the agent still works).
function placeholderFor(compact) {
  if (running) return compact ? "Working…" : "Working… add a message or press Stop";
  if (connState.state !== "ok") { const m = maximalIssue(); return m ? m.text : connState.short; }
  if (netShown) return netShown.text;
  if (compact && compactNote) return compactNote;
  return compact ? "Ask the agent…" : "Ask the agent to work on this board…";
}

function paintInput() {
  const ok = connState.state === "ok";
  els.prompt.disabled = !ok && !running;
  const p = placeholderFor(false);
  if (els.prompt.placeholder !== p) els.prompt.placeholder = p;
  els.prompt.title = ok || running ? "" : connState.text;
  els.cprompt.disabled = !ok && !running;
  const cp = placeholderFor(true);
  if (els.cprompt.placeholder !== cp) els.cprompt.placeholder = cp;
  els.cprompt.title = ok ? "" : connState.text;
  paintGo();
}

const ICON_RECONNECT = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.3-3.2"/><path d="M11.5 2v3h-3"/></svg>';
const setIcon = (b, key, html) => { if (b.dataset.icon !== key) { b.dataset.icon = key; b.innerHTML = html; } };

// Maximal is down and nothing runs: the round button reconnects instead.
const reconnectMode = () => !running && connState.state !== "ok";

function paintGo() {
  if (reconnectMode()) {
    const busy = net.maximal.s === "checking" || (net.maximal.s === "down" && !net.maximal.nextAt);
    for (const b of [els.go, els.cgo]) {
      b.classList.remove("stop");
      b.classList.add("reconnect");
      setIcon(b, busy ? "dots" : "reconnect", busy ? DOTS : ICON_RECONNECT);
      // aria-disabled keeps focus on the button while it retries.
      b.disabled = false;
      b.setAttribute("aria-disabled", String(busy));
      b.title = busy ? "Reconnecting…" : "Reconnect now";
      b.setAttribute("aria-label", busy ? "Reconnecting" : "Reconnect now");
    }
    return;
  }
  for (const b of [els.go, els.cgo]) { b.classList.remove("reconnect"); b.removeAttribute("aria-disabled"); }
  const stop = running && !els.prompt.value.trim();
  const label = stop ? "Stop" : running ? "Queue message (↩)" : "Send (↩)";
  setIcon(els.go, stop ? "stop" : "send", stop ? ICON_STOP : ICON_SEND);
  els.go.classList.toggle("stop", stop);
  els.go.title = label;
  els.go.setAttribute("aria-label", stop ? "Stop" : running ? "Queue message" : "Send");
  els.go.disabled = false;
  setIcon(els.cgo, running ? "stop" : "send", running ? ICON_STOP : ICON_SEND);
  els.cgo.classList.toggle("stop", running);
  els.cgo.title = running ? "Stop" : "Send";
  els.cgo.setAttribute("aria-label", running ? "Stop" : "Send");
  els.cgo.disabled = false;
}

function onRound(source) {
  const b = source === "compact" ? els.cgo : els.go;
  if (b.classList.contains("reconnect")) {
    if (b.getAttribute("aria-disabled") !== "true") retryNow();
    return;
  }
  send(source);
}

function modelName(id) {
  const m = models.find((x) => x.id === id);
  return m ? m.name : id || "No model";
}

function effortName(e) {
  const hit = EFFORTS.find((x) => x[0] === e);
  return hit ? hit[1] : e;
}

// "Claude Sonnet 5.5" → "Sonnet 5.5"; other vendors keep their display name.
function chipLabel() {
  return modelId ? `${modelName(modelId).replace(/^Claude\s+/, "")} · ${effortName(effort)}` : "No model";
}

function showModel() {
  const label = chipLabel();
  els.modelLabel.textContent = label;
  els.modelBtn.setAttribute("aria-label", modelId ? `Model: ${label}` : "Model: none");
  els.modelBtn.title = modelId ? `Model: ${label}\n${modelId}` : connState.text;
}
