// ------------------------------------------------------------------ helpers

var GAP = 64
var PAD = 48
var MAX_TEXT = 280

function clipText(s) {
  return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + "…" : s
}

function errorText(error) {
  return String((error && error.message) || error)
}

function round(v) {
  return Math.round(v * 100) / 100
}

// The text-bearing part of a node: the node itself for TEXT, else its text sublayer.
function textTarget(node) {
  if (node.type === "TEXT") return node
  if ("text" in node && node.text && typeof node.text.characters === "string") return node.text
  return undefined
}

function textOf(node) {
  if (node.type === "CODE_BLOCK") return node.code
  var t = textTarget(node)
  return t ? t.characters : undefined
}

function isPageId(id) {
  var pages = figma.root.children
  for (var i = 0; i < pages.length; i++) if (pages[i].id === id) return true
  return false
}

function pageOf(node) {
  var p = node
  while (p && p.type !== "PAGE") p = p.parent
  return p
}

// FigJam reports a free (unattached) connector end with endpointNodeId set to
// the page's id, so a page id, like a missing id, means "floating".
function isFloating(ep) {
  return !ep || !ep.endpointNodeId || isPageId(ep.endpointNodeId)
}

function endpointOut(ep) {
  if (!ep) return undefined
  if (isFloating(ep)) {
    return ep.position ? { point: { x: Math.round(ep.position.x), y: Math.round(ep.position.y) } } : {}
  }
  var o = { nodeId: ep.endpointNodeId }
  if (ep.magnet) o.magnet = ep.magnet
  if (ep.position) o.position = { x: round(ep.position.x), y: round(ep.position.y) }
  return o
}

function linkOf(target) {
  try {
    var link = target.hyperlink
    if (link === figma.mixed) return "mixed"
    return link ? { type: link.type, value: link.value } : undefined
  } catch (error) {
    return undefined
  }
}

function describe(node) {
  var d = {
    id: node.id,
    type: node.type,
    name: node.name,
    x: Math.round(node.x),
    y: Math.round(node.y),
    width: Math.round(node.width),
    height: Math.round(node.height),
  }
  var text = textOf(node)
  if (text !== undefined) d.text = clipText(text)
  if (node.parent && node.parent.type === "SECTION") d.sectionId = node.parent.id
  if (node.parent && node.parent.type === "GROUP") d.groupId = node.parent.id
  if (node.type === "STICKY") d.color = colorName(STICKY, node.fills)
  if (node.type === "SECTION") {
    d.color = colorName(SECTION, node.fills)
    d.childCount = node.children.length
  }
  if (node.type === "GROUP") d.childCount = node.children.length
  if (node.type === "SHAPE_WITH_TEXT") {
    d.shape = node.shapeType
    d.color = colorName(SHAPE, node.fills)
  }
  if (node.type === "CONNECTOR") {
    var s = node.connectorStart
    var e = node.connectorEnd
    if (!isFloating(s)) {
      d.from = s.endpointNodeId
      d.startMagnet = s.magnet
    } else if (s && s.position) d.fromPoint = { x: Math.round(s.position.x), y: Math.round(s.position.y) }
    if (!isFloating(e)) {
      d.to = e.endpointNodeId
      d.endMagnet = e.magnet
    } else if (e && e.position) d.toPoint = { x: Math.round(e.position.x), y: Math.round(e.position.y) }
    d.lineType = node.connectorLineType
  }
  if (node.type === "TABLE") {
    d.rows = node.numRows
    d.columns = node.numColumns
  }
  if (node.type === "CODE_BLOCK") d.language = node.codeLanguage
  if (node.type === "LINK_UNFURL" && node.linkUnfurlData) d.url = node.linkUnfurlData.url
  if (node.type === "EMBED" && node.embedData) d.url = node.embedData.srcUrl
  var t = textTarget(node)
  if (t && text) {
    var link = linkOf(t)
    if (link) d.link = link
  }
  if (node.locked) d.locked = true
  d.rev = rev(node)
  return d
}

