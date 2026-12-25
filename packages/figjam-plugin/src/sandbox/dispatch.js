// ------------------------------------------------------------------ revisions, targets, preconditions

function revReplacer(key, value) {
  return typeof value === "symbol" ? "mixed" : value
}

function endpointRev(ep) {
  if (!ep) return null
  if (isFloating(ep)) return ep.position ? [round(ep.position.x), round(ep.position.y)] : null
  return [ep.endpointNodeId, ep.magnet || null]
}

// The node's own editable state (not its children), canonically ordered.
function revState(node) {
  var s = { type: node.type, name: node.name, parent: node.parent ? node.parent.id : null }
  function put(key, read) {
    try {
      var v = read()
      if (v !== undefined) s[key] = v
    } catch (error) {
      // Property not available on this node type.
    }
  }
  put("x", function () { return "x" in node ? round(node.x) : undefined })
  put("y", function () { return "y" in node ? round(node.y) : undefined })
  put("width", function () { return "width" in node ? round(node.width) : undefined })
  put("height", function () { return "height" in node ? round(node.height) : undefined })
  put("rotation", function () { return "rotation" in node ? round(node.rotation) : undefined })
  put("visible", function () { return node.visible })
  put("locked", function () { return node.locked })
  put("opacity", function () { return "opacity" in node ? node.opacity : undefined })
  put("fills", function () { return "fills" in node ? node.fills : undefined })
  put("strokes", function () { return "strokes" in node ? node.strokes : undefined })
  put("strokeWeight", function () { return "strokeWeight" in node ? node.strokeWeight : undefined })
  put("text", function () { return textOf(node) })
  if (node.type === "TABLE") {
    put("cells", function () {
      var rows = []
      for (var r = 0; r < node.numRows; r++) {
        var row = []
        for (var c = 0; c < node.numColumns; c++) row.push(node.cellAt(r, c).text.characters)
        rows.push(row)
      }
      return rows
    })
  }
  if (node.type === "CONNECTOR") put("ends", function () { return [endpointRev(node.connectorStart), endpointRev(node.connectorEnd)] })
  if (node.type === "SECTION") put("contentsHidden", function () { return Boolean(node.sectionContentsHidden) })
  return s
}

// 8-hex revision of a node's own state; pages hash id + name.
function rev(node) {
  if (!node) return null
  if (node.type === "PAGE" || node.type === "DOCUMENT") return fnv1a(node.id + "\u0000" + node.name)
  return fnv1a(JSON.stringify(revState(node), revReplacer))
}

function pageRev(page) {
  return fnv1a(page.children.map(rev).join(","))
}

// Which artifact a call acted on. Every tool result carries it.
function targetInfo(page) {
  page = page || activePage()
  var key
  try {
    key = figma.fileKey
  } catch (error) {
    key = undefined
  }
  return { fileKey: key || null, boardId: boardId(), fileName: figma.root.name, pageId: page.id, pageName: page.name }
}

function toolError(code, message, extra) {
  var error = new Error(message)
  error.code = code
  if (extra) Object.keys(extra).forEach(function (k) { error[k] = extra[k] })
  return error
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v)
}

// A node or page by id, or null.
async function lookupAny(id) {
  var pages = figma.root.children
  for (var i = 0; i < pages.length; i++) if (pages[i].id === String(id)) return pages[i]
  var node = await figma.getNodeByIdAsync(String(id))
  return node && !node.removed ? node : null
}

