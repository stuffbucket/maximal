;(function arrangeDomain() {
  tool("reorder", "Change stacking order within each node's parent: front, back, forward (one step) or backward.",
    { ids: IDS, to: str("front, back, forward or backward.") }, ["ids", "to"],
    async function (input) {
      var nodes = await getNodes(input.ids, 200)
      var to = String(input.to).toLowerCase()
      if (["front", "back", "forward", "backward"].indexOf(to) < 0) throw new Error("to must be front, back, forward or backward.")
      // Process in an order that keeps the set's relative stacking.
      nodes.sort(function (a, b) { return a.parent.children.indexOf(a) - b.parent.children.indexOf(b) })
      if (to === "forward" || to === "back") nodes.reverse()
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i]
        var p = n.parent
        var idx = p.children.indexOf(n)
        if (to === "front") p.appendChild(n)
        else if (to === "back") p.insertChild(0, n)
        // insertChild's index counts the node's current slot, so +2 moves up one.
        else if (to === "forward") { if (idx + 2 <= p.children.length) p.insertChild(idx + 2, n); else p.appendChild(n) }
        else if (idx > 0) p.insertChild(idx - 1, n)
      }
      return { order: nodes.map(function (n) { return { id: n.id, index: n.parent.children.indexOf(n), of: n.parent.children.length } }) }
    })

  function movable(nodes) {
    return nodes.filter(function (n) { return n.type !== "CONNECTOR" })
  }

  tool("align", "Align nodes' edges or centers (page coordinates). Connectors are skipped (they follow their ends).",
    {
      ids: IDS,
      edge: str("left, right, top, bottom, centerX (vertical center line) or centerY."),
      toId: str("Align to this node instead of the set's bounds."),
    }, ["ids", "edge"],
    async function (input) {
      var nodes = movable(await getNodes(input.ids, 200))
      var ref = input.toId ? bbox(await getNode(input.toId)) : unionBox(nodes)
      var edge = String(input.edge)
      for (var i = 0; i < nodes.length; i++) {
        var b = bbox(nodes[i])
        var x = b.x
        var y = b.y
        if (edge === "left") x = ref.x
        else if (edge === "right") x = ref.x + ref.width - b.width
        else if (edge === "centerX") x = ref.x + ref.width / 2 - b.width / 2
        else if (edge === "top") y = ref.y
        else if (edge === "bottom") y = ref.y + ref.height - b.height
        else if (edge === "centerY") y = ref.y + ref.height / 2 - b.height / 2
        else throw new Error("edge must be left, right, top, bottom, centerX or centerY.")
        moveAbs(nodes[i], x, y)
      }
      return { aligned: nodes.map(describe) }
    })

  tool("distribute",
    "Space nodes evenly along an axis, keeping the first and last in place, or with a fixed gap from the first.",
    { ids: IDS, axis: str("horizontal or vertical."), gap: num("Fixed gap instead of even spacing.") }, ["ids", "axis"],
    async function (input) {
      var nodes = movable(await getNodes(input.ids, 200))
      if (nodes.length < 2) throw new Error("Need at least two nodes.")
      var horiz = String(input.axis).toLowerCase().charAt(0) === "h"
      nodes.sort(function (a, b) { return horiz ? bbox(a).x - bbox(b).x : bbox(a).y - bbox(b).y })
      var boxes = nodes.map(bbox)
      var gap = input.gap
      if (typeof gap !== "number") {
        var first = boxes[0]
        var last = boxes[boxes.length - 1]
        var span = horiz ? last.x + last.width - first.x : last.y + last.height - first.y
        var total = 0
        for (var i = 0; i < boxes.length; i++) total += horiz ? boxes[i].width : boxes[i].height
        gap = (span - total) / (nodes.length - 1)
      }
      var pos = horiz ? boxes[0].x : boxes[0].y
      for (var k = 0; k < nodes.length; k++) {
        if (horiz) moveAbs(nodes[k], pos, boxes[k].y)
        else moveAbs(nodes[k], boxes[k].x, pos)
        pos += (horiz ? boxes[k].width : boxes[k].height) + gap
      }
      return { gap: round(gap), nodes: nodes.map(describe) }
    })

  tool("arrange_grid",
    "Lay out any nodes in a grid using their real sizes, in the order given. Origin defaults to the set's current top-left (page coordinates).",
    { ids: IDS, columns: int("Default: roughly square."), gap: num("Default 64."), x: num("Page x of the grid."), y: num("Page y of the grid.") }, ["ids"],
    async function (input) {
      var nodes = movable(await getNodes(input.ids, 400))
      var box = unionBox(nodes)
      var ox = typeof input.x === "number" ? input.x : box.x
      var oy = typeof input.y === "number" ? input.y : box.y
      var g = typeof input.gap === "number" ? input.gap : GAP
      var cols = Math.max(1, Number(input.columns) || Math.ceil(Math.sqrt(nodes.length)))
      var y = oy
      for (var r = 0; r * cols < nodes.length; r++) {
        var row = nodes.slice(r * cols, r * cols + cols)
        var x = ox
        var rowH = 0
        for (var i = 0; i < row.length; i++) {
          var b = bbox(row[i])
          moveAbs(row[i], x, y)
          x += b.width + g
          rowH = Math.max(rowH, b.height)
        }
        y += rowH + g
      }
      var sections = []
      for (var k = 0; k < nodes.length; k++) {
        var p = nodes[k].parent
        if (p.type === "SECTION" && sections.indexOf(p) < 0) sections.push(p)
      }
      sections.forEach(fitSection)
      return { arranged: nodes.map(describe) }
    })
})()
