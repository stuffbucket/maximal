let connectRetry = null;
let connectFails = 0;
let connectGen = 0;

// Maximal's origin rebuilt from checked parts: http(s), a loopback host and a
// numeric port, with no path, query or credentials. "" for anything else.
function maximalOrigin(value) {
  let url;
  try { url = new URL(String(value)); } catch { return ""; }
  const scheme = ["http:", "https:"].find((s) => s === url.protocol);
  const host = LOOPBACK_HOSTS.find((h) => h === url.hostname);
  const port = url.port ? Number(url.port) : scheme === "https:" ? 443 : 80;
  if (!scheme || !host || !Number.isInteger(port) || port < 1 || port > 65535) return "";
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return "";
  return `${scheme}//${host}:${port}`;
}

function maximalUrl(path) {
  const origin = maximalOrigin(settings.baseUrl);
  if (origin) return origin + path;
  const error = new Error(`Maximal's address has to be on this computer, like ${DEFAULT_BASE}. Check it in Settings.`);
  error.name = "AddressError";
  throw error;
}

async function connect() {
  clearTimeout(connectRetry);
  const gen = ++connectGen;
  // Retries keep the last error showing instead of flickering to "Connecting…".
  if (net.maximal.s === "down") setNet("maximal", "down", Object.assign({}, net.maximal, { nextAt: 0 }));
  else {
    setNet("maximal", "checking");
    setStatus("Connecting to Maximal…");
  }
  try {
    const res = await fetch(maximalUrl("/v1/models"), { headers: headers(), signal: AbortSignal.timeout(8000) });
    if (gen !== connectGen) return;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (gen !== connectGen) return;
    const list = (body.data || []).filter((m) => m && m.id && !/embedding/i.test(m.id));
    if (list.length === 0) throw new Error("no models");
    const rank = (id) => {
      const i = PREFERRED_MODELS.findIndex((p) => id.startsWith(p));
      return i < 0 ? PREFERRED_MODELS.length : i;
    };
    list.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
    models = list.map((m) => ({ id: m.id, name: m.display_name || m.id }));
    if (!models.some((m) => m.id === modelId)) modelId = models.some((m) => m.id === settings.model) ? settings.model : models[0].id;
    showModel();
    connectFails = 0;
    setStatus(`Maximal · ${fileInfo.name || "this board"}`, "ok");
    setNet("maximal", "ok");
  } catch (error) {
    if (gen !== connectGen) return;
    models = [];
    modelId = "";
    showModel();
    const host = settings.baseUrl.replace(/^https?:\/\//, "");
    const why = error.name === "TimeoutError" ? "no answer in 8s" : error.message;
    const unreachable = error.name === "TimeoutError" || error instanceof TypeError;
    const badAddress = error.name === "AddressError";
    devLog("warn", `Maximal at ${settings.baseUrl} unreachable or refused: ${why}. This plugin was built for ${DEFAULT_BASE}${PANEL_BUILD.profile ? ` (profile ${PANEL_BUILD.profile})` : ""}.`);
    let short;
    if (badAddress) short = "Maximal's address isn't on this computer — check Settings";
    else if (unreachable) short = `Maximal isn't running on ${host} · retrying…`;
    else if (/^HTTP 40[13]/.test(error.message)) short = `Maximal refused the API key (${error.message}) — check Settings`;
    else if (error.message === "no models") short = `Maximal on ${host} has no models`;
    else short = `Maximal on ${host} answered ${error.message}`;
    // The hint line above the input says this (and counts down), so no log note.
    connectFails++;
    const delay = backoff(connectFails);
    setStatus(badAddress ? error.message : `Can't reach Maximal at ${settings.baseUrl} (${why}). Is it running?`, "bad", short);
    setNet("maximal", "down", { hint: badAddress ? "Maximal's address isn't local" : unreachable ? "Can't reach Maximal" : /^HTTP 40[13]/.test(error.message) ? "Maximal refused the API key" : error.message === "no models" ? "Maximal has no models" : `Maximal answered ${error.message}`, attempt: connectFails, nextAt: Date.now() + delay });
    connectRetry = setTimeout(connect, delay);
  }
}

function renderModelMenu(showEffort) {
  const menu = els.modelMenu;
  menu.replaceChildren();
  // radio: true for model / effort choices; Back and Effort are plain items.
  const item = (label, checked, onclick, sub, radio = true) => {
    const b = document.createElement("button");
    b.className = "item";
    b.setAttribute("role", radio ? "menuitemradio" : "menuitem");
    if (radio) b.setAttribute("aria-checked", String(Boolean(checked)));
    b.innerHTML = `<span class="check" aria-hidden="true">${checked ? "✓" : ""}</span>`;
    const l = document.createElement("span");
    l.textContent = label;
    b.append(l);
    if (sub) {
      const s = document.createElement("span");
      s.className = "sub";
      s.textContent = sub;
      b.append(s);
    }
    b.onclick = onclick;
    menu.append(b);
    return b;
  };
  const sep = () => { const d = document.createElement("div"); d.className = "sep"; d.setAttribute("role", "separator"); menu.append(d); };
  if (showEffort) {
    item("Back", false, (e) => { e.stopPropagation(); renderModelMenu(false); placePop(menu, els.modelBtn, "above"); focusFirst(menu); }, "", false).querySelector(".check").textContent = "‹";
    sep();
    for (const [value, label] of EFFORTS) {
      item(label, value === effort, () => { effort = value; settings.effort = value; saveSettings(); showModel(); closePops(); });
    }
    return;
  }
  if (models.length === 0) {
    const l = document.createElement("div");
    l.className = "label";
    l.setAttribute("role", "none");
    l.textContent = "No models — is Maximal running?";
    menu.append(l);
  }
  for (const m of models) {
    item(m.name, m.id === modelId, () => { modelId = m.id; settings.model = m.id; saveSettings(); showModel(); closePops(); });
  }
  sep();
  item("Effort", false, (e) => { e.stopPropagation(); renderModelMenu(true); placePop(menu, els.modelBtn, "above"); focusFirst(menu); }, `${effortName(effort)} ›`, false);
}

els.modelBtn.onclick = () => {
  // The icon only eases the chip back in; the full chip opens the menu.
  if (els.modelBtn.classList.contains("iconic")) { chipPeek(); chipRelease(); return; }
  chipTouch();
  const open = els.modelMenu.hidden;
  closePops();
  if (!open) return;
  renderModelMenu(false);
  els.modelMenu.style.maxHeight = "";
  placePop(els.modelMenu, els.modelBtn, "above");
  els.modelBtn.setAttribute("aria-expanded", "true");
  popOpener = els.modelBtn;
  focusFirst(els.modelMenu);
};

async function callModel(signal) {
  const body = { model: modelId, max_tokens: 4096, system: SYSTEM, tools: TOOLS, messages };
  if (effort) body.output_config = { effort };
  const res = await fetch(maximalUrl("/v1/messages"), {
    method: "POST",
    headers: headers(),
    signal,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (!res.ok) {
    const message = parsed && parsed.error && parsed.error.message ? parsed.error.message : text.slice(0, 400);
    throw new Error(`Maximal answered ${res.status}: ${message}`);
  }
  return parsed;
}