// Check an `expect` block before any change. Throws not_found / precondition_failed.
async function checkExpect(expect) {
  if (expect === undefined || expect === null) return
  if (!isPlainObject(expect)) throw toolError("bad_input", "expect must be an object like {pageId, revs: {id: rev}, names: {id: name}, absent: [ids]}.")
  var t = targetInfo()
  var mismatches = []
  var missing = []
  if (expect.fileKey !== undefined && String(expect.fileKey) !== String(t.fileKey)) mismatches.push({ field: "fileKey", expected: expect.fileKey, actual: t.fileKey })
  if (expect.boardId !== undefined && String(expect.boardId) !== t.boardId) mismatches.push({ field: "boardId", expected: expect.boardId, actual: t.boardId })
  if (expect.pageId !== undefined && String(expect.pageId) !== t.pageId) mismatches.push({ field: "pageId", expected: expect.pageId, actual: t.pageId })
  var fields = [["revs", function (n) { return rev(n) }], ["names", function (n) { return n.name }]]
  for (var f = 0; f < fields.length; f++) {
    var map = expect[fields[f][0]]
    if (map === undefined || map === null) continue
    if (!isPlainObject(map)) throw toolError("bad_input", "expect." + fields[f][0] + " must be an object {nodeId: value}.")
    var ids = Object.keys(map)
    for (var i = 0; i < ids.length; i++) {
      var node = await lookupAny(ids[i])
      if (!node) {
        missing.push({ field: fields[f][0], id: ids[i], expected: map[ids[i]], actual: null })
        continue
      }
      var actual = fields[f][1](node)
      if (String(actual) !== String(map[ids[i]])) mismatches.push({ field: fields[f][0], id: ids[i], expected: map[ids[i]], actual: actual })
    }
  }
  if (expect.absent !== undefined) {
    if (!Array.isArray(expect.absent)) throw toolError("bad_input", "expect.absent must be a list of ids.")
    for (var a = 0; a < expect.absent.length; a++) {
      var there = await lookupAny(expect.absent[a])
      if (there) mismatches.push({ field: "absent", id: String(expect.absent[a]), expected: null, actual: { type: there.type, name: there.name, rev: rev(there) } })
    }
  }
  if (missing.length && !mismatches.length) {
    throw toolError("not_found", "Nothing changed: no node with id " + missing.map(function (m) { return m.id }).join(", ") + " in this file.", { mismatches: missing })
  }
  if (mismatches.length || missing.length) {
    throw toolError("precondition_failed", "Nothing changed: the board isn't in the state you expected. Re-read (get_node / board_tree) and retry with fresh revs.", { mismatches: mismatches.concat(missing) })
  }
}


function isCreateTool(name) {
  return name.indexOf("create_") === 0 || name === "connect" || name === "draw" || name === "stamp" || name === "duplicate"
}

function isDestructive(name, input) {
  if (DESTRUCTIVE[name]) return true
  if (name === "edit_table") return input.removeRow !== undefined || input.removeColumn !== undefined || input.deleteRow !== undefined || input.deleteColumn !== undefined || Boolean(input.clearCell)
  if (name === "move_to") return Boolean(input.pageId || input.pageName)
  return false
}

// Ids a call names in its input.
function inputIds(input) {
  var out = []
  ;["id", "nodeId", "sectionId", "pageId", "parentId"].forEach(function (k) { if (typeof input[k] === "string") out.push(input[k]) })
  if (Array.isArray(input.ids)) input.ids.forEach(function (id) { if (typeof id === "string") out.push(id) })
  return out
}

// Ids a result reports: its own id, ids lists and any list of {id} objects (one level down).
function resultIds(result) {
  var out = []
  function add(v) { if (typeof v === "string" && out.indexOf(v) < 0) out.push(v) }
  if (!isPlainObject(result)) {
    if (Array.isArray(result)) result.forEach(function (r) { if (r && typeof r.id === "string") add(r.id) })
    return out
  }
  add(result.id)
  Object.keys(result).forEach(function (k) {
    var v = result[k]
    if (!Array.isArray(v)) return
    v.forEach(function (item) {
      if (typeof item === "string" && k === "ids") add(item)
      else if (item && typeof item.id === "string") add(item.id)
    })
  })
  return out
}

var sessionCreated = {} // actor → { nodeId: true }, for the implicit-confirm rule
var recentWrites = {} // nodeId → { actor, until }, to attribute late nodechange events

function guardDestructive(name, input, actor) {
  if (!actor || !isDestructive(name, input)) return
  if (input.confirm === true || input.expect) return
  if (actor.indexOf("panel:") === 0) {
    // The panel only offers run_code when the user turned on "Allow run_code";
    // that setting is the user's consent, so the panel's own agent needs no
    // per-call confirm. Remote agents still do.
    if (name === "run_code") return
    var ids = inputIds(input)
    var mine = sessionCreated[actor]
    if (ids.length && mine && ids.every(function (id) { return mine[id] })) return
  }
  throw toolError("confirm_required", name + " changes or removes existing content: pass expect (e.g. {revs: {id: rev}} or {pageId} from your last read) so it only acts on what you saw, or confirm: true when the user explicitly asked for it. Nothing changed.")
}

