var groupStickies = (function sortStickiesDomain() {
  var STICKY_ORDER = Object.keys(STICKY)

  // Group sticky facts {id, color, author, text} for sort_stickies.
  // color: palette order (custom last); author: alphabetical (no author last);
  // text: one alphabetical group. Within color/author groups, input order is kept.
  function groupStickies(items, by, groups) {
    function alpha(a, b) { return String(a.text || "").localeCompare(String(b.text || ""), undefined, { numeric: true, sensitivity: "base" }) }
    if (by === "text") return [{ label: null, ids: items.slice().sort(alpha).map(function (i) { return i.id }) }]
    if (by === "groups") {
      var known = {}
      items.forEach(function (i) { known[i.id] = true })
      var used = {}
      var out = (groups || []).map(function (g) {
        var ids = (g.ids || []).filter(function (id) { if (!known[id] || used[id]) return false; used[id] = true; return true })
        return { label: g.label === undefined ? g.title : g.label, ids: ids }
      }).filter(function (g) { return g.ids.length })
      var rest = items.filter(function (i) { return !used[i.id] }).map(function (i) { return i.id })
      if (rest.length) out.push({ label: "Other", ids: rest })
      return out
    }
    var key = by === "author" ? function (i) { return i.author || "" } : function (i) { return i.color || "custom" }
    var map = {}
    var keys = []
    items.forEach(function (i) {
      var k = key(i)
      if (!map[k]) { map[k] = []; keys.push(k) }
      map[k].push(i.id)
    })
    keys.sort(function (a, b) {
      if (by === "author") {
        if (!a || !b) return !a ? 1 : -1
        return a.localeCompare(b, undefined, { sensitivity: "base" })
      }
      var ia = STICKY_ORDER.indexOf(a)
      var ib = STICKY_ORDER.indexOf(b)
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
    })
    return keys.map(function (k) {
      var label = by === "author" ? (k || "No author") : k.charAt(0).toUpperCase() + k.slice(1)
      return { label: label, ids: map[k] }
    })
  }

  tool("sort_stickies",
    "Sort and arrange stickies (FigJam's sort by color/author and AI sort/cluster, rebuilt; the native AI command isn't callable). Pick stickies by ids or sectionId; by: color (palette order), author, text (alphabetical grid), or groups: [{label, ids}] that you (the model) clustered from get_selection/board_tree — unlisted stickies go to \"Other\". Lays groups out as columns (wrapping after maxPerColumn) from the stickies' current top-left (or the section's), with a text header per column unless headers is false. One undo step. Returns groups [{label, ids, headerId}].",
    {
      ids: IDS,
      sectionId: str("Sort the stickies directly inside this section."),
      by: str("color, author, text or groups."),
      groups: arr(obj({ label: str(), ids: arr(str()) }), "by groups: the clusters, in column order."),
      headers: bool("Header text above each column (default true; never for by text)."),
      maxPerColumn: int("Stickies per column before wrapping (default 6)."),
      gap: num("Gap between stickies (default 24)."),
    }, [],
    async function (input) {
      var by = oneOf(["COLOR", "AUTHOR", "TEXT", "GROUPS"], input.by || (input.groups ? "groups" : "color"), "by").toLowerCase()
      var stickies
      var section = null
      if (input.sectionId) {
        section = await getSection(input.sectionId)
        stickies = section.children.filter(function (n) { return n.type === "STICKY" })
        if (Array.isArray(input.ids) && input.ids.length) stickies = stickies.filter(function (n) { return input.ids.indexOf(n.id) >= 0 })
      } else stickies = (await getNodes(input.ids, 500)).filter(function (n) { return n.type === "STICKY" })
      if (!stickies.length) throw new Error("No stickies to sort (pass ids or a sectionId that contains stickies).")
      stickies = nodesInReadingOrder(stickies)
      var byId = {}
      var items = stickies.map(function (n) {
        byId[n.id] = n
        return { id: n.id, color: colorName(STICKY, n.fills), author: n.authorName || "", text: textOf(n) || "" }
      })
      var groups = groupStickies(items, by, input.groups)
      var gap = typeof input.gap === "number" ? input.gap : 24
      var per = Math.max(1, Number(input.maxPerColumn) || 6)
      var headers = by !== "text" && input.headers !== false
      var origin
      if (section) { var sb = bbox(section); origin = { x: sb.x + PAD, y: sb.y + PAD } } else origin = unionBox(stickies)
      var x = origin.x
      var top = origin.y
      var made = []
      var out = []
      if (headers) await figma.loadFontAsync({ family: "Inter", style: "Bold" })
      for (var g = 0; g < groups.length; g++) {
        var grp = groups[g]
        var nodes = grp.ids.map(function (id) { return byId[id] })
        var colW = Math.max.apply(null, nodes.map(function (n) { return n.width }))
        var rowH = Math.max.apply(null, nodes.map(function (n) { return n.height }))
        var y0 = top
        var headerId = null
        if (headers && grp.label) {
          var t = figma.createText()
          t.fontName = { family: "Inter", style: "Bold" }
          t.fontSize = 24
          t.characters = String(grp.label)
          t.fills = [{ type: "SOLID", color: CHARCOAL }]
          insertAfter(nodes[nodes.length - 1], t)
          moveAbs(t, x, top)
          y0 = top + t.height + 16
          headerId = t.id
          made.push(t)
        }
        var cols = by === "text" ? Math.ceil(Math.sqrt(nodes.length)) : Math.ceil(nodes.length / per)
        for (var k = 0; k < nodes.length; k++) {
          var cx = by === "text" ? k % cols : Math.floor(k / per)
          var cy = by === "text" ? Math.floor(k / cols) : k % per
          moveAbs(nodes[k], x + cx * (colW + gap), y0 + cy * (rowH + gap))
        }
        x += cols * (colW + gap) + (by === "text" ? 0 : GAP - gap)
        out.push({ label: grp.label, ids: grp.ids, headerId: headerId })
      }
      if (section) fitSection(section)
      return { groups: out, created: made.map(describe) }
    })

  return groupStickies
})()
