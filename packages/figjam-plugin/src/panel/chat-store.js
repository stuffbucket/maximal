const { store, settleChatReply, failChatReplies, refreshChats, ensureChat, saveChat, setChatTitle, editChatTitle, startNewChat, openChat } = (function chatStoreDomain() {
  // ---------------------------------------------------------------- chat store
  //
  // Primary: the paired bridge socket (SQLite on disk), {type:"chats", op,
  // reqId} -> {type:"chats-reply", reqId, ok, ...}. Fallback (socket not paired,
  // or no reply in 10 s): the sandbox's figma.clientStorage via chat-* messages.

  const chatReplies = new Map(); // reqId -> { resolve, reject, timer }
  let chatReqSeq = 0;

  function bridgeChats(op, args) {
    return new Promise((resolve, reject) => {
      const ws = pairedSocket();
      if (!ws) return reject(new Error("Bridge not paired"));
      const reqId = `q${++chatReqSeq}`;
      const timer = setTimeout(() => { chatReplies.delete(reqId); reject(new Error("The bridge didn't answer")); }, 10000);
      chatReplies.set(reqId, { resolve, reject, timer });
      ws.send(JSON.stringify(Object.assign({ type: "chats", op, reqId }, args || {})));
    }).then((body) => { storeOnline = true; return body; });
  }

  function settleChatReply(msg) {
    const w = chatReplies.get(msg.reqId);
    if (!w) return;
    chatReplies.delete(msg.reqId);
    clearTimeout(w.timer);
    if (msg.ok) return w.resolve(msg);
    const err = new Error(msg.error || "Chat storage failed");
    err.status = msg.status || 500;
    w.reject(err);
  }

  // The socket closed: pending requests fall back to the sandbox store.
  function failChatReplies() {
    for (const [reqId, w] of chatReplies) { clearTimeout(w.timer); w.reject(new Error("Bridge disconnected")); chatReplies.delete(reqId); }
  }

  // No paired bridge (or it timed out) → fall back; an error reply from a live bridge is real.
  function offline(error) {
    if (error && error.status) return false;
    storeOnline = false;
    return true;
  }

  const store = {
    async list() {
      try { return (await bridgeChats("list", { boardId })).chats || []; }
      catch (e) { if (!offline(e)) throw e; return (await sandboxRequest({ type: "chats-list" }, "chats")).chats || []; }
    },
    async search(q) {
      try { return (await bridgeChats("search", { q, boardId })).results || []; }
      catch (e) {
        if (!offline(e)) throw e;
        const needle = q.toLowerCase();
        return chats.filter((c) => (c.title || "").toLowerCase().includes(needle));
      }
    },
    async load(id) {
      try { return (await bridgeChats("get", { id })).chat; }
      catch (e) {
        if (!offline(e)) throw e;
        const r = await sandboxRequest({ type: "chat-load", id }, "chat", (m) => m.id === id);
        if (!r.chat) throw new Error(r.error || "Chat not found");
        return r.chat;
      }
    },
    async save(record) {
      try {
        const body = await bridgeChats("put", { id: record.id, chat: record });
        upsertChat(body.chat);
      } catch (e) {
        if (!offline(e)) throw e;
        chats = (await sandboxRequest({ type: "chat-save", chat: record }, "chats")).chats || chats;
        renderChats();
      }
    },
    async rename(id, title) {
      try { upsertChat((await bridgeChats("rename", { id, title })).chat); }
      catch (e) {
        if (!offline(e)) throw e;
        chats = (await sandboxRequest({ type: "chat-rename", id, title }, "chats")).chats || chats;
        renderChats();
      }
    },
    async remove(id) {
      try { await bridgeChats("delete", { id }); chats = chats.filter((c) => c.id !== id); renderChats(); }
      catch (e) {
        if (!offline(e)) throw e;
        chats = (await sandboxRequest({ type: "chat-delete", id }, "chats")).chats || chats;
        renderChats();
      }
    },
  };

  function upsertChat(entry) {
    if (!entry || !entry.id) return;
    chats = [entry].concat(chats.filter((c) => c.id !== entry.id));
    chats.sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));
    renderChats();
  }

  async function refreshChats() {
    try { chats = await store.list(); renderChats(); }
    catch (error) { console.warn("chats", error); }
  }

  function newChatId() {
    return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function titleFrom(text) {
    const t = text.replace(/\s+/g, " ").trim();
    return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t;
  }

  // Saves run one at a time so an older snapshot never lands after a newer one.
  let saveChain = Promise.resolve();
  function saveChat() {
    if (!chat || messages.length === 0) return;
    const record = {
      id: chat.id, title: chat.title, createdAt: chat.createdAt, model: modelId, effort,
      boardId, boardName: fileInfo.name || "", messages: messages.slice(),
    };
    saveChain = saveChain.then(() => store.save(record)).catch((error) => console.warn("chat save failed", error));
  }

  // Title typed in the header before the chat exists; the first send uses it.
  let pendingTitle = "";

  function setChatTitle() {
    els.chatTitle.textContent = chat ? chat.title : (pendingTitle || "New chat");
    els.chatTitle.title = "Rename chat";
  }

  function editChatTitle() {
    if (els.chatTitle.hidden) return;
    const input = document.createElement("input");
    input.id = "titleInput";
    input.value = chat ? chat.title : pendingTitle;
    input.placeholder = "New chat";
    input.spellcheck = false;
    input.setAttribute("aria-label", "Chat title");
    els.chatTitle.hidden = true;
    els.chatTitle.after(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit, refocus) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      input.remove();
      els.chatTitle.hidden = false;
      if (commit && title) {
        if (!chat) pendingTitle = title;
        else if (title !== chat.title) {
          chat.title = title;
          const c = chats.find((x) => x.id === chat.id);
          if (c) {
            c.title = title;
            renderChats();
            store.rename(chat.id, title).catch((e) => add("error", `Rename failed: ${e.message}`));
          } else saveChat();
        }
      }
      setChatTitle();
      if (refocus) els.chatTitle.focus();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
      else if (e.key === "Escape") { e.stopPropagation(); finish(false, true); }
    };
    input.onblur = () => finish(true, false);
  }

  function startNewChat() {
    if (running) return;
    messages = [];
    chat = null;
    pendingTitle = "";
    setChatTitle();
    agentPage = "";
    showContext();
    chipSetIdle(false);
    els.log.replaceChildren();
    welcome();
    renderChats();
    closeChats();
    els.prompt.focus();
  }

  async function openChat(id) {
    if (running) return;
    closeChats();
    try {
      const record = await store.load(id);
      chat = { id: record.id, title: record.title || "Untitled", createdAt: record.createdAt };
      messages = Array.isArray(record.messages) ? record.messages : [];
      if (record.model && models.some((m) => m.id === record.model)) modelId = record.model;
      if (record.effort) effort = record.effort;
      showModel();
      chipSetIdle(messages.length > 0);
      setChatTitle();
      renderTranscript();
      renderChats();
    } catch (error) {
      add("error", `Couldn't open that chat: ${error.message}`);
    }
  }

  function ensureChat(userText) {
    if (!chat) {
      chat = { id: newChatId(), title: pendingTitle || titleFrom(userText), createdAt: new Date().toISOString() };
      pendingTitle = "";
      setChatTitle();
    }
  }

  return { store, settleChatReply, failChatReplies, refreshChats, ensureChat, saveChat, setChatTitle, editChatTitle, startNewChat, openChat };
})();
