// ---------------------------------------------------------------- transcript UI

function scrollDown() {
  els.log.scrollTop = els.log.scrollHeight;
}

// Everything goes above the live status line, which stays last.
function place(el) {
  clearHint();
  if (live.el && live.el.parentNode === els.log) els.log.insertBefore(el, live.el);
  else els.log.append(el);
  scrollDown();
}

function add(kind, text) {
  const div = document.createElement("div");
  div.className = `msg ${kind}`;
  if (kind === "error") {
    // Icon + spoken "Error:" so it never relies on color alone.
    div.innerHTML = `${ICON_ALERT}<span><span class="sr">Error: </span></span>`;
    div.lastChild.append(text);
  } else div.textContent = text;
  place(div);
  return div;
}

// "create_stickies" → "Create stickies".
function humanize(name) {
  const s = String(name).replace(/_/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const ICON_COPY = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><path d="M8.5 1.5h-5a2 2 0 0 0-2 2v5"/></svg>';
const ICON_CHECK = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.5 6.5l2.5 2.5 4.5-5.5"/></svg>';
const ICON_ERR = '<svg class="dz-err" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" role="img" aria-label="Failed"><circle cx="6" cy="6" r="4.75"/><path d="M6 3.5v3M6 8.25v.25"/></svg>';
const ICON_ALERT = '<svg class="dz-err" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="6" cy="6" r="4.75"/><path d="M6 3.5v3M6 8.25v.25"/></svg>';
const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';

// One 1s clock for every ticking label (live line, running rows).
const tickers = new Set();
let tickTimer = null;
function tick(fn, on) {
  if (on) tickers.add(fn);
  else tickers.delete(fn);
  if (tickers.size && !tickTimer) tickTimer = setInterval(() => { for (const f of tickers) f(); }, 1000);
  else if (!tickers.size && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
}
const secs = (t0) => `${Math.max(0, Math.floor((Date.now() - t0) / 1000))}s`;
setInterval(() => {
  for (const t of els.log.querySelectorAll("time[data-t] > [aria-hidden]")) t.textContent = ago(Number(t.parentNode.dataset.t));
}, 30000);

// ---- live status: dots + present-tense label + seconds since it changed.
const live = { el: null, label: "", since: 0 };
const STALL_MS = 20000;

function liveTick() {
  if (!live.el) return;
  live.el.querySelector(".live-t").textContent = secs(live.since);
  live.el.querySelector(".live-hint").textContent = Date.now() - live.since > STALL_MS ? "still working…" : "";
}

function liveSet(label) {
  if (!label) return liveStop();
  if (!live.el) {
    live.el = document.createElement("div");
    live.el.className = "live";
    live.el.innerHTML = `${DOTS}<span class="live-label"></span><span class="live-t" aria-hidden="true"></span><span class="live-hint"></span>`;
    tick(liveTick, true);
  }
  if (live.el.parentNode !== els.log) { clearHint(); els.log.append(live.el); }
  if (label !== live.label) {
    live.label = label;
    live.since = Date.now();
    live.el.querySelector(".live-label").textContent = label;
  }
  liveTick();
  scrollDown();
}

function liveStop() {
  tick(liveTick, false);
  if (live.el) live.el.remove();
  live.el = null;
  live.label = "";
}
