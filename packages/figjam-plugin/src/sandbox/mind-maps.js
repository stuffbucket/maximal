var mindMapLayout = (function mindMapsDomain() {
  // ------------------------------------------------------------------ mind maps

  var MIND_COLORS = ["blue", "green", "violet", "orange", "pink", "teal", "red", "yellow"]
  var MIND_GAP_X = 96
  var MIND_GAP_Y = 24
  var MIND_MAX = 200

  function mindSize(text, depth) {
    var fs = depth === 0 ? 22 : depth === 1 ? 18 : 16
    var len = Math.max(1, String(text || "").length)
    var minW = depth === 0 ? 180 : 120
    var maxW = depth === 0 ? 320 : 260
    var w = Math.min(maxW, Math.max(minW, Math.round(len * fs * 0.55) + 48))
    var lines = Math.max(1, Math.ceil(len * fs * 0.55 / (w - 48)))
    var h = Math.max(depth === 0 ? 80 : 56, Math.round(lines * fs * 1.4) + 28)
    return { w: w, h: h, fontSize: fs }
  }

  // Lay out a tree {text, children} as a mind map. Pure: returns items
  // [{text, depth, branch, side, parent, x, y, w, h, fontSize}] with the root at
  // index 0 and its top-left at (0, 0); parent is an index. layout: right | both | radial.
  function mindMapLayout(root, layout) {
    layout = String(layout || "right").toLowerCase()
    if (["right", "both", "radial"].indexOf(layout) < 0) throw toolError("bad_input", "layout must be right, both or radial.")
    var items = []
    function add(n, depth, parent, branch) {
      if (items.length >= MIND_MAX) throw toolError("bad_input", "At most " + MIND_MAX + " mind map nodes per call.")
      var text = typeof n === "string" ? n : String((n && n.text) || "")
      var sz = mindSize(text, depth)
      var it = { text: text, depth: depth, parent: parent, branch: branch, w: sz.w, h: sz.h, fontSize: sz.fontSize, kids: [] }
      var idx = items.length
      items.push(it)
      var kids = n && typeof n === "object" && Array.isArray(n.children) ? n.children : []
      for (var i = 0; i < kids.length; i++) it.kids.push(add(kids[i], depth + 1, idx, depth === 0 ? i : branch))
      return idx
    }
    add(root, 0, -1, -1)
    var r = items[0]
    r.x = 0
    r.y = 0
    r.side = 0
    if (layout === "radial") radialLayout(items)
    else {
      var right = r.kids.slice()
      var left = []
      if (layout === "both" && r.kids.length > 1) {
        right = []
        var hr = 0
        var hl = 0
        var order = r.kids.slice().sort(function (a, b) { return blockHeight(items, b) - blockHeight(items, a) || a - b })
        order.forEach(function (k) {
          var bh = blockHeight(items, k)
          if (hr <= hl) { right.push(k); hr += bh + MIND_GAP_Y } else { left.push(k); hl += bh + MIND_GAP_Y }
        })
        right.sort(function (a, b) { return a - b })
        left.sort(function (a, b) { return a - b })
      }
      sideLayout(items, right, 1)
      sideLayout(items, left, -1)
    }
    items.forEach(function (it) { delete it.kids; it.x = Math.round(it.x); it.y = Math.round(it.y) })
    return items
  }

  function blockHeight(items, i) {
    var it = items[i]
    if (it.block !== undefined) return it.block
    var sum = 0
    for (var k = 0; k < it.kids.length; k++) sum += blockHeight(items, it.kids[k]) + (k ? MIND_GAP_Y : 0)
    it.block = Math.max(it.h, sum)
    return it.block
  }

  // One side of a horizontal tree: columns per depth, each subtree in its own band.
  function sideLayout(items, tops, dir) {
    if (!tops.length) return
    var r = items[0]
    var colW = {}
    function widths(i) {
      var it = items[i]
      colW[it.depth] = Math.max(colW[it.depth] || 0, it.w)
      it.kids.forEach(widths)
    }
    tops.forEach(widths)
    var edge = {} // depth -> x of the column's inner edge (left edge on the right side, right edge on the left)
    edge[1] = dir > 0 ? r.w + MIND_GAP_X : -MIND_GAP_X
    for (var d = 2; colW[d] !== undefined; d++) edge[d] = edge[d - 1] + dir * (colW[d - 1] + MIND_GAP_X)
    var total = 0
    tops.forEach(function (k, n) { total += blockHeight(items, k) + (n ? MIND_GAP_Y : 0) })
    var y = r.h / 2 - total / 2
    function place(i, top) {
      var it = items[i]
      var bh = blockHeight(items, i)
      it.side = dir
      it.x = dir > 0 ? edge[it.depth] : edge[it.depth] - it.w
      it.y = top + bh / 2 - it.h / 2
      var sum = 0
      it.kids.forEach(function (k, n) { sum += blockHeight(items, k) + (n ? MIND_GAP_Y : 0) })
      var ky = top + bh / 2 - sum / 2
      it.kids.forEach(function (k) {
        place(k, ky)
        ky += blockHeight(items, k) + MIND_GAP_Y
      })
    }
    tops.forEach(function (k) {
      place(k, y)
      y += blockHeight(items, k) + MIND_GAP_Y
    })
  }

  // Radial: each subtree gets an angle range by leaf count; rings are spaced so
  // neighbors on a ring and adjacent rings can't touch (bounding circles).
  function radialLayout(items) {
    function leaves(i) {
      var it = items[i]
      if (it.leaves) return it.leaves
      it.leaves = it.kids.length ? it.kids.reduce(function (s, k) { return s + leaves(k) }, 0) : 1
      return it.leaves
    }
    var r = items[0]
    if (!r.kids.length) return
    function assign(i, a0, a1) {
      var it = items[i]
      it.angle = (a0 + a1) / 2
      var total = leaves(i)
      var a = a0
      it.kids.forEach(function (k) {
        var span = (a1 - a0) * leaves(k) / total
        assign(k, a, a + span)
        a += span
      })
    }
    assign(0, -Math.PI, Math.PI)
    var byDepth = {}
    var maxDepth = 0
    items.forEach(function (it, i) {
      if (!i) return
      ;(byDepth[it.depth] = byDepth[it.depth] || []).push(it)
      maxDepth = Math.max(maxDepth, it.depth)
    })
    function diag(it) { return Math.sqrt(it.w * it.w + it.h * it.h) }
    var prevR = 0
    var prevD = diag(r)
    var cx = r.w / 2
    var cy = r.h / 2
    for (var d = 1; d <= maxDepth; d++) {
      var ring = byDepth[d].slice().sort(function (a, b) { return a.angle - b.angle })
      var maxD = Math.max.apply(null, ring.map(diag))
      var R = prevR + prevD / 2 + maxD / 2 + MIND_GAP_Y * 2
      for (var j = 0; ring.length > 1 && j < ring.length; j++) {
        var a = ring[j]
        var b = ring[(j + 1) % ring.length]
        var delta = b.angle - a.angle
        if (delta <= 0) delta += 2 * Math.PI
        delta = Math.min(delta, Math.PI)
        var need = ((diag(a) + diag(b)) / 2 + MIND_GAP_Y) / (2 * Math.sin(delta / 2))
        R = Math.max(R, need)
      }
      ring.forEach(function (it) {
        it.side = Math.cos(it.angle) >= 0 ? 1 : -1
        it.x = cx + R * Math.cos(it.angle) - it.w / 2
        it.y = cy + R * Math.sin(it.angle) - it.h / 2
      })
      prevR = R
      prevD = maxD
    }
  }

  // Root charcoal; topics in the branch hue; deeper levels in its light tint.
  function mindPreset(depth, hue) {
    if (depth === 0) return SHAPE.black
    if (isHex(hue)) {
      var c = parseHex(hue).color
      return { fill: depth === 1 ? c : WHITE, stroke: c, text: depth === 1 && luminance(c) < 0.4 ? WHITE : CHARCOAL }
    }
    var tint = findKey(SHAPE, "light" + hue)
    return depth === 1 || !tint ? pick(SHAPE, hue) : SHAPE[tint]
  }

  tool("create_mind_map",
    "Create a mind map (FigJam's Start a mind map): a root topic with nested branches as rounded shapes joined by curved connectors, balanced layout and consistent spacing, each top-level branch in its own color (saturated topic, light tints below). layout: right (default, tree to the right), both (branches split left/right, balanced) or radial (around the root). Up to 200 nodes. Pass clientId so a retry doesn't duplicate it.",
    {
      root: obj({ text: str(), children: arr({ type: "object", description: "{text, children: [...]} (recursive) or a string." }) }, "The root topic: {text, children: [{text, children}]}."),
      layout: str("right (default), both or radial."),
      colors: arr(str(), "Branch colors in order (default blue, green, violet, orange, pink, teal, red, yellow)."),
      sectionId: SECTION_ID,
      x: X,
      y: Y,
    }, ["root"],
    async function (input) {
      if (!input.root || (typeof input.root !== "string" && !String(input.root.text || "").trim())) throw toolError("bad_input", "root needs text.")
      var items = mindMapLayout(input.root, input.layout)
      var colors = Array.isArray(input.colors) && input.colors.length ? input.colors : MIND_COLORS
      var box = { x: 0, y: 0, x2: 0, y2: 0 }
      items.forEach(function (it) {
        box.x = Math.min(box.x, it.x)
        box.y = Math.min(box.y, it.y)
        box.x2 = Math.max(box.x2, it.x + it.w)
        box.y2 = Math.max(box.y2, it.y + it.h)
      })
      var section
      var origin
      if (input.sectionId) {
        section = await getSection(input.sectionId)
        var bottom = PAD
        for (var c = 0; c < section.children.length; c++) bottom = Math.max(bottom, section.children[c].y + section.children[c].height + GAP)
        origin = { x: typeof input.x === "number" ? input.x : PAD, y: typeof input.y === "number" ? input.y : bottom }
      } else origin = typeof input.x === "number" && typeof input.y === "number" ? { x: input.x, y: input.y } : freeSpot()
      var parent = section || activePage()
      var nodes = []
      for (var i = 0; i < items.length; i++) {
        var it = items[i]
        var shape = figma.createShapeWithText()
        shape.shapeType = "ROUNDED_RECTANGLE"
        parent.appendChild(shape)
        await loadFontFor(shape)
        shape.text.characters = it.text
        shape.text.fontSize = it.fontSize
        var hue = it.branch < 0 ? undefined : colors[it.branch % colors.length]
        var preset = mindPreset(it.depth, hue)
        shape.fills = [{ type: "SOLID", color: preset.fill }]
        shape.strokes = [{ type: "SOLID", color: preset.stroke }]
        shape.text.fills = [{ type: "SOLID", color: preset.text }]
        shape.resize(it.w, it.h)
        shape.x = origin.x + it.x - box.x
        shape.y = origin.y + it.y - box.y
        shape.name = it.text.slice(0, 60) || "Topic"
        nodes.push(shape)
      }
      var connectors = []
      for (var k = 1; k < items.length; k++) {
        var item = items[k]
        var conn = figma.createConnector()
        parent.appendChild(conn)
        var side = input.layout && String(input.layout).toLowerCase() === "radial" ? "AUTO" : null
        conn.connectorStart = { endpointNodeId: nodes[item.parent].id, magnet: side || (item.side < 0 ? "LEFT" : "RIGHT") }
        conn.connectorEnd = { endpointNodeId: nodes[k].id, magnet: side || (item.side < 0 ? "RIGHT" : "LEFT") }
        conn.connectorLineType = "CURVED"
        conn.connectorStartStrokeCap = "NONE"
        conn.connectorEndStrokeCap = "NONE"
        var branchHue = colors[item.branch % colors.length]
        conn.strokes = [solid(branchHue, CONNECTOR)]
        conn.strokeWeight = item.depth === 1 ? 4 : 3
        connectors.push(conn.id)
      }
      if (section) fitSection(section)
      return { id: nodes[0].id, rootId: nodes[0].id, created: nodes.map(describe), connectorIds: connectors, layout: String(input.layout || "right").toLowerCase() }
    })

  return mindMapLayout
})()
