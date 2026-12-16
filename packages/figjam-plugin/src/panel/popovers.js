// ---------------------------------------------------------------- popovers

function placePop(pop, anchor, where) {
  pop.hidden = false;
  const app = $("app").getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  let left = Math.min(Math.max(8, a.right - w), app.width - w - 8);
  let top = where === "above" ? a.top - h - 4 : a.bottom + 4;
  if (top + h > app.height - 8) top = Math.max(8, a.top - h - 4);
  if (top < 8) top = 8;
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.top = `${top}px`;
}

// The control that opened the current popover; focus goes back to it on close.
let popOpener = null;
const POPS = () => [els.modelMenu, els.rowMenu, els.settingsPop, els.mainMenu];
const popOpen = () => POPS().some((p) => !p.hidden);

function focusFirst(menu) {
  const item = menu.querySelector("[aria-checked=\"true\"]:not(:disabled)") || menu.querySelector("[role^=\"menuitem\"]:not(:disabled)");
  if (item) item.focus();
}

// restore: put focus back on the opener (keyboard close, item chosen); a
// click elsewhere passes false so focus lands where the user clicked.
function closePops(restore = true) {
  const wasOpen = popOpen();
  const focusInside = POPS().some((p) => p.contains(document.activeElement));
  const modelWasOpen = !els.modelMenu.hidden;
  for (const p of POPS()) p.hidden = true;
  if (modelWasOpen) chipRelease();
  els.menuBtn.setAttribute("aria-expanded", "false");
  els.modelBtn.setAttribute("aria-expanded", "false");
  if (rowMenuAnchor) rowMenuAnchor.setAttribute("aria-expanded", "false");
  rowMenuAnchor = null;
  const opener = popOpener;
  popOpener = null;
  if (wasOpen && restore && (focusInside || document.activeElement === document.body) && opener) {
    if (opener.isConnected && opener.offsetParent) opener.focus();
    else els.prompt.focus();
  }
}

document.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".pop, #menuBtn, #modelBtn, .more")) return;
  closePops(false);
});
document.addEventListener("keydown", (e) => {
  const menu = e.target.closest && e.target.closest(".pop[role=\"menu\"]");
  if (menu && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    const items = [...menu.querySelectorAll("[role^=\"menuitem\"]:not(:disabled)")];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const n = items.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n;
    items[next].focus();
    return;
  }
  // Tab leaves a menu: close it and continue from the opener.
  if (menu && e.key === "Tab") { closePops(true); return; }
  if (e.key === "Escape") {
    if (popOpen()) { e.preventDefault(); closePops(true); return; }
    if (reveal.open && !e.target.closest("input, textarea")) closeChats();
  }
});

els.chatTitle.onclick = editChatTitle;

els.menuBtn.onclick = () => {
  const open = els.mainMenu.hidden;
  closePops();
  if (!open) return;
  els.newChat.disabled = running;
  placePop(els.mainMenu, els.menuBtn, "below");
  els.menuBtn.setAttribute("aria-expanded", "true");
  popOpener = els.menuBtn;
  focusFirst(els.mainMenu);
};
els.menuChats.onclick = () => { closePops(); openChats(); els.search.focus({ preventScroll: true }); };
// Settings is a non-modal dialog: focus moves in; Escape, Save or a click
// outside closes it and focus returns to whatever opened it.
function openSettings(field, opener) {
  closePops(false);
  els.settingsPop.hidden = false;
  popOpener = opener || els.menuBtn;
  (field || els.baseUrl).focus();
}
els.menuSettings.onclick = () => openSettings();
