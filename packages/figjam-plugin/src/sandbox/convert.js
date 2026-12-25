// ------------------------------------------------------------------ tools: convert, copy_style, sort_stickies
//
// Context-menu actions FigJam has no plugin API for, rebuilt from primitives.
// Not possible from a plugin: clipboard (copy/paste/paste here), native
// FigJam AI actions (our model does them), creating native stamps/washi
// tape/pen strokes, comments (the comment tools use the REST API instead).

// Closest palette entry by RGB distance.
function nearestName(palette, c, keys) {
  var best
  var bestD = Infinity
  ;(keys || Object.keys(palette)).forEach(function (k) {
    var p = palette[k].fill || palette[k]
    var d = (p.r - c.r) * (p.r - c.r) + (p.g - c.g) * (p.g - c.g) + (p.b - c.b) * (p.b - c.b)
    if (d < bestD) { bestD = d; best = k }
  })
  return best
}

var COLOR_ALIASES = { black: "gray", darkGray: "gray", lightGray: "gray" }

// Translate a node's color between palettes (sticky ↔ shape ↔ table): same
// name when both have it, black/grays → gray, else nearest by RGB.
function mapColorName(fromPalette, toPalette, paints) {
  var c = solidColor(paints)
  if (!c) return undefined
  var name = fromPalette ? colorName(fromPalette, paints) : "custom"
  if (name && name !== "custom") {
    if (toPalette[name]) return name
    if (COLOR_ALIASES[name] && toPalette[COLOR_ALIASES[name]]) return COLOR_ALIASES[name]
  }
  return nearestName(toPalette, c, toPalette === SHAPE ? SHAPE_BASE_KEYS : undefined)
}

function insertAfter(old, node) {
  var parent = old.parent
  parent.insertChild(parent.children.indexOf(old) + 1, node)
}

function centerOn(node, box) {
  moveAbs(node, box.x + box.width / 2 - node.width / 2, box.y + box.height / 2 - node.height / 2)
}

// Point every connector end attached to oldId at newId (same magnet when allowed).
function reattachConnectors(oldId, newId) {
  var count = 0
  var conns = activePage().findAll(function (n) { return n.type === "CONNECTOR" })
  conns.forEach(function (c) {
    ;["connectorStart", "connectorEnd"].forEach(function (key) {
      var ep = c[key]
      if (!ep || isFloating(ep) || ep.endpointNodeId !== oldId) return
      try {
        c[key] = { endpointNodeId: newId, magnet: ep.magnet || "AUTO" }
      } catch (error) {
        try {
          c[key] = { endpointNodeId: newId, magnet: "AUTO" }
        } catch (error2) {
          return // this node type can't take connectors; the end goes with the original
        }
      }
      count++
    })
  })
  return count
}

function nodesInReadingOrder(nodes) {
  return readingOrder(nodes.map(function (n) { return { node: n, b: bbox(n) } })).map(function (it) { return it.node })
}

function urlOf(node) {
  if (node.type === "LINK_UNFURL" && node.linkUnfurlData) return node.linkUnfurlData.url
  if (node.type === "EMBED" && node.embedData) return node.embedData.srcUrl
  if (node.type === "TEXT") {
    var link = node.hyperlink
    if (link && link !== figma.mixed && link.type === "URL") return link.value
    var t = String(node.characters || "").trim()
    if (/^https?:\/\/\S+$/i.test(t)) return t
  }
  return undefined
}

async function setNodeText(node, text) {
  var t = textTarget(node)
  await loadTextFont(t)
  t.characters = text
}

