// ---------------------------------------------------------------- plugin bridge

function post(msg) {
  parent.postMessage({ pluginMessage: msg }, "*");
}

function saveSettings() {
  post({ type: "save-settings", settings });
}

function versionLine() {
  if (!pluginInfo.version) return "";
  const loaded = pluginInfo.loadedAt
    ? new Date(pluginInfo.loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "";
  return `Agent v${pluginInfo.version} · build ${pluginInfo.build}${loaded ? ` · loaded ${loaded}` : ""}`;
}

const HINT = "Ask for anything on this board — e.g. “Make a retro with three sections and a few starter stickies” or “Group the selected stickies by theme.”";

// Empty state: one hint.
function welcome() {
  const div = document.createElement("div");
  div.className = "hint";
  div.textContent = HINT;
  els.log.append(div);
}

function clearHint() {
  for (const h of els.log.querySelectorAll(".hint")) h.remove();
}

function applyToolGate() {
  TOOLS = allTools.filter((t) => t.name !== "run_code" || settings.allowRunCode);
}

// code.js asks the panel to fetch image bytes (only hosts the manifest allows).
async function fetchForSandbox(msg) {
  try {
    // By design: create_image's url can name any image, and the sandbox has no
    // network of its own. Figma enforces the manifest's networkAccess list as
    // this iframe's CSP, so only those hosts are reachable. See ADR-0001.
    // codeql[js/client-side-request-forgery]
    const res = await fetch(msg.url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    post({ type: "fetch-result", id: msg.id, ok: true, bytes });
  } catch (error) {
    post({ type: "fetch-result", id: msg.id, ok: false, error: error.message });
  }
}

// Long strings (image base64) are shortened for the transcript.
function forDisplay(value) {
  return JSON.stringify(value, (key, v) => (typeof v === "string" && v.length > 2000 ? `…(${v.length} chars)` : v), 2);
}

function imagesOf(result) {
  return result && Array.isArray(result.images) ? result.images.filter((i) => typeof i.base64 === "string") : [];
}

// Tool result content for the model: export_png images become image blocks.
function toolResultContent(out) {
  if (!out.ok) return out.error;
  const images = imagesOf(out.result);
  if (images.length === 0) return JSON.stringify(out.result);
  const meta = Object.assign({}, out.result, {
    images: out.result.images.map((i) => Object.assign({}, i, { base64: undefined })),
  });
  const blocks = [{ type: "text", text: JSON.stringify(meta) }];
  for (const img of images) {
    if (img.base64.length > 5_000_000) {
      blocks.push({ type: "text", text: `Image ${img.id} is too large to attach (${img.bytes} bytes); export with a smaller maxDimension.` });
      continue;
    }
    blocks.push({ type: "image", source: { type: "base64", media_type: img.format === "JPG" ? "image/jpeg" : "image/png", data: img.base64 } });
  }
  return blocks;
}

// actor tags the board changes a call makes: "panel:<session>" for the
// panel's own agent, "agent:<name>" for calls relayed by the bridge.
// Relayed calls always run as "agent:<name>". The bridge stamps them that way,
// but the panel doesn't take its word for it: "panel:" calls get the panel's
// own exemptions (run_code without a per-call confirm, deleting what this
// panel made), which a relayed call must not.
function relayedActor(actor) {
  const name = typeof actor === "string" ? actor.replace(/^agent:/, "") : "";
  const clean = name.replace(/[^\w.-]/g, "").slice(0, 64);
  return `agent:${clean || "anonymous"}`;
}

// onStart receives the sandbox's id for the call, which cancelTool needs.
function runTool(name, input, actor, onStart) {
  const id = `t${++toolSeq}`;
  if (onStart) onStart(id);
  return new Promise((resolve) => {
    pendingTools.set(id, resolve);
    post({ type: "tool", id, name, input, actor: actor || `panel:${SESSION}` });
  });
}

function cancelTool(id) {
  post({ type: "cancel-tool", id });
}

// Requests to the sandbox's chat store (offline fallback) resolve on the
// next reply of the expected type.
const waiters = [];
function sandboxRequest(msg, replyType, match) {
  return new Promise((resolve, reject) => {
    const w = { replyType, match, resolve, reject };
    w.timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error("The plugin didn't answer")); }, 8000);
    waiters.push(w);
    post(msg);
  });
}
function settleWaiters(msg) {
  for (let i = 0; i < waiters.length; i++) {
    const w = waiters[i];
    if (msg.type === "chats-error" || (msg.type === w.replyType && (!w.match || w.match(msg)))) {
      waiters.splice(i, 1);
      clearTimeout(w.timer);
      if (msg.type === "chats-error") w.reject(new Error(msg.error || "Chat storage failed"));
      else w.resolve(msg);
      return;
    }
  }
}

window.onmessage = (event) => {
  // Plugin messages come from Figma, the frame hosting this panel (or the top
  // window when Figma nests it); ignore messages from any other window.
  if (event.source !== window.parent && event.source !== window.top) return;
  const msg = event.data && event.data.pluginMessage;
  if (!msg) return;
  if (msg.type === "init") {
    settings = Object.assign({}, settings, msg.settings);
    // Only the stamped address is in the manifest's allowlist, so a default
    // saved by an older panel on another port could never connect.
    if (settings.baseUrl === LEGACY_BASE) settings.baseUrl = DEFAULT_BASE;
    fileInfo = msg.file || {};
    boardId = msg.boardId || fileInfo.boardId || "";
    selection = msg.selection || [];
    pluginInfo = msg.plugin || {};
    allTools = Array.isArray(msg.tools) ? msg.tools : [];
    applyToolGate();
    effort = settings.effort || DEFAULT_EFFORT;
    els.baseUrl.value = settings.baseUrl;
    els.apiKey.value = settings.apiKey || "";
    delete settings.pairingCode; // pairing v1 leftover
    els.allowRunCode.checked = Boolean(settings.allowRunCode);
    els.remote.checked = Boolean(settings.remote);
    renderFigmaToken(msg.figmaToken);
    els.version.textContent = versionLine();
    els.version.hidden = els.versionSep.hidden = !els.version.textContent;
    applyWindowMode(settings.window && settings.window.mode === "compact" ? "compact" : "expanded", false);
    els.log.replaceChildren();
    welcome();
    showContext();
    if (Array.isArray(msg.chats)) { chats = msg.chats; renderChats(); }
    if (msg.problem) add("error", msg.problem);
    if (settings.remote) openBridge();
    refreshChats();
    connect();
  } else if (msg.type === "selection") {
    selection = msg.selection || [];
    showContext();
  } else if (msg.type === "page") {
    fileInfo = msg.file || fileInfo;
    selection = msg.selection || [];
    showContext();
    sendBoard();
  } else if (msg.type === "fetch") {
    fetchForSandbox(msg);
  } else if (msg.type === "figma-token") {
    renderFigmaToken(msg);
  } else if (msg.type === "tool-result") {
    const resolve = pendingTools.get(msg.id);
    const target = msg.result && msg.result.target;
    if (target && target.pageName && target.pageName !== agentPage) { agentPage = String(target.pageName); showContext(); }
    if (typeof resolve === "function") {
      pendingTools.delete(msg.id);
      resolve(msg);
    }
  } else if (msg.type === "changes") {
    // Board change feed from the sandbox; the bridge keeps it for agents.
    forwardChange(msg);
  } else if (msg.type === "chats" || msg.type === "chat" || msg.type === "chats-error") {
    if (msg.type === "chats" && !storeOnline && Array.isArray(msg.chats)) { chats = msg.chats; renderChats(); }
    settleWaiters(msg);
  }
};
