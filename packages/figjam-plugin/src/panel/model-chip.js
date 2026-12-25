const { chip, chipPeek, chipRelease, chipSetIdle, chipTouch } = (function modelChipDomain() {
  // ---- chip ⇄ sparkles. Idle (first message sent in this chat, or 15 s since
  // the last model/effort interaction) shows the icon; hover (150 ms rest),
  // keyboard focus, a click or the open menu bring the label back until 1.5 s
  // after the pointer/focus leaves.
  const CHIP_IDLE_MS = 15000;
  const CHIP_REST_MS = 150;
  const CHIP_LINGER_MS = 1500;
  const chip = { idle: false, idleTimer: null, enterTimer: null, leaveTimer: null };

  function paintChip(icon, animate = true) {
    const b = els.modelBtn;
    if (b.classList.contains("iconic") === icon) return;
    const from = b.getBoundingClientRect().width;
    const text = b.querySelector(".chip-text");
    const glyph = b.querySelector(".chip-icon");
    for (const el of [b, text, glyph]) for (const a of el.getAnimations()) a.cancel();
    b.classList.toggle("iconic", icon);
    if (!animate || reduceMotion.matches || !b.offsetParent) return;
    const to = b.getBoundingClientRect().width;
    const opts = { duration: 220, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" };
    b.animate([{ width: `${from}px` }, { width: `${to}px` }], opts);
    // Cross-fade over the same span: never both solid, never both gone.
    text.animate([{ opacity: icon ? 1 : 0 }, { opacity: icon ? 0 : 1 }], opts);
    glyph.animate([{ opacity: icon ? 0 : 1 }, { opacity: icon ? 1 : 0 }], opts);
  }

  function chipEngaged() {
    return !els.modelMenu.hidden || els.modelBtn.matches(":hover") || els.modelMenu.matches(":hover")
      || els.modelBtn.matches(":focus-visible") || els.modelMenu.contains(document.activeElement);
  }

  function chipPeek() {
    clearTimeout(chip.leaveTimer);
    clearTimeout(chip.enterTimer);
    paintChip(false);
  }

  // Collapse back to the icon (if idle) once nothing holds the chip open.
  function chipRelease(delay = CHIP_LINGER_MS) {
    clearTimeout(chip.enterTimer);
    clearTimeout(chip.leaveTimer);
    chip.leaveTimer = setTimeout(() => { if (chip.idle && !chipEngaged()) paintChip(true); }, delay);
  }

  function chipSetIdle(idle) {
    clearTimeout(chip.idleTimer);
    chip.idle = idle;
    if (!idle) { clearTimeout(chip.leaveTimer); paintChip(false); }
    else if (!chipEngaged()) paintChip(true);
  }

  // Any model/effort interaction restarts the 15 s idle clock.
  function chipTouch() {
    clearTimeout(chip.idleTimer);
    chip.idleTimer = setTimeout(() => { chip.idle = true; chipRelease(0); }, CHIP_IDLE_MS);
  }

  els.modelBtn.addEventListener("pointerenter", () => {
    clearTimeout(chip.leaveTimer);
    if (!els.modelBtn.classList.contains("iconic")) return;
    clearTimeout(chip.enterTimer);
    chip.enterTimer = setTimeout(chipPeek, CHIP_REST_MS);
  });
  els.modelBtn.addEventListener("pointerleave", () => chipRelease());
  els.modelMenu.addEventListener("pointerenter", () => clearTimeout(chip.leaveTimer));
  els.modelMenu.addEventListener("pointerleave", () => chipRelease());
  els.modelMenu.addEventListener("pointerdown", chipTouch);
  els.modelMenu.addEventListener("keydown", chipTouch);
  els.modelBtn.addEventListener("focus", () => { if (els.modelBtn.matches(":focus-visible")) chipPeek(); });
  els.modelBtn.addEventListener("blur", () => chipRelease());
  // Escape with the menu closed: collapse after the same delay even though focus stays.
  els.modelBtn.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !els.modelMenu.hidden || !chip.idle) return;
    clearTimeout(chip.leaveTimer);
    chip.leaveTimer = setTimeout(() => { if (chip.idle && els.modelMenu.hidden) paintChip(true); }, CHIP_LINGER_MS);
  });

  return { chip, chipPeek, chipRelease, chipSetIdle, chipTouch };
})();