// Everything worth knowing about one node, for get_node.
function detail(node, depth) {
  var d = describe(node)
  var full = textOf(node)
  if (typeof full === "string" && full.length > MAX_TEXT) d.text = full.length > 20000 ? full.slice(0, 20000) + "…" : full
  var b = node.absoluteBoundingBox
  if (b) d.absolute = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }
  if (node.parent) d.parent = { id: node.parent.id, type: node.parent.type, name: node.parent.name }
  var page = pageOf(node)
  if (page) d.page = { id: page.id, name: page.name }
  if ("rotation" in node && node.rotation) d.rotation = round(node.rotation)
  if ("opacity" in node && node.opacity !== 1) d.opacity = round(node.opacity)
  d.locked = Boolean(node.locked)
  if (node.visible === false) d.visible = false
  if ("fills" in node) d.fills = paintsOut(node.fills)
  if ("strokes" in node) {
    d.strokes = paintsOut(node.strokes)
    if ("strokeWeight" in node) d.strokeWeight = node.strokeWeight === figma.mixed ? "mixed" : node.strokeWeight
    if ("dashPattern" in node && node.dashPattern && node.dashPattern.length) d.dashPattern = node.dashPattern.slice()
  }
  if ("cornerRadius" in node && typeof node.cornerRadius === "number" && node.cornerRadius) d.cornerRadius = node.cornerRadius
  var t = textTarget(node)
  if (t) d.textStyle = textStyleOut(t)
  if (node.type === "STICKY") {
    d.isWideWidth = node.isWideWidth
    d.authorVisible = node.authorVisible
    if (node.authorName) d.authorName = node.authorName
  }
  if (node.type === "CONNECTOR") {
    d.start = endpointOut(node.connectorStart)
    d.end = endpointOut(node.connectorEnd)
    d.startCap = node.connectorStartStrokeCap
    d.endCap = node.connectorEndStrokeCap
    d.label = node.text.characters
  }
  if (node.type === "SECTION") d.contentsHidden = Boolean(node.sectionContentsHidden)
  if (node.type === "CODE_BLOCK") d.code = node.code
  if (node.type === "EMBED") d.embed = node.embedData
  if (node.type === "LINK_UNFURL") d.linkUnfurl = node.linkUnfurlData
  if (node.type === "MEDIA") d.media = node.mediaData
  if (node.type === "VECTOR" || node.type === "HIGHLIGHT") {
    try {
      var paths = JSON.stringify(node.vectorPaths)
      d.paths = paths.length > 4000 ? paths.slice(0, 4000) + "…" : node.vectorPaths
    } catch (error) {
      d.paths = errorText(error)
    }
  }
  if (node.type === "TABLE") d.cells = tableCells(node, 400)
  if ("children" in node && node.type !== "TABLE") {
    d.children = depth > 0
      ? node.children.map(function (c) { return detail(c, depth - 1) })
      : node.children.map(describe)
  }
  return d
}

function textStyleOut(t) {
  var s = {}
  try {
    s.fontName = t.fontName === figma.mixed ? "mixed" : t.fontName
    s.fontSize = t.fontSize === figma.mixed ? "mixed" : t.fontSize
    s.fills = paintsOut(t.fills)
    if (hasProp(t, "textAlignHorizontal")) s.align = t.textAlignHorizontal
    if (hasProp(t, "textAlignVertical")) s.verticalAlign = t.textAlignVertical
    if (hasProp(t, "textAutoResize")) s.autoResize = t.textAutoResize
    var len = t.characters.length
    if (len > 0) {
      var segs = t.getStyledTextSegments(["fontName", "fontSize", "fills", "textDecoration", "hyperlink"])
      if (segs.length > 1 || segs.some(function (g) { return g.hyperlink || g.textDecoration !== "NONE" })) {
        s.segments = segs.slice(0, 50).map(function (g) {
          var o = { start: g.start, end: g.end, text: clipText(g.characters), font: g.fontName.family + " " + g.fontName.style, fontSize: g.fontSize }
          var c = paintsOut(g.fills)
          if (c && c[0] && c[0].color) o.color = c[0].color
          if (g.textDecoration && g.textDecoration !== "NONE") o.decoration = g.textDecoration
          if (g.hyperlink) o.link = { type: g.hyperlink.type, value: g.hyperlink.value }
          return o
        })
      }
    }
  } catch (error) {
    s.error = errorText(error)
  }
  return s
}

function tableCells(table, max) {
  var rows = []
  var count = 0
  for (var r = 0; r < table.numRows; r++) {
    var row = []
    for (var c = 0; c < table.numColumns; c++) {
      if (count++ >= max) return { rows: rows, truncated: true }
      var cell = table.cellAt(r, c)
      var o = { text: clipText(cell.text.characters) }
      var fill = paintsOut(cell.fills)
      if (fill && fill[0] && fill[0].color) o.fill = fill[0].color
      row.push(o)
    }
    rows.push(row)
  }
  return { rows: rows }
}

async function getNode(id) {
  var node = await figma.getNodeByIdAsync(String(id))
  if (!node || node.type === "PAGE" || node.type === "DOCUMENT") throw new Error("No node with id " + id + " on this board.")
  return node
}

async function getNodes(ids, max) {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error("ids must be a non-empty list of node ids.")
  if (max && ids.length > max) throw new Error("At most " + max + " ids per call.")
  var out = []
  for (var i = 0; i < ids.length; i++) out.push(await getNode(ids[i]))
  return out
}

async function getSection(id) {
  var node = await getNode(id)
  if (node.type !== "SECTION") throw new Error("Node " + id + " is a " + node.type + ", not a SECTION.")
  return node
}

async function getPage(input) {
  var pages = figma.root.children
  for (var i = 0; i < pages.length; i++) {
    if ((input.id && pages[i].id === String(input.id)) || (input.name && pages[i].name === String(input.name))) return pages[i]
  }
  throw new Error("No page " + (input.id || input.name) + ". Pages: " + pages.map(function (p) { return p.name + " (" + p.id + ")" }).join(", "))
}
