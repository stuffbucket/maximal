// ---------------------------------------------------------------- nav

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Only <mark> survives from the bridge's FTS snippet.
function snippetHtml(s) {
  return escapeHtml(s).replace(/&lt;(\/?)mark&gt;/g, "<$1mark>");
}

function toMs(t) {
  return typeof t === "number" ? t : Date.parse(t || "") || 0;
}

const RTF = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function ago(t) {
  const ms = toMs(t);
  if (!ms) return "";
  const s = (ms - Date.now()) / 1000;
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [v, unit] = a < 3600 ? [s / 60, "minute"] : a < 86400 ? [s / 3600, "hour"]
    : a < 86400 * 30 ? [s / 86400, "day"] : a < 86400 * 365 ? [s / (86400 * 30), "month"] : [s / (86400 * 365), "year"];
  return RTF.format(Math.round(v) || -1, unit);
}

let renamingId = null;

function renderChats() {
  const list = searchResults || chats;
  els.navLabel.textContent = searchResults ? `${list.length} result${list.length === 1 ? "" : "s"}` : "";
  els.navLabel.hidden = !searchResults;
  els.chatList.replaceChildren();
  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "nav-empty";
    empty.textContent = searchResults ? "No matching chats." : "No chats yet.";
    els.chatList.append(empty);
    return;
  }
  for (const c of list) {
    const row = document.createElement("div");
    row.className = `chat-row${chat && chat.id === c.id ? " active" : ""}`;
    if (renamingId === c.id) {
      const input = document.createElement("input");
      input.value = c.title || "";
      input.setAttribute("aria-label", "Chat title");
      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        renamingId = null;
        const title = input.value.trim();
        if (commit && title && title !== c.title) {
          c.title = title;
          if (chat && chat.id === c.id) { chat.title = title; setChatTitle(); }
          store.rename(c.id, title).catch((e) => add("error", `Rename failed: ${e.message}`));
        }
        renderChats();
      };
      input.onkeydown = (e) => {
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      };
      input.onblur = () => finish(true);
      row.append(input);
      els.chatList.append(row);
      setTimeout(() => { input.focus(); input.select(); });
      continue;
    }
    const open = document.createElement("button");
    open.className = "open";
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = c.title || "Untitled";
    const s = document.createElement("span");
    s.className = "s";
    if (c.snippet) s.innerHTML = snippetHtml(c.snippet);
    else s.textContent = ago(c.updatedAt);
    open.append(t, s);
    open.title = c.title || "";
    open.onclick = () => openChat(c.id);
    const more = document.createElement("button");
    more.className = "icon more";
    more.setAttribute("aria-label", "Chat actions");
    more.setAttribute("aria-haspopup", "menu");
    more.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="4" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12" cy="8" r="1"/></svg>';
    more.onclick = (e) => { e.stopPropagation(); openRowMenu(c, more); };
    row.append(open, more);
    els.chatList.append(row);
  }
}

let rowMenuChat = null;
let rowMenuAnchor = null;
let deleteArmed = false;

function openRowMenu(c, anchor) {
  closePops();
  rowMenuChat = c;
  rowMenuAnchor = anchor;
  deleteArmed = false;
  $("rowDelete").textContent = "Delete";
  anchor.setAttribute("aria-expanded", "true");
  popOpener = anchor;
  placePop(els.rowMenu, anchor, "below");
  focusFirst(els.rowMenu);
}

$("rowRename").onclick = () => {
  const c = rowMenuChat;
  closePops();
  if (!c) return;
  renamingId = c.id;
  renderChats();
};
// Figma blocks confirm(), so delete asks for a second click.
$("rowDelete").onclick = (e) => {
  e.stopPropagation();
  const c = rowMenuChat;
  if (!c) return;
  if (!deleteArmed) {
    deleteArmed = true;
    $("rowDelete").textContent = "Click again to delete";
    $("rowDelete").focus();
    return;
  }
  closePops();
  if (running && chat && chat.id === c.id) return;
  store.remove(c.id).then(() => {
    if (searchResults) searchResults = searchResults.filter((r) => r.id !== c.id);
    if (chat && chat.id === c.id) startNewChat();
    else renderChats();
  }).catch((err) => add("error", `Delete failed: ${err.message}`));
};

let searchTimer = null;
let searchSeq = 0;
els.search.oninput = () => {
  clearTimeout(searchTimer);
  const q = els.search.value.trim();
  if (!q) { searchResults = null; renderChats(); return; }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    try {
      const results = await store.search(q);
      if (seq === searchSeq && els.search.value.trim()) { searchResults = results; renderChats(); }
    } catch (error) {
      if (seq === searchSeq) { searchResults = []; renderChats(); }
    }
  }, 250);
};
