// ---------------------------------------------------------------- connection
// One model for both links (Maximal and the bridge). Every transition goes
// through setNet -> renderNet, which paints the state into the input itself
// (placeholder, enabled, send/Reconnect button), Settings' bridge line, and
// announces state changes (not countdowns) in the #netLive status region.
//   maximal: checking | ok | down {hint, attempt, nextAt}
//   bridge:  off | connecting {attempt} | pending {name, expiresAt} | connected
//            | retrying {attempt, nextAt, why} | denied | expired | unpaired
//            | replaced | blocked {error}
const BACKOFF = [1000, 2000, 4000, 8000, 15000];
const backoff = (attempt) => BACKOFF[Math.min(Math.max(attempt, 1), BACKOFF.length) - 1];
const NET_DEBOUNCE = 1500; // bridge blips shorter than this never reach the input
const net = { maximal: { s: "checking" }, bridge: { s: "off" } };
let netSince = 0; // when the current bridge trouble started; 0 = healthy
let netTimer = null;
let netShown = null; // the bridge issue the input is showing, if any
let netSaid = ""; // key of the last state announced
const BRIDGE_IDLE = "Connects to the bridge Maximal reports";
let bridgeWhere = ""; // where the bridge was last reached, for the status line

function setNet(part, s, extra) {
  net[part] = Object.assign({}, extra, { s });
  renderNet();
}

