const { addAssistant, renderTranscript } = (function historyDomain() {
  // The agent's final prose, with a muted copy + relative-time footer.
  function addAssistant(text, at) {
    const wrap = document.createElement("div");
    wrap.className = "answer";
    const div = document.createElement("div");
    div.className = "msg assistant";
    setMarkdown(div, text);
    const foot = document.createElement("div");
    foot.className = "msg-foot";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.title = "Copy";
    copy.setAttribute("aria-label", "Copy message");
    copy.innerHTML = ICON_COPY;
    copy.onclick = async () => {
      if (!(await copyText(text))) return;
      copy.innerHTML = ICON_CHECK;
      setTimeout(() => { copy.innerHTML = ICON_COPY; }, 1200);
    };
    foot.append(copy);
    if (at) {
      const t = document.createElement("time");
      t.dataset.t = String(at);
      t.dateTime = new Date(at).toISOString();
      // The relative label re-ticks every 30 s; keep it out of the live log.
      const rel = document.createElement("span");
      rel.setAttribute("aria-hidden", "true");
      rel.textContent = ago(at);
      const abs = document.createElement("span");
      abs.className = "sr";
      abs.textContent = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      t.append(rel, abs);
      foot.append(t);
    }
    wrap.append(div, foot);
    place(wrap);
    return div;
  }

  const CONTEXT_RE = /\n\n\[Current selection: [\s\S]*\]$/;

  function blockText(content) {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.filter((b) => b && b.type === "text").map((b) => b.text).join("\n");
  }

  function blockImages(content) {
    if (!Array.isArray(content)) return [];
    return content.filter((b) => b && b.type === "image" && b.source && b.source.data)
      .map((b) => ({ format: b.source.media_type === "image/jpeg" ? "JPG" : "PNG", base64: b.source.data }));
  }

  // Rebuild the transcript from a saved Messages API array.
  function renderTranscript() {
    liveStop();
    els.log.replaceChildren();
    queue = [];
    const results = new Map();
    for (const m of messages) {
      if (m.role === "user" && Array.isArray(m.content)) {
        for (const b of m.content) if (b && b.type === "tool_result") results.set(b.tool_use_id, b);
      }
    }
    for (const m of messages) {
      if (m.role === "user") {
        // Text blocks after tool results are messages queued while the agent ran.
        const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];
        for (const b of blocks) {
          if (!b || b.type !== "text") continue;
          const text = String(b.text || "").replace(CONTEXT_RE, "").trim();
          if (text) add("user", text);
        }
      } else if (m.role === "assistant" && Array.isArray(m.content)) {
        const text = m.content.filter((b) => b && b.type === "text" && b.text.trim()).map((b) => b.text.trim()).join("\n\n");
        const uses = m.content.filter((b) => b && b.type === "tool_use");
        if (uses.length === 0) {
          if (text) addAssistant(text);
          continue;
        }
        const step = addStep({ text, calls: uses, key: uses[0].id });
        uses.forEach((u, i) => {
          const r = results.get(u.id);
          if (!r) return step.rows[i].done(false, "No result");
          const raw = blockText(r.content);
          let value = raw;
          try { value = JSON.parse(raw); } catch { /* keep text */ }
          step.rows[i].done(!r.is_error, value, blockImages(r.content));
        });
      }
    }
    if (messages.length === 0) welcome();
    setActivity("");
    scrollDown();
  }

  return { addAssistant, renderTranscript };
})();
