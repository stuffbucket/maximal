const { reduceMotion, reveal, openChats, closeChats } = (function chatRevealDomain() {
  // ---------------------------------------------------------------- chats reveal
  //
  // Default: header / conversation / selection hint + input; the chats list
  // waits below the bottom edge. Scrolling down past the end of the
  // conversation (with a little resistance) slides the stack up until the
  // input sits under the header and the chats list fills the rest.

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const reveal = { open: false, off: 0, pull: 0, idle: null };
  const PULL_DEAD = 48; // px of wheel delta ignored before anything moves
  const PULL_DAMP = 0.55;
  const PULL_SNAP = 72; // visual px past which a release opens (or closes)

  function revealMax() {
    return els.log.offsetHeight;
  }

  // Wheel delta → visual offset: dead zone, then damped, then 1:1.
  function damped(pull, dead) {
    const r = pull - dead;
    if (r <= 0) return 0;
    if (r * PULL_DAMP <= PULL_SNAP) return r * PULL_DAMP;
    return PULL_SNAP + (r - PULL_SNAP / PULL_DAMP);
  }

  function setOff(px, animate) {
    reveal.off = Math.max(0, Math.min(revealMax(), px));
    els.stack.style.transition = animate && !reduceMotion.matches ? "transform 280ms var(--ease-out)" : "none";
    els.stack.style.transform = reveal.off ? `translateY(${-reveal.off}px)` : "";
  }

  function openChats(animate = true) {
    clearTimeout(reveal.idle);
    reveal.open = true;
    reveal.pull = 0;
    els.chats.inert = false;
    els.chatsHandle.setAttribute("aria-expanded", "true");
    els.chatsHandle.setAttribute("aria-label", "Hide chats");
    setOff(revealMax(), animate);
  }

  function closeChats(animate = true) {
    clearTimeout(reveal.idle);
    const was = reveal.open || reveal.off > 0;
    reveal.open = false;
    reveal.pull = 0;
    // Focus inside the list would be lost when it goes inert: hand it to the handle.
    if (els.chats.contains(document.activeElement)) els.chatsHandle.focus({ preventScroll: true });
    els.chats.inert = true;
    els.chatsHandle.setAttribute("aria-expanded", "false");
    els.chatsHandle.setAttribute("aria-label", "Show chats");
    if (was) setOff(0, animate);
  }

  function settleSoon(fn) {
    clearTimeout(reveal.idle);
    reveal.idle = setTimeout(fn, 160);
  }

  // Friction: only a scroll gesture that STARTS with the conversation already
  // at its end (or with nothing to scroll) may pull the chats up. A gesture that
  // scrolls the conversation down to its end stops there; the user lets it come
  // to rest and scrolls again. A gesture is a run of wheel events (trackpad
  // momentum included) without a pause longer than GESTURE_GAP.
  const GESTURE_GAP = 250;
  const gesture = { last: 0, mayPull: false };

  function noteGesture() {
    const now = performance.now();
    if (now - gesture.last > GESTURE_GAP) {
      const log = els.log;
      const scrollable = log.scrollHeight > log.clientHeight + 2;
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 2;
      gesture.mayPull = !scrollable || atEnd;
    }
    gesture.last = now;
  }

  els.stage.addEventListener("wheel", (e) => {
    if (document.body.classList.contains("compact") || e.ctrlKey) return;
    noteGesture();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const max = revealMax();
    if (!reveal.open) {
      const log = els.log;
      const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 2;
      if (reveal.pull === 0 && (dy <= 0 || !atBottom || !gesture.mayPull)) return;
      e.preventDefault();
      reveal.pull = Math.max(0, reveal.pull + dy);
      setOff(damped(reveal.pull, PULL_DEAD), false);
      if (reveal.off >= max) return openChats(false);
      settleSoon(() => (reveal.off > PULL_SNAP ? openChats() : closeChats()));
      return;
    }
    // Open: the list scrolls normally; scrolling up past its top heads back.
    const inList = e.target.closest && e.target.closest("#chatList");
    const listAtTop = !inList || els.chatList.scrollTop <= 0;
    if (reveal.pull === 0 && (dy >= 0 || !listAtTop)) return;
    e.preventDefault();
    reveal.pull = Math.max(0, reveal.pull - dy);
    setOff(max - damped(reveal.pull, PULL_DEAD / 2), false);
    if (reveal.off <= 0) return closeChats(false);
    settleSoon(() => (max - reveal.off > PULL_SNAP ? closeChats() : openChats()));
  }, { passive: false });

  els.chatsHandle.onclick = () => (reveal.open ? closeChats() : openChats());

  // Keep the input pinned under the header when it grows or the window resizes.
  new ResizeObserver(() => {
    els.stage.style.setProperty("--composer-h", `${els.composer.offsetHeight}px`);
    if (reveal.open) setOff(revealMax(), false);
  }).observe(els.composer);
  new ResizeObserver(() => { if (reveal.open) setOff(revealMax(), false); }).observe(els.stage);

  // Scrollbar thumbs show while scrolling (and on hover, in CSS).
  for (const el of [els.log, els.chatList]) {
    let t = null;
    el.addEventListener("scroll", () => {
      el.classList.add("scrolling");
      clearTimeout(t);
      t = setTimeout(() => el.classList.remove("scrolling"), 900);
    }, { passive: true });
  }

  return { reduceMotion, reveal, openChats, closeChats };
})();
