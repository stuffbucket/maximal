const { applyWindowMode } = (function windowModeDomain() {
  // ---------------------------------------------------------------- window

  function windowSize() {
    const w = settings.window || {};
    return {
      width: Math.min(1400, Math.max(320, Number(w.width) || DEFAULT_WINDOW.width)),
      height: Math.min(1200, Math.max(360, Number(w.height) || DEFAULT_WINDOW.height)),
    };
  }

  function applyWindowMode(mode, resize) {
    const size = windowSize();
    settings.window = { mode, width: size.width, height: size.height };
    document.body.classList.toggle("compact", mode === "compact");
    if (mode !== "compact") compactClear();
    closePops(false);
    closeChats(false);
    if (!resize) return;
    post(Object.assign({ type: "resize", anchor: true }, mode === "compact" ? COMPACT : size));
    saveSettings();
    setTimeout(() => (mode === "compact" ? els.cprompt : els.prompt).focus(), 50);
  }

  els.collapse.onclick = () => {
    els.cprompt.value = els.prompt.value.replace(/\s+/g, " ");
    applyWindowMode("compact", true);
  };
  els.expand.onclick = () => {
    if (els.cprompt.value.trim()) els.prompt.value = els.cprompt.value;
    applyWindowMode("expanded", true);
  };

  // Corner grip: drag resizes the window (throttled), the size persists on release.
  (() => {
    let start = null;
    let pending = null;
    let timer = null;
    const flush = () => {
      timer = null;
      if (pending) post(Object.assign({ type: "resize" }, pending));
    };
    els.grip.onpointerdown = (e) => {
      e.preventDefault();
      els.grip.setPointerCapture(e.pointerId);
      start = { x: e.screenX, y: e.screenY, w: window.innerWidth, h: window.innerHeight };
    };
    els.grip.onpointermove = (e) => {
      if (!start) return;
      pending = {
        width: Math.round(Math.min(1400, Math.max(320, start.w + e.screenX - start.x))),
        height: Math.round(Math.min(1200, Math.max(360, start.h + e.screenY - start.y))),
      };
      if (!timer) timer = setTimeout(flush, 33);
    };
    const end = () => {
      if (!start) return;
      start = null;
      clearTimeout(timer);
      flush();
      if (pending) {
        settings.window = { mode: "expanded", width: pending.width, height: pending.height };
        saveSettings();
      }
      pending = null;
    };
    els.grip.onpointerup = end;
    els.grip.onpointercancel = end;
  })();

  return { applyWindowMode };
})();
