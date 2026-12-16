const { addStep, addTool, copyText } = (function disclosuresDomain() {
  // ---- disclosure rows: a button head + a lazily built, height-animated body.
  // Open state is remembered per key while the panel is open.
  const openRows = new Set();
  let rowSeq = 0;

  function animateBody(body, open) {
    for (const a of body.getAnimations()) a.cancel();
    body.style.overflow = "";
    if (reduceMotion.matches) { body.hidden = !open; return; }
    body.hidden = false;
    const h = `${body.scrollHeight}px`;
    body.style.overflow = "hidden";
    const frames = [{ height: "0px", opacity: 0 }, { height: h, opacity: 1 }];
    const a = body.animate(open ? frames : frames.reverse(), { duration: 180, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" });
    a.onfinish = () => { body.style.overflow = ""; if (!open) body.hidden = true; };
  }

  function disclosure(cls, key, build) {
    const wrap = document.createElement("div");
    wrap.className = `dz ${cls}`;
    const head = document.createElement("button");
    head.type = "button";
    head.className = "dz-head";
    head.setAttribute("aria-expanded", "false");
    const body = document.createElement("div");
    body.className = "dz-body";
    body.id = `dz${++rowSeq}`;
    body.hidden = true;
    head.setAttribute("aria-controls", body.id);
    wrap.append(head, body);
    let built = false;
    const d = {
      wrap, head, body, open: false,
      set(open, animate) {
        d.open = open;
        if (key) { if (open) openRows.add(key); else openRows.delete(key); }
        head.setAttribute("aria-expanded", String(open));
        wrap.classList.toggle("open", open);
        if (open && !built) { body.replaceChildren(); build(body); built = true; }
        if (animate) animateBody(body, open);
        else body.hidden = !open;
      },
      // Content changed (e.g. a result arrived): rebuild now if open, else on next open.
      rebuild() {
        if (d.open) { body.replaceChildren(); build(body); } else built = false;
      },
      restore() { if (key && openRows.has(key)) d.set(true, false); },
    };
    head.onclick = () => d.set(!d.open, true);
    return d;
  }

  // Pretty JSON with theme-colored keys/strings/numbers/literals.
  function highlightJson(text) {
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      out += escapeHtml(text.slice(last, m.index));
      const cls = m[1] ? (m[2] ? "j-k" : "j-s") : m[3] ? "j-b" : "j-n";
      out += `<span class="${cls}">${escapeHtml(m[1] || m[0])}</span>${m[2] ? escapeHtml(m[2]) : ""}`;
      last = re.lastIndex;
    }
    return out + escapeHtml(text.slice(last));
  }

  const IO_LINES = 40;
  function ioBlock(title, value, images) {
    const wrap = document.createElement("div");
    wrap.className = "io";
    const h = document.createElement("div");
    h.className = "io-title";
    h.textContent = title;
    wrap.append(h);
    const isJson = typeof value !== "string";
    const text = isJson ? forDisplay(value === undefined ? null : value) : value;
    const lines = text.split("\n");
    const pre = document.createElement("pre");
    const render = (all) => {
      const shown = all ? text : lines.slice(0, IO_LINES).join("\n");
      if (isJson) pre.innerHTML = highlightJson(shown);
      else pre.textContent = shown;
    };
    render(false);
    wrap.append(pre);
    if (lines.length > IO_LINES) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "more";
      more.textContent = `Show more (${lines.length - IO_LINES} lines)`;
      pre.tabIndex = -1;
      more.onclick = () => { render(true); more.remove(); pre.focus(); };
      wrap.append(more);
    }
    for (const img of images || []) {
      const el = document.createElement("img");
      el.alt = `Export${img.id ? ` of ${img.id}` : ""}`;
      el.src = `data:${img.format === "JPG" ? "image/jpeg" : "image/png"};base64,${img.base64}`;
      wrap.append(el);
    }
    return wrap;
  }

  // One tool call: running → dots + elapsed; done → past-tense label.
  // opts (a step with only this call): prefix for the label, and the step's
  // pre-tool text shown first in the body.
  function callRow(call, onChange, opts = {}) {
    const r = { status: "queued", started: 0, result: undefined, images: [] };
    const d = disclosure("call", call.id ? `c:${call.id}` : "", (body) => {
      if (opts.text) body.append(thoughtRow(opts.text, opts.textKey || ""));
      body.append(ioBlock("Request", call.input || {}));
      if (r.status === "ok" || r.status === "failed") body.append(ioBlock(r.status === "ok" ? "Response" : "Error", r.result, r.images));
      else {
        const w = document.createElement("div");
        w.className = "io-title";
        w.textContent = "Waiting for the response…";
        body.append(w);
      }
    });
    const ticker = () => { const t = d.head.querySelector(".dz-t"); if (t) t.textContent = secs(r.started); };
    r.present = toolLabel(call.name, call.input, "ing");
    r.paint = () => {
      const label = r.status === "ok" ? toolLabel(call.name, call.input, "ed")
        : r.status === "failed" ? toolLabel(call.name, call.input, "fail") : r.present;
      d.wrap.classList.toggle("failed", r.status === "failed");
      d.wrap.classList.toggle("pending", r.status === "queued");
      d.head.innerHTML = `${r.status === "failed" ? ICON_ERR : ""}<span class="dz-label"></span>${r.status === "running" ? `${DOTS}<span class="dz-t" aria-hidden="true"></span>` : ICON_CARET}`;
      d.head.querySelector(".dz-label").textContent = opts.prefix ? `${opts.prefix} · ${label}` : label;
      d.head.title = call.name;
      if (r.status === "running") ticker();
    };
    r.start = () => {
      r.status = "running";
      r.started = Date.now();
      tick(ticker, true);
      r.paint();
      onChange();
    };
    r.done = (ok, result, images) => {
      tick(ticker, false);
      r.status = ok ? "ok" : "failed";
      r.result = result;
      r.images = images && images.length ? images : ok ? imagesOf(result) : [];
      r.paint();
      d.rebuild();
      onChange();
    };
    r.d = d;
    r.paint();
    return r;
  }

  // Pre-tool text: one truncated line; its own caret shows it all.
  // Open, the full text renders as markdown beside the caret (links and copy
  // buttons can't live inside the toggle button).
  function thoughtRow(text, key) {
    const wrap = document.createElement("div");
    wrap.className = "thought-wrap";
    const full = document.createElement("div");
    full.className = "thought-md";
    setMarkdown(full, text);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "thought";
    const t = document.createElement("span");
    t.className = "thought-text";
    t.textContent = text.replace(/[`*_~#>|]+/g, "").replace(/\s+/g, " ").trim();
    b.append(t);
    b.insertAdjacentHTML("beforeend", ICON_CARET);
    wrap.append(full, b);
    const set = (open) => {
      b.setAttribute("aria-expanded", String(open));
      if (open) b.setAttribute("aria-label", "Collapse note"); else b.removeAttribute("aria-label");
      b.classList.toggle("open", open);
      wrap.classList.toggle("open", open);
      full.hidden = !open;
      if (key) { if (open) openRows.add(key); else openRows.delete(key); }
    };
    b.onclick = () => set(b.getAttribute("aria-expanded") !== "true");
    set(Boolean(key && openRows.has(key)));
    return wrap;
  }

  // One agent step: its tool calls behind a summary twirldown.
  function addStep({ text, calls, prefix, key }) {
    const rows = [];
    // Stopped mid-step: calls that never ran say so.
    const cancel = () => {
      for (const r of rows) if (r.status === "queued" || r.status === "running") r.done(false, "Not run: the user stopped the agent.");
    };
    // One call is its own row (one twirldown), not a group holding a same-named row.
    if (calls.length === 1) {
      const r = callRow(calls[0], () => {}, { prefix, text, textKey: key ? `t:${key}` : "" });
      rows.push(r);
      place(r.d.wrap);
      r.d.restore();
      return { rows, cancel };
    }
    let started = 0;
    const g = disclosure("step", key ? `g:${key}` : "", (body) => {
      if (text) body.append(thoughtRow(text, key ? `t:${key}` : ""));
      for (const r of rows) body.append(r.d.wrap);
    });
    const ticker = () => { const t = g.head.querySelector(".dz-t"); if (t) t.textContent = secs(started); };
    const paint = () => {
      const n = rows.length;
      if (n < calls.length) return;
      const done = rows.filter((r) => r.status === "ok" || r.status === "failed").length;
      const failed = rows.filter((r) => r.status === "failed").length;
      const runningNow = rows.some((r) => r.status === "running");
      if (runningNow && !started) { started = Date.now(); tick(ticker, true); }
      if (!runningNow) tick(ticker, false);
      let label;
      if (runningNow) label = n === 1 ? rows[0].present : `Running ${done + 1} of ${n} actions…`;
      else if (done < n) label = n === 1 ? rows[0].present : `${n} actions`;
      else if (n === 1) label = toolLabel(calls[0].name, calls[0].input, failed ? "fail" : "ed");
      else label = `Ran ${n} actions${failed ? ` · ${failed} failed` : ""}`;
      if (prefix) label = `${prefix} · ${label}`;
      g.wrap.classList.toggle("failed", failed > 0);
      g.head.innerHTML = `${failed ? ICON_ERR : ""}<span class="dz-label"></span>${runningNow ? `${DOTS}<span class="dz-t" aria-hidden="true"></span>` : ICON_CARET}`;
      g.head.querySelector(".dz-label").textContent = label;
      if (runningNow) ticker();
    };
    for (const c of calls) rows.push(callRow(c, paint));
    paint();
    place(g.wrap);
    g.restore();
    for (const r of rows) r.d.restore();
    return { rows, cancel };
  }

  // Bridge-relayed calls: a one-call step.
  function addTool(name, input, prefix) {
    const step = addStep({ calls: [{ name, input }], prefix });
    step.rows[0].start();
    return { done(ok, result) { step.rows[0].done(ok, result); } };
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* the iframe may block it */ }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }

  return { addStep, addTool, copyText };
})();
