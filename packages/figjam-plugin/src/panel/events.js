// ---------------------------------------------------------------- events

function send(source, fromKey) {
  const input = source === "compact" ? els.cprompt : els.prompt;
  const text = input.value.trim();
  if (running) {
    if (source === "main" && text) {
      input.value = "";
      autosize();
      queueMessage(text);
      closeChats();
      paintGo();
    } else if (!fromKey && abort) abort.abort();
    return;
  }
  if (!text || connState.state !== "ok") return;
  input.value = "";
  autosize();
  closeChats();
  // From the bar: open the panel so the conversation and live line show.
  if (source === "compact") applyWindowMode("expanded", true);
  runAgent(text);
}

// Something happened while collapsed (a reply, Claude Code activity): the
// bar's text area says it and the Expand button gets an unread dot.
let compactNote = "";
function compactNotify(text) {
  if (!document.body.classList.contains("compact")) return;
  compactNote = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!compactNote) return;
  els.expand.classList.add("unread");
  els.expand.setAttribute("aria-label", "Expand · new activity");
  if (running) els.cactivity.textContent = compactNote;
  paintInput();
}
function compactClear() {
  compactNote = "";
  els.expand.classList.remove("unread");
  els.expand.setAttribute("aria-label", "Expand");
}

// Grows by whole lines (UI3 multi-line field), up to 160px.
function autosize() {
  const ta = els.prompt;
  ta.style.height = "auto";
  const cs = getComputedStyle(ta);
  const lh = parseFloat(cs.lineHeight) || 20;
  const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const maxLines = Math.max(1, Math.floor((160 - pad) / lh));
  const lines = Math.min(maxLines, Math.max(2, Math.ceil((ta.scrollHeight - pad - 0.5) / lh)));
  ta.style.height = `${pad + lines * lh}px`;
}

els.go.onclick = () => onRound("main");
els.cgo.onclick = () => onRound("compact");
els.prompt.oninput = () => { autosize(); paintGo(); };
els.prompt.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send("main", true);
  }
};
els.cprompt.onkeydown = (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    send("compact");
  }
};
els.newChat.onclick = () => { closePops(); startNewChat(); };
els.remote.onchange = () => {
  settings.remote = els.remote.checked;
  saveSettings();
  if (settings.remote) enableBridge();
  else closeBridge();
};
els.allowRunCode.onchange = () => {
  settings.allowRunCode = els.allowRunCode.checked;
  applyToolGate();
  saveSettings();
  add("note", settings.allowRunCode ? "run_code is on: agents may run Plugin API code on this board." : "run_code is off.");
};
// Figma access token (comment tools). Write-only: it goes to the sandbox once
// on save and is never kept in `settings`, shown again, logged or sent to the
// bridge; the sandbox answers with {hasToken, last4} only.
function renderFigmaToken(status) {
  const s = status || {};
  els.figmaTokenStatus.textContent = s.error || (s.hasToken ? `Saved · ends in ${s.last4}` : "No token saved");
  els.figmaTokenStatus.classList.toggle("error", Boolean(s.error));
  els.figmaToken.placeholder = s.hasToken ? "Paste a new token to replace it" : "Paste a token";
  const clearHadFocus = document.activeElement === els.figmaTokenClear;
  els.figmaTokenClear.hidden = !s.hasToken;
  if (clearHadFocus && !s.hasToken) els.figmaToken.focus();
}
function saveFigmaToken() {
  const token = els.figmaToken.value.trim();
  els.figmaToken.value = "";
  if (!token) return renderFigmaToken({ error: "Paste a token first." });
  post({ type: "figma-token-save", token });
}
els.figmaTokenSave.onclick = saveFigmaToken;
els.figmaTokenClear.onclick = () => post({ type: "figma-token-clear" });
els.figmaToken.onkeydown = (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    saveFigmaToken();
  }
};
els.figmaTokenLink.onclick = (e) => {
  e.preventDefault();
  post({ type: "open-external", url: els.figmaTokenLink.href });
};
els.saveSettings.onclick = () => {
  settings.baseUrl = els.baseUrl.value.trim().replace(/\/+$/, "") || DEFAULT_BASE;
  settings.apiKey = els.apiKey.value.trim();
  saveSettings();
  if (els.figmaToken.value.trim()) saveFigmaToken();
  closePops();
  connectFails = 0;
  connState.state = "";
  net.maximal = { s: "checking" };
  connect();
  // A bridge that's waiting to retry gets an immediate attempt too.
  if (settings.remote) resumeBridge();
};

setRunning(false);
showModel();
renderChats();
post({ type: "init" });
