var readingOrder = (function boardTreeDomain() {
  // ------------------------------------------------------------------ board tree

  function roleOf(node) {
    switch (node.type) {
      case "TEXT": {
        var size = fontSizeOf(node)
        if (size >= 24) return "heading"
        if (size && size <= 12) return "label"
        return "body"
      }
      case "STICKY": return "sticky"
      case "SHAPE_WITH_TEXT": return "card"
      case "SECTION":
      case "GROUP": return "container"
      case "TABLE": return "table"
      case "CODE_BLOCK": return "code"
      case "CONNECTOR": return "connector"
      case "MEDIA":
      case "LINK_UNFURL":
      case "EMBED": return "media"
      default:
        if (MARKUP_TYPES[node.type]) return "markup"
        if ("fills" in node && Array.isArray(node.fills) && node.fills.some(function (p) { return p.type === "IMAGE" })) return "media"
        return textOf(node) ? "label" : "shape"
    }
  }

  // Rows top→bottom (a tolerance band per row), then left→right.
  function readingOrder(items) {
    var sorted = items.slice().sort(function (a, b) { return a.b.y - b.b.y })
    var rows = []
    var cur = null
    for (var i = 0; i < sorted.length; i++) {
      var it = sorted[i]
      var tol = Math.max(16, Math.min(it.b.height, cur ? cur.h : it.b.height) * 0.5)
      if (cur && it.b.y - cur.y0 <= tol) {
        cur.items.push(it)
        cur.h = Math.max(cur.h, it.b.height)
      } else {
        cur = { y0: it.b.y, h: it.b.height, items: [it] }
        rows.push(cur)
      }
    }
    var out = []
    rows.forEach(function (r) {
      r.items.sort(function (a, b) { return a.b.x - b.b.x })
      out = out.concat(r.items)
    })
    return out
  }

  function treeNode(node, depth, opts, ctx) {
    ctx.count++
    ctx.counts[node.type] = (ctx.counts[node.type] || 0) + 1
    var o = { id: node.id, type: node.type, name: node.name, rev: rev(node), role: roleOf(node) }
    var b = node.absoluteBoundingBox || bbox(node)
    if (opts.geometry && b) o.bounds = box(b)
    if (opts.text) {
      var text = textOf(node)
      if (typeof text === "string" && text) o.text = text.length > 2000 ? text.slice(0, 2000) + "…" : text
    }
    if (opts.style) {
      var style = {}
      if (node.type === "STICKY") style.color = colorName(STICKY, node.fills)
      if (node.type === "SECTION") style.color = colorName(SECTION, node.fills)
      if (node.type === "SHAPE_WITH_TEXT") {
        style.shape = node.shapeType
        style.color = colorName(SHAPE, node.fills)
      }
      var c = "fills" in node ? solidColor(node.fills) : undefined
      if (c) style.fill = hex(c)
      var size = fontSizeOf(textTarget(node) || node)
      if (size) style.fontSize = size
      o.style = style
    }
    if (node.type === "TABLE") {
      var cells = tableCells(node, 400)
      o.table = { rows: cells.rows.map(function (r) { return r.map(function (c) { return c.text }) }), cols: node.numColumns, truncated: cells.truncated || undefined }
    }
    if (node.type === "SECTION") o.contentsHidden = Boolean(node.sectionContentsHidden) || undefined
    if ("children" in node && node.type !== "TABLE") {
      var kids = node.children.filter(function (c) {
        if (c.type === "CONNECTOR" || MARKUP_TYPES[c.type]) {
          ctx.counts[c.type] = (ctx.counts[c.type] || 0) + 1
          return false
        }
        return true
      })
      if (depth <= 0) {
        if (kids.length) o.childCount = kids.length
      } else {
        var ordered = readingOrder(kids.map(function (c) { return { node: c, b: c.absoluteBoundingBox || bbox(c) } }))
        o.children = []
        for (var i = 0; i < ordered.length; i++) {
          if (ctx.count >= ctx.limit) {
            ctx.truncated = true
            o.more = ordered.length - i
            break
          }
          o.children.push(treeNode(ordered[i].node, depth - 1, opts, ctx))
        }
      }
    }
    return o
  }

  function edgeOut(c) {
    var e = { id: c.id, rev: rev(c) }
    var s = c.connectorStart
    var t = c.connectorEnd
    if (!isFloating(s)) {
      e.from = s.endpointNodeId
      e.fromMagnet = s.magnet
    } else if (s && s.position) e.fromPoint = { x: Math.round(s.position.x), y: Math.round(s.position.y) }
    if (!isFloating(t)) {
      e.to = t.endpointNodeId
      e.toMagnet = t.magnet
    } else if (t && t.position) e.toPoint = { x: Math.round(t.position.x), y: Math.round(t.position.y) }
    var label = c.text && c.text.characters
    if (label) e.label = clipText(label)
    return e
  }

  tool("board_tree",
    "The best way to understand a board: a semantic tree of the page (or one section/group) in reading order (rows top→bottom, then left→right). Each node has id, type, name, rev, role (heading, body, label, sticky, card, container, table, code, media, shape), bounds, text; tables include a rows×cols matrix of cell text. Connectors come back as graph edges {from, to, magnets, label}; pen/highlighter/stamps as interpreted markup (same as read_markup). Also a summary (counts by type, sections). Pass the revs you read here in expect.revs when you change those nodes.",
    {
      pageId: str("Page (default current)."),
      rootId: str("Only this section/group subtree."),
      depth: int("Levels below the root (default 6, max 12)."),
      include: arr(str(), "Any of text, geometry, style (default text + geometry)."),
      limit: int("Max nodes (default 500, max 2000)."),
    }, [],
    async function (input) {
      var page = await markupScope(input)
      var include = Array.isArray(input.include) && input.include.length ? input.include.map(function (s) { return String(s).toLowerCase() }) : ["text", "geometry"]
      var opts = { text: include.indexOf("text") >= 0, geometry: include.indexOf("geometry") >= 0, style: include.indexOf("style") >= 0 }
      var depth = Math.min(Math.max(typeof input.depth === "number" ? input.depth : 6, 0), 12)
      var ctx = { count: 0, limit: Math.min(Math.max(Number(input.limit) || 500, 1), 2000), counts: {}, truncated: false }
      var rootNode = input.rootId ? await getNode(input.rootId) : page
      var root
      if (rootNode.type === "PAGE") {
        root = { id: page.id, type: "PAGE", name: page.name, rev: pageRev(page), role: "page", children: [] }
        var kids = page.children.filter(function (c) {
          if (c.type === "CONNECTOR" || MARKUP_TYPES[c.type]) {
            ctx.counts[c.type] = (ctx.counts[c.type] || 0) + 1
            return false
          }
          return true
        })
        var ordered = readingOrder(kids.map(function (c) { return { node: c, b: c.absoluteBoundingBox || bbox(c) } }))
        for (var i = 0; i < ordered.length; i++) {
          if (ctx.count >= ctx.limit) {
            ctx.truncated = true
            root.more = ordered.length - i
            break
          }
          root.children.push(treeNode(ordered[i].node, depth - 1, opts, ctx))
        }
      } else root = treeNode(rootNode, depth, opts, ctx)
      var scope = rootNode.type === "PAGE" ? page : rootNode
      var connectors = "findAll" in scope ? scope.findAll(function (n) { return n.type === "CONNECTOR" }) : []
      var markup = []
      try {
        markup = await collectMarkup(page, {})
        if (rootNode.type !== "PAGE") {
          var rb = rootNode.absoluteBoundingBox
          markup = markup.filter(function (m) { return overlapArea(rb, { x: m.bounds.x, y: m.bounds.y, width: m.bounds.w, height: m.bounds.h }) > 0 })
        }
      } catch (error) {
        markup = [{ error: errorText(error) }]
      }
      var sections = ("findAll" in scope ? scope.findAll(function (n) { return n.type === "SECTION" }) : []).map(function (s) {
        return { id: s.id, name: s.name, childCount: s.children.length }
      })
      return {
        rev: pageRev(page),
        root: root,
        edges: connectors.slice(0, 1000).map(edgeOut),
        markup: markup,
        summary: { counts: ctx.counts, sections: sections, nodes: ctx.count, truncated: ctx.truncated || undefined },
      }
    }, { readOnly: true })

  return readingOrder
})()