const secsTo = (at) => Math.max(0, Math.ceil((at - Date.now()) / 1000));
const countdown = (p) => (p.nextAt && secsTo(p.nextAt) > 0 ? `retrying in ${secsTo(p.nextAt)}s` : "retrying…");
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const mmss = (at) => { const s = secsTo(at); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// Maximal down or still connecting: the input can't be used and says why.
function maximalIssue() {
  const m = net.maximal;
  if (m.s === "down") return { text: `${clip(m.hint, 24)} · ${countdown(m)}`, say: `${m.hint}. Retrying automatically.`, key: `m:${m.hint}` };
  if (m.s === "checking") return { text: "Connecting to Maximal…", say: "", key: "m:checking" };
  return null;
}

// Bridge trouble while Maximal works: the agent still runs, only the
// placeholder changes (short, no countdown; Settings has the detail).
function bridgeIssue() {
  if (!settings.remote) return null;
  const b = net.bridge;
  const offline = { text: "Bridge offline · chats saved locally", say: "Bridge offline. Chats are saved locally.", key: "b:offline" };
  switch (b.s) {
    case "connecting":
      return b.attempt ? offline : { text: "Connecting to the bridge…", say: "", key: "b:connecting" };
    case "pending":
      return { text: clip(`Waiting for approval · ${b.name || SESSION}`, 40), say: `Claude Code control is waiting for approval of ${b.name || SESSION}.`, key: "b:pending" };
    case "denied":
      return { text: "Bridge denied this panel", say: "The bridge denied this panel. Chats are saved locally.", key: "b:denied" };
    case "expired":
      return { text: "Approval timed out · see Settings", say: "Bridge approval timed out. Ask again in Settings.", key: "b:expired" };
    case "unpaired":
      return { text: "Panel unpaired · see Settings", say: "This panel was unpaired from the bridge.", key: "b:unpaired" };
    case "unkeyed":
      return { text: "Bridge: plugin not set up · see Settings", say: "This copy of the plugin can't connect to the bridge. See Settings.", key: "b:unkeyed" };
    case "retrying":
      if (b.why === "pair-name-in-use") return { text: "Bridge: name in use · retrying", say: "Another panel is using this name. Retrying.", key: "b:name" };
      if (b.why === "pair-busy") return { text: "Bridge busy · retrying", say: "The bridge has too many requests. Retrying.", key: "b:busy" };
      return offline;
    case "blocked":
      if (PANEL_BUILD.bridgePort > 0) return { text: "Standalone bridge offline · see Settings", say: b.error, key: "b:standalone" };
      return offline;
    default:
      return null;
  }
}

const APPROVE_HINT = (name) => `Approve in Maximal or run: bun figjam.ts approve ${name}`;

// Settings' bridge line + its one action button.
function bridgeStatus() {
  const b = net.bridge;
  const paired = { text: "Paired with this computer ✓", act: "forget" };
  if (!settings.remote) return settings.bridgeToken ? paired : { text: BRIDGE_IDLE, act: "" };
  switch (b.s) {
    case "connected": return { text: `Paired with this computer ✓ · ${SESSION}`, act: "forget" };
    case "connecting": return { text: `${b.attempt ? "Reconnecting" : "Connecting"} to the bridge${bridgeWhere ? ` on ${bridgeWhere}` : ""}…`, act: "" };
    case "unkeyed": return { text: "This copy of the plugin can't connect to the bridge. Import the one Maximal set up (Settings → Integrations → FigJam), or the one bun run figjam:bridge writes.", act: "" };
    case "pending": return { text: `Waiting for approval${b.expiresAt ? ` (${mmss(b.expiresAt)})` : ""}. ${APPROVE_HINT(b.name || SESSION)}`, act: "ask" };
    case "denied": return { text: "Pairing was denied.", act: "ask" };
    case "expired": return { text: "The approval request timed out.", act: "ask" };
    case "unpaired": return { text: "This panel was unpaired.", act: "ask" };
    case "replaced": return { text: "Another panel for this board took over the bridge connection.", act: "ask" };
    case "retrying": {
      const why = b.why === "pair-name-in-use" ? `Another request already uses the name ${SESSION}`
        : b.why === "pair-busy" ? "The bridge has too many pending requests"
        : b.why === "discovery" ? (b.detail || "Maximal didn't say where the bridge is")
        : `The bridge isn't answering${bridgeWhere ? ` on ${bridgeWhere}` : ""}`;
      return { text: `${why} · ${countdown(b)} (attempt ${b.attempt})`, act: "retry" };
    }
    case "blocked": return { text: `Bridge blocked: ${b.error}`, act: "retry" };
    default: return { text: BRIDGE_IDLE, act: "" };
  }
}

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

function renderNet() {
  clearTimeout(netTimer);
  netTimer = null;
  const issue = bridgeIssue();
  const now = Date.now();
  if (!issue) netSince = 0;
  else if (!netSince) netSince = now;
  const waiting = Boolean(issue) && now - netSince < NET_DEBOUNCE;
  netShown = issue && !waiting ? issue : null;

  const st = bridgeStatus();
  setText(els.bridgeStatus, st.text);
  els.bridgeAct.hidden = !st.act;
  els.bridgeAct.dataset.act = st.act;
  setText(els.bridgeAct, st.act === "forget" ? "Forget" : st.act === "retry" ? "Retry now" : "Ask again");
  paintInput();
  announceNet();

  const b = net.bridge;
  if (waiting) netTimer = setTimeout(renderNet, NET_DEBOUNCE - (now - netSince));
  else if (net.maximal.s === "down" || b.s === "retrying" || (b.s === "pending" && b.expiresAt)) netTimer = setTimeout(renderNet, 500);
}

// Placeholders aren't announced reliably: say each state change once.
function announceNet() {
  const m = maximalIssue();
  const cur = m && m.key !== "m:checking" ? m : netShown;
  const key = cur ? cur.key : "ok";
  if (key === netSaid) return;
  const was = netSaid;
  netSaid = key;
  const say = cur ? cur.say : was && was !== "b:connecting" ? "Connected." : "";
  if (say) setText(els.netLive, say);
}

// Skip the wait: retry whatever is down right now.
function retryNow() {
  if (net.maximal.s === "down" && net.maximal.nextAt) connect();
  if (settings.remote && (net.bridge.s === "retrying" || net.bridge.s === "blocked")) retryBridge();
}

els.bridgeAct.onclick = () => {
  const act = els.bridgeAct.dataset.act;
  if (act === "forget") forgetBridge();
  else if (act === "retry") retryNow();
  else askAgain();
};
window.addEventListener("focus", retryNow);
document.addEventListener("visibilitychange", () => { if (!document.hidden) retryNow(); });
