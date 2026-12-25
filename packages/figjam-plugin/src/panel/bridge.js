const { SESSION, sendBoard, forwardChange, pairedSocket, openBridge, closeBridge, askAgain, forgetBridge, enableBridge, resumeBridge, retryBridge } = (function bridgeDomain() {
  // ---------------------------------------------------------------- remote control
  //
  // With the switch on, the panel connects to bridge.ts on this computer and
  // runs the tool calls it relays (from curl or Claude Code), showing each one
  // in the transcript.

  let bridge = null;
  let bridgePaired = false;
  let bridgeRetry = null;
  // Identifies this panel to the bridge, so several boards (or two windows on
  // one board) can be connected at once. Kept for the panel's lifetime, so a
  // reconnect after a bridge restart gets the same id back.
  // The sandbox picks the name (it's also in Figma's window title) and passes
  // it on <html data-session>; the fallback only runs if that's missing.
  const SESSION = document.documentElement.dataset.session || (() => {
    const moods = ["giddy", "calm", "brave", "sleepy", "curious", "jolly", "grumpy", "proud", "shy", "eager",
      "happy", "merry", "bold", "keen", "zany", "witty", "cheery", "plucky", "sunny", "chill",
      "dreamy", "fierce", "gentle", "glad", "hasty", "humble", "jaunty", "kind", "lively", "lucky",
      "mellow", "nimble", "perky", "quiet", "silly", "snappy", "spry", "upbeat", "wise", "zesty"];
    const animals = ["otter", "lynx", "heron", "panda", "gecko", "moose", "koala", "falcon", "badger", "bison",
      "crane", "dingo", "eagle", "ferret", "gibbon", "hare", "ibis", "jackal", "kiwi", "lemur",
      "marten", "newt", "ocelot", "puffin", "quail", "raven", "seal", "tapir", "urchin", "vole",
      "walrus", "yak", "zebra", "beaver", "camel", "dove", "egret", "fox", "goose", "llama"];
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    return `${pick(moods)}-${pick(animals)}`;
  })();

  function sendBoard() {
    if (bridge && bridge.readyState === WebSocket.OPEN) bridge.send(JSON.stringify({ type: "board", board: fileInfo }));
  }

  // Pairing v2 (approve once): hello carries the instance name (SESSION) and
  // the stored client token, if any. Unknown panels wait for approval
  // ("bun figjam.ts approve <name>" or Maximal); the bridge then sends
  // {paired, token, clientId}, which is stored per Figma user via save-settings.
  let bridgeFails = 0;
  // Sandbox calls outlive their socket, but not the panel that started them.
  const bridgeTools = new Set();
  function priorToolId(ws) {
    for (const call of bridgeTools) if (call.ws !== ws) return call.id;
    return null;
  }
  function reportPriorTool(ws) {
    ws.send(JSON.stringify({ type: "prior-tool", priorToolId: priorToolId(ws) }));
  }
  let bridgeDropNoted = false; // one log note per drop, at most
  let pairStop = false; // denied / expired / unpaired / replaced: wait for "Ask again"
  let expiredOnce = false; // an expired request is re-sent automatically once
  const PAIR_CLOSE = { 4401: "unpaired", 4403: "pair-denied", 4408: "pair-expired", 4409: "pair-name-in-use", 4429: "pair-busy" };

  function storeBridgeToken(token, clientId) {
    settings.bridgeToken = token || "";
    settings.bridgeClientId = clientId || "";
    delete settings.pairingCode;
    saveSettings();
  }

  // Where the bridge is reached: through Maximal's own origin, on the port the
  // manifest allows (ws://localhost:<maximalPort>/figjam/plugin). Maximal relays
  // to the bridge it runs, wherever that listens, so the bridge's own port never
  // matters to the panel and never goes stale in the manifest. The metadata
  // endpoint (/figjam/bridge.json) says whether the bridge is up and which
  // profile this Maximal is, so a switched-off FigJam or the wrong profile is
  // explained instead of timing out. Both the discovery request and the socket
  // carry the relay key. A standalone bridge (a plugin built with --bridge-port)
  // is connected to directly, with the same key. Errors carry `fatal` when retrying
  // cannot help until the person acts.
  const BRIDGE_PATH = "/figjam/plugin";

  function discoveryError(code, message, fatal) {
    const error = new Error(message);
    error.code = code;
    error.fatal = Boolean(fatal);
    return error;
  }

  async function discoverBridge() {
    if (PANEL_BUILD.bridgePort > 0) {
      const label = `localhost:${PANEL_BUILD.bridgePort}`;
      return { url: `ws://${label}/plugin`, label, protocol: PANEL_BUILD.relayKey };
    }
    const origin = maximalOrigin(settings.baseUrl);
    if (!origin) throw discoveryError("address", "Maximal's address isn't on this computer. Check it in Settings.", true);
    const port = Number(new URL(origin).port);
    if (port !== PANEL_BUILD.maximalPort) {
      devLog("warn", `Maximal's address (port ${port}) is not the one this plugin's manifest allows (localhost:${PANEL_BUILD.maximalPort}); Figma will probably block the connection. Rebuild the plugin in Maximal and run it again, or fix the address in Settings.`);
    }
    // Our own profile and the port the manifest allows ride along so Maximal can
    // log a mismatch in development. They are not secret.
    const query = new URLSearchParams({ maximalPort: String(PANEL_BUILD.maximalPort) });
    if (PANEL_BUILD.profile) query.set("profile", PANEL_BUILD.profile);
    if (pluginInfo.version) query.set("panel", String(pluginInfo.version).slice(0, 32));
    let res;
    try {
      res = await fetch(`${origin}/figjam/bridge.json?${query}`, {
        headers: { "x-maximal-figjam-relay-key": PANEL_BUILD.relayKey },
        signal: AbortSignal.timeout(4000),
      });
    } catch (error) {
      throw discoveryError("unreachable", `Can't ask Maximal at ${origin} about the bridge (${error.name === "TimeoutError" ? "no answer in 4s" : "network blocked or Maximal not running"})`);
    }
    if (res.status === 403) {
      // Maximal refuses a key that isn't this process's: it has restarted since
      // this plugin was written (the folder was rebuilt for the new key), or this
      // plugin belongs to another Maximal. Retrying the same key cannot help.
      throw discoveryError("key-rejected", `Maximal at ${origin} did not accept this plugin's key. If Maximal restarted, run the plugin again from Figma's Plugins > Development menu; otherwise set it up again in Maximal's Integrations.`, true);
    }
    if (res.status === 404) {
      throw discoveryError("too-old", `${origin} doesn't offer the FigJam bridge relay. Update Maximal.`);
    }
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if (!body || body.service !== "maximal-figjam-bridge") {
      throw discoveryError("not-maximal", `${origin} answered, but not like Maximal's FigJam bridge (HTTP ${res.status})`);
    }
    const theirs = body.profile && typeof body.profile.id === "string" ? body.profile.id : "";
    if (PANEL_BUILD.profile && theirs !== PANEL_BUILD.profile) {
      throw discoveryError("wrong-profile", `This plugin was built for Maximal profile ${PANEL_BUILD.profile}, but ${origin} is profile ${theirs || "unknown"}. Re-import the plugin from that profile's manifest, or fix Maximal's address in Settings.`, true);
    }
    if (!res.ok || !body.available) {
      const reason = typeof body.reason === "string" ? body.reason : `HTTP ${res.status}`;
      const say = reason === "disabled" ? "FigJam is switched off in Maximal's Integrations"
        : reason === "starting" ? "Maximal's FigJam bridge is still starting"
        : `Maximal's FigJam bridge isn't available (${reason.slice(0, 60)})`;
      throw discoveryError(`unavailable:${reason}`, say);
    }
    const path = body.panel && typeof body.panel.path === "string" && /^\/figjam\/[a-z0-9\/_-]{1,40}$/.test(body.panel.path) ? body.panel.path : BRIDGE_PATH;
    const label = `localhost:${port}${path}`;
    return { url: `ws://${label}`, label, protocol: PANEL_BUILD.relayKey };
  }

  let bridgeGen = 0; // bumped whenever discovery's answer would be stale
  let bridgeFinding = false; // a discovery request is in flight

  function openBridge() {
    clearTimeout(bridgeRetry);
    if (!settings.remote) return setNet("bridge", "off");
    if (bridge || pairStop || bridgeFinding) return;
    // A build without its host's relay key would only be refused.
    if (!PANEL_BUILD.relayKey) return setNet("bridge", "unkeyed");
    const gen = ++bridgeGen;
    bridgeFinding = true;
    setNet("bridge", "connecting", { attempt: bridgeFails });
    discoverBridge().then(
      (found) => {
        bridgeFinding = false;
        if (gen !== bridgeGen || !settings.remote || bridge || pairStop) return;
        bridgeWhere = found.label;
        devLog("info", `connecting to the bridge at ${found.label}`);
        connectBridge(found);
      },
      (error) => {
        bridgeFinding = false;
        if (gen !== bridgeGen || !settings.remote || bridge || pairStop) return;
        devLog("warn", `bridge discovery failed [${error.code || "error"}]: ${error.message}`);
        if (error.fatal) return setNet("bridge", "blocked", { error: error.message });
        bridgeFails++;
        const delay = backoff(bridgeFails);
        setNet("bridge", "retrying", { attempt: bridgeFails, nextAt: Date.now() + delay, why: "discovery", detail: error.message });
        bridgeRetry = setTimeout(openBridge, delay);
      },
    );
  }

  function connectBridge(found) {
    let ws;
    try {
      ws = new WebSocket(found.url, [found.protocol]);
    } catch (error) {
      devLog("error", `could not open the bridge socket at ${found.label}: ${error.message}`);
      setNet("bridge", "blocked", { error: error.message });
      return;
    }
    bridge = ws;
    bridgePaired = false;
    let ended = null; // the pair-* / unpaired message that precedes a close
    let opened = false;
    setNet("bridge", "connecting", { attempt: bridgeFails });
    ws.onerror = () => {
      if (!opened) devLog("warn", `bridge socket at ${found.label} failed before opening: Maximal may have stopped or restarted, FigJam may be switched off, or the manifest doesn't allow ${found.url.split("/").slice(0, 3).join("/")} (rebuild the plugin in Maximal and run it again)`);
    };
    let priorAtHello = null;
    ws.onopen = () => {
      opened = true;
      devLog("info", `bridge socket open at ${found.label}; sending hello as ${SESSION}${settings.bridgeToken ? " with a saved pairing" : " (not paired yet)"}`);
      const hello = { type: "hello", session: SESSION, board: fileInfo, plugin: pluginInfo, tools: allTools };
      priorAtHello = priorToolId(ws);
      if (priorAtHello) hello.priorToolId = priorAtHello;
      if (settings.bridgeToken) hello.token = settings.bridgeToken;
      if (pluginInfo.user) hello.user = pluginInfo.user;
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = async (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (bridge !== ws) return;
      if (msg.type === "paired") {
        if (msg.token) storeBridgeToken(msg.token, msg.clientId);
        bridgePaired = true;
        // A prior call may have finished while this hello awaited approval.
        if (priorAtHello !== priorToolId(ws)) reportPriorTool(ws);
        bridgeFails = 0;
        expiredOnce = false;
        bridgeDropNoted = false;
        devLog("info", `paired with the bridge as ${SESSION}`);
        setNet("bridge", "connected");
        if (!storeOnline) refreshChats();
        return;
      }
      if (msg.type === "pair-pending") {
        // A revoked token (or a new bridge data dir): drop it and wait as new.
        if (msg.reason === "unknown-token" && settings.bridgeToken) {
          devLog("warn", "the bridge doesn't know this panel's saved pairing (revoked, or this is a different Maximal profile's bridge); asking to pair again");
          storeBridgeToken("", "");
        }
        devLog("info", `waiting for approval as ${msg.name || SESSION}`);
        setNet("bridge", "pending", { name: msg.name || SESSION, expiresAt: msg.expiresInSec ? Date.now() + msg.expiresInSec * 1000 : 0 });
        return;
      }
      if (/^pair-|^unpaired$/.test(msg.type)) { ended = msg; return; }
      if (msg.type === "chats-reply") return settleChatReply(msg);
      if (msg.type === "ping") {
        // Proves this panel's thread is running, not throttled or asleep.
        ws.send(JSON.stringify({ type: "pong", id: msg.id }));
        return;
      }
      if (msg.type === "cancel") {
        // The bridge gave up on this call: stop it at its next step.
        for (const call of bridgeTools) if (call.ws === ws && call.id === msg.id && call.toolId) cancelTool(call.toolId);
        return;
      }
      if (msg.type !== "tool" || !bridgePaired) return;
      const view = addTool(msg.name, msg.input || {}, "Claude Code");
      const call = { ws, id: msg.id };
      bridgeTools.add(call);
      let out;
      try {
        out = await runTool(msg.name, msg.input || {}, relayedActor(msg.actor), (toolId) => { call.toolId = toolId; });
      } finally {
        bridgeTools.delete(call);
        const current = pairedSocket();
        if (current && current !== ws) reportPriorTool(current);
      }
      view.done(out.ok, out.ok ? out.result : out.error);
      compactNotify(`Claude Code · ${toolLabel(msg.name, msg.input || {}, out.ok ? "ed" : "fail")}`);
      if (!running) setActivity("");
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "tool-result", id: msg.id, ok: out.ok, result: out.result, error: out.error }));
      }
    };
    ws.onclose = (event) => {
      if (bridge !== ws) return;
      bridge = null;
      bridgePaired = false;
      storeOnline = false;
      failChatReplies();
      if (bridgeTools.size > 0 && !bridgeDropNoted) {
        bridgeDropNoted = true;
        add("note", "The bridge disconnected while a Claude Code tool call was running, so its result couldn't be sent back.");
      }
      if (!settings.remote) return setNet("bridge", "off");
      const why = ended ? ended.type : PAIR_CLOSE[event.code];
      devLog(why === "pair-denied" || why === "unpaired" || event.code === 4000 ? "info" : "warn", `bridge socket at ${found.label} closed (code ${event.code}${event.reason ? `, ${String(event.reason).slice(0, 80)}` : ""})${why ? ` after ${why}` : ""}`);
      // Replaced by a newer request from this board: stay quiet, don't fight it.
      if (event.code === 4000) { pairStop = true; return setNet("bridge", "replaced"); }
      if (why === "pair-denied") { pairStop = true; return setNet("bridge", "denied"); }
      if (why === "unpaired") { storeBridgeToken("", ""); pairStop = true; return setNet("bridge", "unpaired"); }
      if (why === "pair-expired") {
        if (!expiredOnce) { expiredOnce = true; return openBridge(); }
        pairStop = true;
        return setNet("bridge", "expired");
      }
      if (PANEL_BUILD.bridgePort > 0 && !why) {
        return setNet("bridge", "blocked", { error: `The standalone bridge on ${found.label} is unavailable. Restart it and run its plugin again. To switch to Maximal, import the plugin from Settings → Integrations → FigJam.` });
      }
      bridgeFails++;
      let delay = backoff(bridgeFails);
      if (why === "pair-busy" && ended && ended.retryAfterSec) delay = Math.max(delay, ended.retryAfterSec * 1000);
      setNet("bridge", "retrying", { attempt: bridgeFails, nextAt: Date.now() + delay, why: why || "" });
      bridgeRetry = setTimeout(openBridge, delay);
    };
  }

  function closeBridge() {
    clearTimeout(bridgeRetry);
    bridgeGen++;
    bridgeFinding = false;
    const ws = bridge;
    bridge = null;
    bridgePaired = false;
    storeOnline = false;
    failChatReplies();
    if (ws) ws.close();
    bridgeFails = 0;
    setNet("bridge", "off");
  }

  // Settings → "Ask again": a fresh request after denied / expired / unpaired.
  function askAgain() {
    pairStop = false;
    expiredOnce = false;
    bridgeFails = 0;
    if (bridge) { const ws = bridge; bridge = null; bridgePaired = false; ws.close(); }
    openBridge();
  }

  // Settings → "Forget": the bridge revokes this client (closes 4401) and the
  // stored token goes away.
  function forgetBridge() {
    if (bridge && bridgePaired && bridge.readyState === WebSocket.OPEN) bridge.send(JSON.stringify({ type: "unpair" }));
    storeBridgeToken("", "");
    renderNet();
  }

  function pairedSocket() {
    return bridge && bridgePaired && bridge.readyState === WebSocket.OPEN ? bridge : null;
  }

  function forwardChange(msg) {
    if (bridge && bridge.readyState === WebSocket.OPEN) bridge.send(JSON.stringify(msg));
  }

  function enableBridge() {
    pairStop = false;
    expiredOnce = false;
    bridgeFails = 0;
    openBridge();
  }

  function resumeBridge() {
    if (bridge) return;
    bridgeFails = 0;
    openBridge();
  }

  function retryBridge() {
    if (bridge) return;
    clearTimeout(bridgeRetry);
    openBridge();
  }

  return { SESSION, sendBoard, forwardChange, pairedSocket, openBridge, closeBridge, askAgain, forgetBridge, enableBridge, resumeBridge, retryBridge };
})();