// Make the single-node replacement for `old` (not yet placed).
async function makeConverted(old, to, input) {
  var text = textOf(old) || ""
  var n
  if (to === "STICKY") {
    n = figma.createSticky()
    var sc = input.color || (old.type === "SHAPE_WITH_TEXT" ? mapColorName(SHAPE, STICKY, old.fills) : "yellow")
    n.fills = [solid(sc, STICKY)]
    await setNodeText(n, text)
    if (text.length > 80) n.isWideWidth = true
  } else if (to === "SHAPE") {
    n = figma.createShapeWithText()
    n.shapeType = input.shape ? oneOf(SHAPES, input.shape, "shape") : "SQUARE"
    var shc = input.color || (old.type === "STICKY" ? mapColorName(STICKY, SHAPE, old.fills) : "white")
    n.resize(Math.max(old.width, 120), Math.max(old.height, 60))
    await setNodeText(n, text)
    applyShapeColors(n, { color: shc })
  } else if (to === "TEXT") {
    n = figma.createText()
    await figma.loadFontAsync(DEFAULT_FONT)
    n.fontName = DEFAULT_FONT
    var url = urlOf(old)
    if (old.type === "LINK_UNFURL" || old.type === "EMBED") {
      var title = (old.linkUnfurlData && old.linkUnfurlData.title) || url || ""
      n.characters = title
      if (url && title) n.setRangeHyperlink(0, title.length, { type: "URL", value: url })
    } else {
      n.characters = text
      var src = textTarget(old)
      if (src && typeof src.fontSize === "number") n.fontSize = src.fontSize
    }
    n.fills = [{ type: "SOLID", color: CHARCOAL }]
  } else if (to === "LINK") {
    var u = urlOf(old)
    if (!u) throw new Error("Node " + old.id + " has no URL to unfurl (needs a text link or a URL as its text).")
    if (typeof figma.createLinkPreviewAsync !== "function") throw new Error("This Figma version has no createLinkPreviewAsync.")
    n = await figma.createLinkPreviewAsync(u)
  } else throw new Error("Unsupported target " + to)
  return n
}

async function replaceNode(old, n) {
  var box = bbox(old)
  insertAfter(old, n)
  centerOn(n, box)
  var re = reattachConnectors(old.id, n.id)
  var oldId = old.id
  old.remove()
  return { from: oldId, id: n.id, type: n.type, reattached: re }
}

var CONVERTIBLE = { STICKY: true, SHAPE_WITH_TEXT: true, TEXT: true, LINK_UNFURL: true, EMBED: true }