function nodeOut(node) {
  if (node.type === "PAGE") return { id: node.id, type: "PAGE", name: node.name, rev: rev(node) }
  return describe(node)
}

async function findByClientId(name, clientId) {
  if (name === "create_page") return figma.root.children.filter(function (p) { return p.getPluginData(CLIENT_ID_KEY) === clientId })
  var matches = function (n) {
    return typeof n.getPluginData === "function" && n.getPluginData(CLIENT_ID_KEY) === clientId
  }
  // Indexed lookup by plugin-data key; some node types (e.g. table cells) have
  // no getPluginData, so the fallback scan guards for it.
  try {
    return activePage().findAllWithCriteria({ pluginData: { keys: [CLIENT_ID_KEY] } }).filter(matches)
  } catch (error) {
    return activePage().findAll(matches)
  }
}

// One tool call with the shared guards: expect, confirm, clientId, revs.
// Calls the sandbox is working on, by the bridge's call id. The bridge asks
// for a cancel when it gives up on a call; tools check between steps.
var liveTools = {}
function checkCancelled(ctx) {
  if (ctx && ctx.cancelled && ctx.cancelled()) throw toolError("cancelled", "The caller gave up on this call; it was stopped before its next step.")
}

async function runToolCall(name, input, ctx) {
  var fn = tools[name]
  if (!fn) throw toolError("unknown_tool", "Unknown tool " + name)
  input = isPlainObject(input) ? input : {}
  ctx = ctx || {}
  checkCancelled(ctx)
  if (!toolMeta[name].ownsPage && (input.pageId || input.pageName)) {
    var page = await resolveTargetPage(input)
    if (page !== activePage()) {
      var prev = TARGET_PAGE
      var host = figma.currentPage
      var before = {}
      host.children.forEach(function (n) { before[n.id] = true })
      TARGET_PAGE = page === figma.currentPage ? null : page
      try {
        return await runOnPage(name, input, ctx, function () { if (TARGET_PAGE) adoptStrays(host, before, TARGET_PAGE) })
      } finally {
        TARGET_PAGE = prev
      }
    }
  }
  return await runOnPage(name, input, ctx)
}

async function runOnPage(name, input, ctx, settle) {
  var fn = tools[name]
  ctx.page = activePage()
  var readOnly = Boolean(toolMeta[name].readOnly)
  if (!readOnly) {
    await checkExpect(input.expect)
    if (!ctx.confirmed) guardDestructive(name, input, ctx.actor)
    if (typeof input.clientId === "string" && input.clientId && isCreateTool(name)) {
      var existing = await findByClientId(name, input.clientId)
      if (existing.length) {
        return { changed: false, clientId: input.clientId, id: existing[0].id, created: existing.map(nodeOut), note: "Already created by an earlier call with this clientId; nothing new was made." }
      }
    }
  }
  var result
  try {
    result = await fn(input, ctx)
  } finally {
    if (settle) settle()
  }
  if (!readOnly) {
    var ids = resultIds(result)
    if (isCreateTool(name) && ids.length) {
      var mine = ctx.actor ? (sessionCreated[ctx.actor] = sessionCreated[ctx.actor] || {}) : null
      for (var i = 0; i < ids.length; i++) {
        if (mine) mine[ids[i]] = true
        if (typeof input.clientId === "string" && input.clientId) {
          var made = await lookupAny(ids[i])
          if (made) made.setPluginData(CLIENT_ID_KEY, input.clientId)
        }
      }
    }
    var touched = ids.concat(inputIds(input).filter(function (id) { return ids.indexOf(id) < 0 }))
    var until = Date.now() + 3000
    touched.forEach(function (id) { recentWrites[id] = { actor: ctx.actor, until: until } })
    if (isPlainObject(result) && touched.length && touched.length <= 400) {
      var revs = {}
      for (var r = 0; r < touched.length; r++) {
        var n = await lookupAny(touched[r])
        if (n) revs[n.id] = rev(n)
      }
      result.revs = revs
    }
  }
  return result
}

function errorCode(error) {
  if (error && error.code) return error.code
  var text = errorText(error)
  if (/^No (node with id|page) /.test(text)) return "not_found"
  return "error"
}
