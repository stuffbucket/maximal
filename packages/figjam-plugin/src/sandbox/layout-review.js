var layoutReviewDomain = (function () {
  // ------------------------------------------------------------------ tools: layout review

  function solidColor(paints) {
    if (!Array.isArray(paints)) return undefined
    for (var i = paints.length - 1; i >= 0; i--) {
      if (paints[i].type === "SOLID" && paints[i].visible !== false) return paints[i].color
    }
    return undefined
  }

  function luminance(c) {
    function ch(v) { return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
  }

  function contrastRatio(a, b) {
    var la = luminance(a)
    var lb = luminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }

  function overlapArea(a, b) {
    var w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
    var hh = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
    return w > 0 && hh > 0 ? w * hh : 0
  }

  function segsCross(p1, p2, p3, p4) {
    function o(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
    var d1 = o(p3, p4, p1)
    var d2 = o(p3, p4, p2)
    var d3 = o(p1, p2, p3)
    var d4 = o(p1, p2, p4)
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  }

  function segHitsBox(p, q, b) {
    // Sample the segment; good enough for layout hints.
    for (var t = 0.1; t < 0.95; t += 0.1) {
      var x = p.x + (q.x - p.x) * t
      var y = p.y + (q.y - p.y) * t
      if (x > b.x + 4 && x < b.x + b.width - 4 && y > b.y + 4 && y < b.y + b.height - 4) return true
    }
    return false
  }

  // Page point where a connector end attaches (side midpoint of the node's box).
  async function endPoint(ep) {
    if (!ep) return undefined
    if (isFloating(ep)) return ep.position ? { x: ep.position.x, y: ep.position.y } : undefined
    var n = await figma.getNodeByIdAsync(ep.endpointNodeId)
    if (!n || !("absoluteTransform" in n)) return undefined
    var b = bbox(n)
    var m = ep.magnet
    if (m === "TOP") return { x: b.x + b.width / 2, y: b.y }
    if (m === "BOTTOM") return { x: b.x + b.width / 2, y: b.y + b.height }
    if (m === "LEFT") return { x: b.x, y: b.y + b.height / 2 }
    if (m === "RIGHT") return { x: b.x + b.width, y: b.y + b.height / 2 }
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, center: true, box: b }
  }

  function isMarker(n) {
    return n.type === "STAMP" || n.type === "VECTOR" || n.type === "HIGHLIGHT" || /^Stamp:/.test(n.name || "") ||
      (n.type === "SHAPE_WITH_TEXT" && n.shapeType === "ELLIPSE" && n.width <= 72 && n.height <= 72)
  }

  function fontSizeOf(t) {
    try {
      return typeof t.fontSize === "number" ? t.fontSize : undefined
    } catch (error) {
      return undefined
    }
  }

  function lineGroups(items, key, tol) {
    // Group boxes whose `key` center is within tol of the group's first member.
    var sorted = items.slice().sort(function (a, b) { return a[key] - b[key] })
    var groups = []
    for (var i = 0; i < sorted.length; i++) {
      var g = groups[groups.length - 1]
      if (g && Math.abs(sorted[i][key] - g[0][key]) <= tol) g.push(sorted[i])
      else groups.push([sorted[i]])
    }
    return groups
  }

  async function reviewContainer(container, kids, issues, connectors) {
    var items = []
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i]
      if (n.type === "CONNECTOR") {
        connectors.push(n)
        continue
      }
      if (!n.visible || !("absoluteTransform" in n)) continue
      var b = bbox(n)
      items.push({ node: n, b: b, cx: b.x + b.width / 2, cy: b.y + b.height / 2, marker: isMarker(n) })
    }
    var solids = items.filter(function (it) { return !it.marker })

    // Overlaps.
    for (var a = 0; a < solids.length; a++) {
      for (var c = a + 1; c < solids.length; c++) {
        var area = overlapArea(solids[a].b, solids[c].b)
        if (area > 4) issues.push({ type: "overlap", ids: [solids[a].node.id, solids[c].node.id], message: solids[a].node.type + " and " + solids[c].node.type + " overlap.", fix: "Move one of them (arrange_grid / distribute) so there's a gap of at least 24px." })
      }
    }

    // Text size / overflow / contrast on shapes, stickies and text.
    for (var t = 0; t < solids.length; t++) {
      var node = solids[t].node
      var bx = solids[t].b
      var sub = node.type === "TEXT" ? node : (node.type === "SHAPE_WITH_TEXT" || node.type === "STICKY") ? node.text : undefined
      if (!sub) continue
      var chars = ""
      try { chars = sub.characters || "" } catch (error) { chars = "" }
      var fs = fontSizeOf(sub)
      if (fs && node.type === "SHAPE_WITH_TEXT" && Math.min(bx.width, bx.height) >= 80 && bx.width >= 120 && fs < 14 && chars) {
        issues.push({ type: "text-too-small", ids: [node.id], message: "Font " + fs + "px is small for a " + Math.round(bx.width) + "×" + Math.round(bx.height) + " shape.", fix: "update_node fontSize 16–18 (or larger for big shapes)." })
      }
      if (fs && chars && node.type === "SHAPE_WITH_TEXT") {
        var perLine = Math.max(1, Math.floor((bx.width - 24) / (fs * 0.55)))
        var lines = 0
        chars.split("\n").forEach(function (l) { lines += Math.max(1, Math.ceil(l.length / perLine)) })
        if (lines * fs * 1.3 > bx.height - 12) issues.push({ type: "text-overflow", ids: [node.id], message: "Text likely overflows the shape (~" + lines + " lines at " + fs + "px).", fix: "Enlarge the shape, shorten the text, or lower the font size." })
      }
      if (fs && chars.trim()) {
        var fam = ""
        try { fam = sub.fontName && sub.fontName !== figma.mixed ? sub.fontName.family : "" } catch (error) { fam = "" }
        if (fam && !rampMatch(fs, fam, node.type === "STICKY")) {
          var near = nearestRole(fs, fam)
          issues.push({ type: "off-ramp-text", priority: "low", ids: [node.id], message: "Text is " + fam + " " + fs + "px, which matches no type ramp role.", fix: "update_node textStyle " + near.role + " (" + FONT_PRESETS[near.family][0].family + " " + near.style + " " + near.size + "/" + near.lineHeight + ")." })
        }
      }
      if (fs && node.type === "TEXT" && fs < 12) issues.push({ type: "text-too-small", ids: [node.id], message: "Text is " + fs + "px; unreadable at 100% zoom.", fix: "Use ≥ 14px (16–18 for body, 32+ headings)." })
      var bg = node.type === "TEXT" ? (container.type === "SECTION" ? solidColor(container.fills) : WHITE) : solidColor(node.fills)
      var fg
      try { fg = solidColor(sub.fills) } catch (error) { fg = undefined }
      if (bg && fg && chars) {
        var ratio = contrastRatio(fg, bg)
        var need = fs && fs >= 18 ? 3 : 4.5
        if (ratio < need) issues.push({ type: "low-contrast", ids: [node.id], message: "Text contrast " + ratio.toFixed(2) + ":1 (" + hex(fg) + " on " + hex(bg) + ") is below " + need + ":1.", fix: "Use a darker/lighter textColor or a lighter fill (e.g. white text on dark presets, charcoal on light)." })
      }
    }

    // Rows/columns: uneven gaps and near-miss alignment.
    function gapsCheck(axis) {
      var key = axis === "row" ? "cy" : "cx"
      var groups = lineGroups(solids, key, 6)
      for (var g = 0; g < groups.length; g++) {
        var grp = groups[g]
        if (grp.length < 2) continue
        var off = grp.filter(function (it) { return Math.abs(it[key] - grp[0][key]) > 0.5 })
        if (off.length) issues.push({ type: "near-miss-alignment", ids: grp.map(function (it) { return it.node.id }), message: "These look like a " + axis + " but their centers are off by 1–6px.", fix: "align " + (axis === "row" ? "centerY" : "centerX") + " on these ids." })
        if (grp.length < 3) continue
        grp.sort(function (p, q) { return axis === "row" ? p.b.x - q.b.x : p.b.y - q.b.y })
        var gaps = []
        for (var k = 1; k < grp.length; k++) {
          gaps.push(axis === "row" ? grp[k].b.x - (grp[k - 1].b.x + grp[k - 1].b.width) : grp[k].b.y - (grp[k - 1].b.y + grp[k - 1].b.height))
        }
        var min = Math.min.apply(null, gaps)
        var max = Math.max.apply(null, gaps)
        if (max - min > 8) issues.push({ type: "uneven-gaps", ids: grp.map(function (it) { return it.node.id }), message: "Gaps in this " + axis + " range " + Math.round(min) + "–" + Math.round(max) + "px.", fix: "distribute " + (axis === "row" ? "horizontal" : "vertical") + " with a fixed gap (≥ 64px for connected flows)." })
      }
    }
    gapsCheck("row")
    gapsCheck("column")
    // Left/top edges almost equal.
    var edgeIssues = 0
    for (var e1 = 0; e1 < solids.length && edgeIssues < 10; e1++) {
      for (var e2 = e1 + 1; e2 < solids.length && edgeIssues < 10; e2++) {
        var dxl = Math.abs(solids[e1].b.x - solids[e2].b.x)
        var dyt = Math.abs(solids[e1].b.y - solids[e2].b.y)
        if ((dxl >= 1 && dxl <= 6) || (dyt >= 1 && dyt <= 6)) {
          edgeIssues++
          issues.push({ type: "near-miss-alignment", ids: [solids[e1].node.id, solids[e2].node.id], message: "Edges are " + Math.round(dxl >= 1 && dxl <= 6 ? dxl : dyt) + "px apart (" + (dxl >= 1 && dxl <= 6 ? "left" : "top") + ").", fix: "align " + (dxl >= 1 && dxl <= 6 ? "left" : "top") + " on these ids." })
        }
      }
    }

    // Color: too many unexplained hues.
    var fills = {}
    for (var f = 0; f < solids.length; f++) {
      var sn = solids[f].node
      if (sn.type !== "STICKY" && sn.type !== "SHAPE_WITH_TEXT") continue
      var col = solidColor(sn.fills)
      if (col) fills[hex(col)] = (fills[hex(col)] || []).concat([sn.id])
    }
    var hues = Object.keys(fills)
    if (hues.length > 4) {
      var legend = solids.some(function (it) { return /legend|key/i.test(it.node.name || "") || (it.node.type === "TEXT" && /legend|key|=|:/i.test(textOf(it.node) || "")) })
      if (!legend) issues.push({ type: "unexplained-colors", ids: [container.id], message: hues.length + " different fill colors (" + hues.join(", ") + ") with no legend.", fix: "Pick one meaning for color (stage/status/owner/sentiment), use ≤ 4 hues + a neutral, recolor, and add a small legend (text or labeled stickies)." })
    }

    // Section fit, padding and balance.
    if (container.type === "SECTION" && solids.length) {
      var sb = bbox(container)
      var content = unionBox(solids.map(function (it) { return it.node }))
      var pad = { top: content.y - sb.y, bottom: sb.y + sb.height - (content.y + content.height), left: content.x - sb.x, right: sb.x + sb.width - (content.x + content.width) }
      var outside = solids.filter(function (it) { return it.b.x < sb.x - 1 || it.b.y < sb.y - 1 || it.b.x + it.b.width > sb.x + sb.width + 1 || it.b.y + it.b.height > sb.y + sb.height + 1 })
      if (outside.length) issues.push({ type: "outside-section", ids: outside.map(function (it) { return it.node.id }), message: outside.length + " node(s) stick out of section \"" + container.name + "\".", fix: "fit_section " + container.id + " (or move them inside)." })
      var tight = Object.keys(pad).filter(function (k) { return pad[k] < 40 && pad[k] >= -1 })
      if (tight.length) issues.push({ type: "tight-padding", ids: [container.id], message: "Section padding is under 40px on: " + tight.join(", ") + ".", fix: "fit_section " + container.id + " (padding 48)." })
      function unbalanced(p, q) { var lo = Math.max(1, Math.min(p, q)); return Math.max(p, q) / lo > 1.5 && Math.abs(p - q) > 24 }
      var vert = unbalanced(pad.top, pad.bottom)
      var horiz = unbalanced(pad.left, pad.right)
      if (vert || horiz) issues.push({ type: "unbalanced-section", ids: [container.id], message: "Content isn't centered in \"" + container.name + "\": padding top " + Math.round(pad.top) + ", bottom " + Math.round(pad.bottom) + ", left " + Math.round(pad.left) + ", right " + Math.round(pad.right) + ".", fix: "fit_section " + container.id + " to wrap the content evenly, or move the content to the middle." })
      var fillRatio = (content.width * content.height) / Math.max(1, sb.width * sb.height)
      if (fillRatio < 0.3 && !vert && !horiz) issues.push({ type: "section-too-large", ids: [container.id], message: "Content covers only " + Math.round(fillRatio * 100) + "% of the section.", fix: "fit_section " + container.id + "." })
    }
    return items
  }

  tool("type_ramp",
    "The canvas type ramp as data: each role's family preset, installed family, style, size, line height (4px grid), letter spacing (%), case, the size it snaps to on stickies, and what it's for. Plan text with these roles and pass textStyle on create_text, create_stickies, create_shape, create_label, create_table, update_node and style_text.",
    {}, [],
    async function () {
      await fontMemory()
      return { roles: rampOut(), rules: ["One role per hierarchy level; at most 3 roles per section.", "Card titles: code-label or subhead; card descriptions: caption or body (never < 13px on large canvases).", "Canvases viewed zoomed out (big maps): step every role up one level.", "Sticky text only takes " + STICKY_TEXT_SIZES.join("/") + "px; role sizes snap to the nearest."] }
    }, { readOnly: true })

  tool("review_layout",
    "Check layout quality by geometry (no image needed) and return concrete issues with node ids and suggested fixes: off-ramp text (size/family matching no type_ramp role; low priority), overlaps, text too small / likely overflowing, low text contrast (WCAG), uneven gaps in rows/columns, near-miss alignment (1–6px), section padding < 40px or unbalanced (content not centered), sections too large or with content sticking out, connectors that are short stubs (< 40px), pass through other nodes, or cross each other, and > 4 fill colors with no legend. Run it after building anything, fix every issue, then export_png and look critically, then run it again.",
    {
      sectionId: str("Review this section (its contents and padding)."),
      ids: arr(str(), "Review these nodes (sections among them are reviewed with their contents)."),
    }, [],
    async function (input) {
      var issues = []
      var connectors = []
      var scope
      var all = []
      var containers = []
      if (input.sectionId) {
        var s = await getSection(input.sectionId)
        containers.push({ c: s, kids: s.children })
        scope = "section " + s.name
      } else if (Array.isArray(input.ids) && input.ids.length) {
        var nodes = await getNodes(input.ids, 300)
        containers.push({ c: activePage(), kids: nodes.filter(function (n) { return n.type !== "SECTION" }) })
        nodes.forEach(function (n) { if (n.type === "SECTION") containers.push({ c: n, kids: n.children }) })
        scope = nodes.length + " nodes"
      } else {
        var top = activePage().children
        containers.push({ c: activePage(), kids: top })
        top.forEach(function (n) { if (n.type === "SECTION") containers.push({ c: n, kids: n.children }) })
        scope = "page " + activePage().name
      }
      var checked = 0
      for (var i = 0; i < containers.length; i++) {
        if (containers[i].kids.length > 400) {
          issues.push({ type: "skipped", ids: [containers[i].c.id], message: "Too many children to review (" + containers[i].kids.length + ").", fix: "Review a section or a set of ids." })
          continue
        }
        var items = await reviewContainer(containers[i].c, containers[i].kids, issues, connectors)
        checked += items.length
        all = all.concat(items.filter(function (it) { return !it.marker && it.node.type !== "SECTION" }))
      }
      // Connectors: length, pass-through, crossings (approximate, end to end).
      var segs = []
      for (var k = 0; k < connectors.length && k < 200; k++) {
        var cn = connectors[k]
        var p = await endPoint(cn.connectorStart)
        var q = await endPoint(cn.connectorEnd)
        if (!p || !q) continue
        var len = cn.connectorLineType === "ELBOWED" ? Math.abs(p.x - q.x) + Math.abs(p.y - q.y) : Math.hypot(p.x - q.x, p.y - q.y)
        if (len < 40) issues.push({ type: "short-connector", ids: [cn.id], message: "Connector is ~" + Math.round(len) + "px long; it reads as a stub, not an arrow.", fix: "Spread the connected nodes apart (gap ≥ 64px)." })
        var ends = [cn.connectorStart && cn.connectorStart.endpointNodeId, cn.connectorEnd && cn.connectorEnd.endpointNodeId]
        for (var j = 0; j < all.length; j++) {
          if (ends.indexOf(all[j].node.id) >= 0) continue
          if (segHitsBox(p, q, all[j].b)) {
            issues.push({ type: "connector-through-node", ids: [cn.id, all[j].node.id], message: "Connector appears to pass through another node.", fix: "Move that node out of the path, or change magnets so the line routes around it." })
            break
          }
        }
        segs.push({ id: cn.id, p: p, q: q, ends: ends })
      }
      var crossings = 0
      for (var x1 = 0; x1 < segs.length && crossings < 10; x1++) {
        for (var x2 = x1 + 1; x2 < segs.length && crossings < 10; x2++) {
          var A = segs[x1]
          var B = segs[x2]
          if (A.ends.some(function (id) { return id && B.ends.indexOf(id) >= 0 })) continue
          if (segsCross(A.p, A.q, B.p, B.q)) {
            crossings++
            issues.push({ type: "connector-crossing", ids: [A.id, B.id], message: "These connectors likely cross.", fix: "Reorder or move nodes so edges don't cross (approximate check)." })
          }
        }
      }
      var counts = {}
      issues.forEach(function (it) { counts[it.type] = (counts[it.type] || 0) + 1 })
      return { scope: scope, checked: checked, connectors: segs.length, issueCount: issues.length, counts: counts, issues: issues.slice(0, 80), truncated: issues.length > 80 }
    }, { readOnly: true })

  tool("fit_section",
    "Resize sections to wrap their contents with even padding on every side (default 48) plus extra top room for the title, keeping the content where it is on the page. Use after review_layout flags unbalanced/tight/oversized sections.",
    { ids: arr(str(), "Section ids."), padding: num("Padding (default 48)."), headerGap: num("Extra space above the content for the section title (default 24).") }, ["ids"],
    async function (input) {
      var nodes = await getNodes(input.ids, 50)
      var out = []
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].type !== "SECTION") throw new Error("Node " + nodes[i].id + " is a " + nodes[i].type + ", not a SECTION.")
        fitSectionTight(nodes[i], clamp(input.padding, 0, 400, PAD), clamp(input.headerGap, 0, 400, 24))
        out.push(describe(nodes[i]))
      }
      return { sections: out }
    })

  return {
    solidColor: solidColor,
    luminance: luminance,
    overlapArea: overlapArea,
    segsCross: segsCross,
    fontSizeOf: fontSizeOf,
  }
})()
var solidColor = layoutReviewDomain.solidColor
var luminance = layoutReviewDomain.luminance
var overlapArea = layoutReviewDomain.overlapArea
var segsCross = layoutReviewDomain.segsCross
var fontSizeOf = layoutReviewDomain.fontSizeOf