tool("convert_node",
  "Convert nodes in place (FigJam's convert / quick-action menu, rebuilt: the API has no convert). to: STICKY, SHAPE or TEXT (between stickies, shapes-with-text and text: keeps text, center position and parent; sticky↔shape colors map to the nearest palette color; connectors are re-attached to the new node; the original is deleted), TABLE (stickies → one table, one row per sticky in reading order; columns pick text/author/color), STICKIES (table → one sticky per non-empty cell, laid out like the table), LINK (text URL → link preview; Figma decides card vs embed by provider, so card↔embed can't be forced), TEXT from a link preview/embed (title as a text link). replaceWith: swap each node for a copy of that node at the same center/size (\"paste to replace\", no clipboard). Destructive (originals are removed unless keepOriginals): needs expect or confirm. Returns converted [{from, id, type, reattached}], created, replaced.",
  {
    ids: IDS,
    to: str("STICKY, SHAPE, TEXT, TABLE, STICKIES or LINK."),
    shape: str("to SHAPE: shape type (default SQUARE)."),
    color: str("Palette name for the new node(s) instead of the mapped color."),
    replaceWith: str("Instead of to: id of a node to copy in place of each node in ids."),
    columns: arr(str(), "to TABLE: fields per row, from text, author, color (default [text])."),
    header: bool("to TABLE: add a header row of field names (default true). to STICKIES: include row 0 (default false)."),
    keepOriginals: bool("to TABLE / STICKIES: keep the source nodes."),
  }, ["ids"],
  async function (input) {
    var nodes = await getNodes(input.ids, 200)
    var converted = []
    var created = []
    if (input.replaceWith) {
      var source = await getNode(input.replaceWith)
      for (var r = 0; r < nodes.length; r++) {
        var target = nodes[r]
        if (target.id === source.id) continue
        var copy = source.clone()
        if (copy.type !== "STICKY" && copy.type !== "CONNECTOR" && "resize" in copy) {
          try {
            if (copy.type === "SECTION") copy.resizeWithoutConstraints(target.width, target.height)
            else copy.resize(target.width, target.height)
          } catch (error) { /* keep the source size */ }
        }
        var rr = await replaceNode(target, copy)
        converted.push(rr)
        created.push(describe(copy))
      }
      return { converted: converted, created: created, replaced: converted.map(function (c) { return c.from }) }
    }
    var to = oneOf(["STICKY", "SHAPE", "SHAPE_WITH_TEXT", "TEXT", "TABLE", "STICKIES", "LINK"], input.to, "to")
    if (to === "SHAPE_WITH_TEXT") to = "SHAPE"
    if (to === "TABLE") {
      var fields = Array.isArray(input.columns) && input.columns.length ? input.columns.map(function (f) { return oneOf(["TEXT", "AUTHOR", "COLOR"], f, "column").toLowerCase() }) : ["text"]
      var ordered = nodesInReadingOrder(nodes)
      var header = input.header !== false
      var table = figma.createTable(ordered.length + (header ? 1 : 0), fields.length)
      var box = unionBox(ordered)
      insertAfter(ordered[ordered.length - 1], table)
      moveAbs(table, box.x, box.y)
      var rows = []
      if (header) rows.push(fields.map(function (f) { return f.charAt(0).toUpperCase() + f.slice(1) }))
      ordered.forEach(function (n) {
        rows.push(fields.map(function (f) {
          if (f === "text") return textOf(n) || ""
          if (f === "author") return n.authorName || ""
          var pal = paletteFor(n)
          return pal ? colorName(pal, n.fills) || "" : ""
        }))
      })
      for (var tr = 0; tr < rows.length; tr++) {
        for (var tc = 0; tc < fields.length; tc++) {
          var cellText = table.cellAt(tr, tc).text
          await loadTextFont(cellText)
          cellText.characters = String(rows[tr][tc])
        }
      }
      if (!input.keepOriginals) ordered.forEach(function (n) { reattachConnectors(n.id, table.id); n.remove() })
      return { converted: [{ from: ordered.map(function (n) { return n.id }), id: table.id, type: "TABLE" }], created: [describe(table)], replaced: input.keepOriginals ? [] : ordered.map(function (n) { return n.id }) }
    }
    if (to === "STICKIES") {
      for (var ti = 0; ti < nodes.length; ti++) {
        var tbl = nodes[ti]
        if (tbl.type !== "TABLE") throw new Error("Node " + tbl.id + " is a " + tbl.type + "; to STICKIES needs a TABLE.")
        var tb = bbox(tbl)
        var made = []
        var first = input.header === true ? 0 : 1
        for (var row = first; row < tbl.numRows; row++) {
          for (var col = 0; col < tbl.numColumns; col++) {
            var txt = tbl.cellAt(row, col).text.characters
            if (!String(txt).trim()) continue
            var st = figma.createSticky()
            st.fills = [solid(input.color || "yellow", STICKY)]
            await setNodeText(st, txt)
            insertAfter(tbl, st)
            moveAbs(st, tb.x + col * (st.width + 24), tb.y + (row - first) * (st.height + 24))
            made.push(st)
          }
        }
        var tid = tbl.id
        if (!input.keepOriginals) tbl.remove()
        converted.push({ from: tid, ids: made.map(function (m) { return m.id }), type: "STICKY" })
        made.forEach(function (m) { created.push(describe(m)) })
      }
      return { converted: converted, created: created, replaced: input.keepOriginals ? [] : converted.map(function (c) { return c.from }) }
    }
    for (var i = 0; i < nodes.length; i++) {
      var old = nodes[i]
      if (!CONVERTIBLE[old.type]) throw new Error("Node " + old.id + " is a " + old.type + "; convert_node handles stickies, shapes, text, link previews and embeds (and tables with to STICKIES).")
      var want = to === "SHAPE" ? "SHAPE_WITH_TEXT" : to === "LINK" ? null : to
      if (want && old.type === want) continue
      var n = await makeConverted(old, to, input)
      var res = await replaceNode(old, n)
      converted.push(res)
      created.push(describe(n))
    }
    return { converted: converted, created: created, replaced: converted.map(function (c) { return c.from }) }
  })
