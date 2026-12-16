// ------------------------------------------------------------------ tools: view

tool("focus", "Select the given nodes and zoom the user's view to them.", { ids: IDS }, ["ids"],
  async function (input) {
    var nodes = []
    var ids = Array.isArray(input.ids) ? input.ids : []
    for (var i = 0; i < ids.length; i++) nodes.push(await getNode(ids[i]))
    if (nodes.length === 0) return { focused: [] }
    figma.currentPage.selection = nodes
    figma.viewport.scrollAndZoomIntoView(nodes)
    return { focused: nodes.map(function (n) { return n.id }) }
  }, { readOnly: true })

// Color key of a node: first solid fill (strokes for connectors/vectors).
function nodePaints(node) {
  if (node.type === "CONNECTOR" || node.type === "VECTOR" || node.type === "HIGHLIGHT") return node.strokes
  return node.fills
}
function paletteFor(node) {
  return { STICKY: STICKY, SECTION: SECTION, SHAPE_WITH_TEXT: SHAPE, TABLE: TABLE, CONNECTOR: CONNECTOR }[node.type]
}

// Does a node satisfy {type?, color?, shape?, author?}? color is hex or a
// palette name for the node's own type.
function matchNode(node, crit) {
  if (crit.type && node.type !== String(crit.type).toUpperCase()) return false
  if (crit.shape && node.shapeType !== String(crit.shape).toUpperCase()) return false
  if (crit.author !== undefined && crit.author !== null && String(node.authorName || "").toLowerCase() !== String(crit.author).toLowerCase()) return false
  if (crit.color) {
    var c = solidColor(nodePaints(node))
    if (!c) return false
    if (isHex(crit.color)) {
      if (hex(c) !== hex(parseHex(crit.color).color)) return false
    } else {
      var pal = paletteFor(node)
      if (!pal || String(colorName(pal, nodePaints(node))).toLowerCase() !== String(crit.color).toLowerCase()) return false
    }
  }
  return true
}

tool("select", "Set the selection without moving the view. Either ids (empty clears it) or match: select matching nodes (same type / fill color / shape type / author as a reference node via sameAs + by, or explicit type/color/shape/author), optionally only inside a section; match {all: true} alone = select all top-level nodes on the page (or all in inSectionId). Returns the selected ids.",
  {
    ids: IDS,
    match: obj({
      sameAs: str("Reference node id."),
      by: arr(str(), "With sameAs: which of type, color, shape, author to match (default [\"type\"])."),
      type: str("Node type, e.g. STICKY, SHAPE_WITH_TEXT, CONNECTOR."),
      color: str("Hex, or palette name for the node's type (e.g. yellow)."),
      shape: str("Shape type, e.g. DIAMOND."),
      author: str("Sticky author name."),
      inSectionId: str("Only within this section."),
      all: bool("No filters: everything (top-level on the page, or all inside inSectionId)."),
    }, "Select by criteria instead of ids."),
  }, [],
  async function (input) {
    var nodes = []
    if (input.match) {
      var m = input.match
      var crit = { type: m.type, color: m.color, shape: m.shape, author: m.author }
      if (m.sameAs) {
        var ref = await getNode(m.sameAs)
        var by = Array.isArray(m.by) && m.by.length ? m.by : ["type"]
        by.forEach(function (k) {
          k = String(k).toLowerCase()
          if (k === "type") crit.type = ref.type
          else if (k === "color") { var rc = solidColor(nodePaints(ref)); if (!rc) throw new Error("Reference node has no solid color."); crit.color = hex(rc) }
          else if (k === "shape") crit.shape = ref.shapeType
          else if (k === "author") crit.author = ref.authorName || ""
          else throw new Error("Unknown match.by \"" + k + "\". Use type, color, shape, author.")
        })
      }
      var filtered = crit.type || crit.color || crit.shape || (crit.author !== undefined && crit.author !== null)
      if (!filtered && !m.all) throw new Error("match needs sameAs, a filter (type/color/shape/author) or all: true.")
      var scope = m.inSectionId ? await getSection(m.inSectionId) : figma.currentPage
      var pool = filtered || m.inSectionId ? scope.findAll() : scope.children.slice()
      nodes = pool.filter(function (n) { return matchNode(n, crit) })
    } else {
      var ids = Array.isArray(input.ids) ? input.ids : []
      for (var i = 0; i < ids.length; i++) nodes.push(await getNode(ids[i]))
    }
    figma.currentPage.selection = nodes
    var out = nodes.map(function (n) { return n.id })
    return { selected: out.slice(0, 400), count: out.length }
  }, { readOnly: true })

function viewportOut() {
  var v = figma.viewport
  return { center: { x: Math.round(v.center.x), y: Math.round(v.center.y) }, zoom: round(v.zoom), bounds: viewportBounds() }
}

tool("viewport",
  "Read or move the user's view: zoom to node ids or a page rect, or set center/zoom. With no arguments, returns the current center, zoom and visible bounds.",
  {
    ids: IDS,
    rect: obj({ x: num(), y: num(), width: num(), height: num() }, "Page rectangle to fit on screen."),
    center: obj(POINT),
    zoom: num("1 = 100%."),
  }, [],
  async function (input) {
    try {
      void figma.viewport.zoom
    } catch (error) {
      return { available: false, error: "No viewport in this runtime: " + errorText(error) }
    }
    if (Array.isArray(input.ids) && input.ids.length) figma.viewport.scrollAndZoomIntoView(await getNodes(input.ids, 400))
    else if (input.rect && input.rect.width > 0 && input.rect.height > 0) {
      var v = figma.viewport
      var screenW = v.bounds.width * v.zoom
      var screenH = v.bounds.height * v.zoom
      figma.viewport.center = { x: input.rect.x + input.rect.width / 2, y: input.rect.y + input.rect.height / 2 }
      figma.viewport.zoom = Math.min(screenW / (input.rect.width * 1.1), screenH / (input.rect.height * 1.1))
    }
    if (input.center && typeof input.center.x === "number") figma.viewport.center = { x: input.center.x, y: input.center.y }
    if (typeof input.zoom === "number" && input.zoom > 0) figma.viewport.zoom = input.zoom
    return viewportOut()
  }, { readOnly: true })
