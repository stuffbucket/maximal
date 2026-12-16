var markupDomain = (function () {
  // ------------------------------------------------------------------ markup (pen, highlighter, stamps, tape)

  var MARKUP_TYPES = { HIGHLIGHT: true, VECTOR: true, STAMP: true, WASHI_TAPE: true }
  var TEXT_TYPES = { TEXT: true, STICKY: true, SHAPE_WITH_TEXT: true, CODE_BLOCK: true }
  var CONTAINER_TYPES = { SECTION: true, TABLE: true }

  function box(b) {
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }
  }

  function dist(a, b) {
    return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y))
  }

  // Absolute points of a vector-like node, in drawing order.
  function strokePoints(node) {
    var pts = []
    try {
      var t = node.absoluteTransform
      var verts = node.vectorNetwork.vertices
      for (var i = 0; i < verts.length; i++) {
        var v = verts[i]
        pts.push({ x: t[0][0] * v.x + t[0][1] * v.y + t[0][2], y: t[1][0] * v.x + t[1][1] * v.y + t[1][2] })
      }
    } catch (error) {
      // No vector network (stamp, tape): fall back to the box diagonal.
    }
    return pts
  }

  function subpathCount(node) {
    try {
      var n = 0
      node.vectorPaths.forEach(function (p) { n += (String(p.data).match(/M/g) || []).length })
      return n
    } catch (error) {
      return 1
    }
  }

  function turnAngle(a, b, c) {
    var v1x = b.x - a.x
    var v1y = b.y - a.y
    var v2x = c.x - b.x
    var v2y = c.y - b.y
    var l1 = Math.sqrt(v1x * v1x + v1y * v1y)
    var l2 = Math.sqrt(v2x * v2x + v2y * v2y)
    if (!l1 || !l2) return 0
    var cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))
    return Math.acos(cos) * 180 / Math.PI
  }

  // Shape features of one stroke. pts: absolute points; b: {x, y, width, height}.
  function strokeFeatures(pts, b) {
    var len = 0
    for (var i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i])
    var diag = Math.sqrt(b.width * b.width + b.height * b.height) || 1
    var first = pts[0] || { x: b.x, y: b.y }
    var last = pts[pts.length - 1] || { x: b.x + b.width, y: b.y + b.height }
    var chord = dist(first, last)
    // Sharp turns on a resampled path (ignores jitter between close points).
    var sample = [first]
    var step = Math.max(len / 24, 1)
    var acc = 0
    for (var k = 1; k < pts.length; k++) {
      acc += dist(pts[k - 1], pts[k])
      if (acc >= step) {
        sample.push(pts[k])
        acc = 0
      }
    }
    if (sample[sample.length - 1] !== last) sample.push(last)
    var turns = []
    var walked = 0
    for (var s = 1; s < sample.length - 1; s++) {
      walked += dist(sample[s - 1], sample[s])
      var angle = turnAngle(sample[s - 1], sample[s], sample[s + 1])
      if (angle > 60) turns.push({ at: len ? walked / len : 0, angle: angle, index: s, point: sample[s] })
    }
    return { len: len, diag: diag, chord: chord, straight: len ? chord / len : 1, first: first, last: last, turns: turns, width: b.width, height: b.height }
  }

  // Gesture of a single stroke from its geometry (two-stroke crosses are paired separately).
  function classifyStroke(pts, b, subpaths) {
    if (pts.length < 2) return "mark"
    var f = strokeFeatures(pts, b)
    if (f.chord <= 0.3 * f.diag && f.len >= 1.8 * f.diag) return "circle"
    var sharp = f.turns.filter(function (t) { return t.angle > 110 })
    if ((subpaths >= 2 || sharp.length >= 1) && sharp.length <= 2) {
      var head = sharp.length ? sharp[0].at : 1
      if (subpaths >= 2 || head >= 0.6) {
        var shaftEnd = sharp.length ? sharp[0].point : f.last
        if (dist(f.first, shaftEnd) >= 0.6 * f.diag) return "arrow"
      }
    }
    if (f.turns.length >= 4 || (f.len > 4 * f.diag && f.straight < 0.3)) return "scribble"
    if (f.turns.length >= 1 && f.turns.length <= 2 && f.straight > 0.5) {
      var corner = f.turns[0].point
      var down = dist(f.first, corner)
      var up = dist(corner, f.last)
      if (corner.y > f.first.y && corner.y > f.last.y && f.last.y < f.first.y && up > 1.3 * down) return "check"
    }
    if (f.straight > 0.85) {
      if (f.height <= Math.max(0.3 * f.width, 24)) return "line"
      return "strike"
    }
    return "mark"
  }

  // Two long, straight-ish strokes whose chords cross at an angle, with overlapping boxes → an X.
  function isCrossPair(a, b) {
    var fa = strokeFeatures(a.pts, a.bounds)
    var fb = strokeFeatures(b.pts, b.bounds)
    if (fa.straight < 0.75 || fb.straight < 0.75) return false
    if (!segsCross(fa.first, fa.last, fb.first, fb.last)) return false
    var angle = turnAngle({ x: 0, y: 0 }, { x: fa.last.x - fa.first.x, y: fa.last.y - fa.first.y }, { x: fa.last.x - fa.first.x + fb.last.x - fb.first.x, y: fa.last.y - fa.first.y + fb.last.y - fb.first.y })
    if (angle < 30 || angle > 150) return false
    var inter = overlapArea(a.bounds, b.bounds)
    var smaller = Math.min(a.bounds.width * a.bounds.height, b.bounds.width * b.bounds.height) || 1
    var lenRatio = Math.min(fa.len, fb.len) / Math.max(fa.len, fb.len)
    return inter / smaller >= 0.4 && lenRatio >= 0.4
  }

  // Approximate substring of `text` under markup box m, for a node box n (by line, then by width).
  function coveredText(text, n, m) {
    if (typeof text !== "string" || !text) return undefined
    var lines = text.split("\n")
    var count = lines.length
    var top = Math.max(0, (Math.max(m.y, n.y) - n.y) / n.height)
    var bottom = Math.min(1, (Math.min(m.y + m.height, n.y + n.height) - n.y) / n.height)
    var left = Math.max(0, (Math.max(m.x, n.x) - n.x) / n.width)
    var right = Math.min(1, (Math.min(m.x + m.width, n.x + n.width) - n.x) / n.width)
    if (bottom <= top || right <= left) return undefined
    var i0 = Math.min(count - 1, Math.floor(top * count))
    var i1 = Math.max(i0, Math.min(count - 1, Math.ceil(bottom * count) - 1))
    var out = []
    for (var i = i0; i <= i1; i++) {
      var line = lines[i]
      var s = left > 0.05 ? Math.floor(left * line.length) : 0
      var e = right < 0.95 ? Math.ceil(right * line.length) : line.length
      out.push(line.slice(s, e))
    }
    return out.join("\n").trim() || undefined
  }

  // Things markup can cover: text-bearing nodes, table cells, sections and tables.
  function coverTargets(page) {
    var out = []
    var nodes = page.findAll(function (n) { return TEXT_TYPES[n.type] || CONTAINER_TYPES[n.type] })
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i]
      var b = n.absoluteBoundingBox
      if (!b) continue
      out.push({ id: n.id, type: n.type, name: n.name, bounds: b, text: textOf(n), container: Boolean(CONTAINER_TYPES[n.type]) })
      if (n.type === "TABLE") out = out.concat(tableCellTargets(n, b))
    }
    return out
  }

  function tableCellTargets(table, b) {
    var out = []
    try {
      var widths = []
      var heights = []
      for (var c = 0; c < table.numColumns; c++) widths.push(table.cellAt(0, c).width)
      for (var r = 0; r < table.numRows; r++) heights.push(table.cellAt(r, 0).height)
      var y = b.y
      for (var row = 0; row < table.numRows; row++) {
        var x = b.x
        for (var col = 0; col < table.numColumns; col++) {
          var cell = table.cellAt(row, col)
          var o = { id: table.id, type: "TABLE_CELL", bounds: { x: x, y: y, width: widths[col], height: heights[row] }, text: cell.text.characters, cell: { row: row, col: col } }
          if (row > 0) o.cell.colHeader = clipText(table.cellAt(0, col).text.characters)
          if (col > 0) o.cell.rowHeader = clipText(table.cellAt(row, 0).text.characters)
          out.push(o)
          x += widths[col]
        }
        y += heights[row]
      }
    } catch (error) {
      // Table geometry unavailable; the table itself still counts.
    }
    return out
  }

  // What a markup box covers, best first.
  function coversFor(m, targets, inflate) {
    var probe = { x: m.x - inflate, y: m.y - inflate, width: m.width + 2 * inflate, height: m.height + 2 * inflate }
    var probeArea = probe.width * probe.height || 1
    var out = []
    for (var i = 0; i < targets.length; i++) {
      var t = targets[i]
      var area = t.bounds.width * t.bounds.height || 1
      var inter = overlapArea(probe, t.bounds)
      if (!inter) continue
      var coverage = inter / area
      var keep = t.container ? coverage >= 0.3 : coverage >= 0.15 || inter / probeArea >= 0.3
      if (!keep) continue
      var o = { id: t.id, type: t.type, coverage: Math.round(Math.min(1, coverage) * 100) / 100 }
      if (t.name && t.container) o.name = t.name
      if (t.cell) {
        o.cell = t.cell
        if (t.text) o.text = clipText(t.text)
      } else if (!t.container && t.text) o.text = clipText(coveredText(t.text, t.bounds, probe) || "")
      out.push(o)
    }
    out.sort(function (a, b) { return b.coverage - a.coverage })
    return out.slice(0, 20)
  }

  function markupColor(node) {
    var c = solidColor(node.strokes) || solidColor(node.fills)
    return c ? hex(c) : undefined
  }

  function markupKind(node) {
    if (node.type === "HIGHLIGHT") return "highlight"
    if (node.type === "STAMP") return "stamp"
    if (node.type === "WASHI_TAPE") return "tape"
    var weight = typeof node.strokeWeight === "number" ? node.strokeWeight : 0
    if (node.name === "Highlighter" || (weight >= 12 && node.opacity < 0.7)) return "highlight"
    return "pen"
  }

  // Build markup items from raw strokes [{id, kind, color, rev, bounds, pts, subpaths}] and cover targets.
  function markupItems(raw, targets) {
    var used = {}
    var items = []
    for (var i = 0; i < raw.length; i++) {
      if (used[raw[i].id]) continue
      var a = raw[i]
      if (a.kind === "pen") {
        for (var j = i + 1; j < raw.length; j++) {
          var b = raw[j]
          if (used[b.id] || b.kind !== "pen" || !isCrossPair(a, b)) continue
          used[a.id] = used[b.id] = true
          var u = { x: Math.min(a.bounds.x, b.bounds.x), y: Math.min(a.bounds.y, b.bounds.y) }
          u.width = Math.max(a.bounds.x + a.bounds.width, b.bounds.x + b.bounds.width) - u.x
          u.height = Math.max(a.bounds.y + a.bounds.height, b.bounds.y + b.bounds.height) - u.y
          items.push({ id: a.id, ids: [a.id, b.id], kind: "pen", gesture: "cross", color: a.color, rev: fnv1a(a.rev + b.rev), revs: pairRevs(a, b), box: u })
          break
        }
        if (used[a.id]) continue
      }
      var gesture = a.kind === "stamp" || a.kind === "tape" ? "mark" : classifyStroke(a.pts, a.bounds, a.subpaths)
      items.push({ id: a.id, kind: a.kind, gesture: gesture, color: a.color, rev: a.rev, box: a.bounds, stamp: a.stamp })
    }
    return items.map(function (it) {
      var thin = it.gesture === "line" || it.gesture === "mark"
      var covers = coversFor(it.box, targets, thin && it.kind === "pen" ? 12 : 0)
      if (it.gesture === "line" || (it.kind === "highlight" && it.gesture !== "circle" && it.gesture !== "cross")) {
        it.gesture = it.kind === "highlight" ? "mark" : underlineOrStrike(it.box, covers, targets)
      }
      var o = { id: it.id, kind: it.kind, gesture: it.gesture, color: it.color, rev: it.rev, bounds: box(it.box), covers: covers }
      if (it.ids) {
        o.ids = it.ids
        o.revs = it.revs
      }
      if (it.stamp) o.stamp = it.stamp
      var texts = covers.filter(function (c) { return c.text }).map(function (c) { return c.text })
      if (texts.length) o.textCovered = texts.join(" | ")
      return o
    })
  }

  function pairRevs(a, b) {
    var o = {}
    o[a.id] = a.rev
    o[b.id] = b.rev
    return o
  }

  // A flat line under text is an underline; through its middle, a strike.
  function underlineOrStrike(m, covers, targets) {
    var cy = m.y + m.height / 2
    for (var i = 0; i < covers.length; i++) {
      if (covers[i].type === "SECTION" || covers[i].type === "TABLE") continue
      for (var k = 0; k < targets.length; k++) {
        var t = targets[k]
        if (t.id !== covers[i].id || (covers[i].cell && (!t.cell || t.cell.row !== covers[i].cell.row || t.cell.col !== covers[i].cell.col))) continue
        var rel = (cy - t.bounds.y) / (t.bounds.height || 1)
        return rel >= 0.7 ? "underline" : "strike"
      }
    }
    return "underline"
  }

  function rawMarkup(node) {
    var b = node.absoluteBoundingBox || bbox(node)
    var o = { id: node.id, kind: markupKind(node), color: markupColor(node), rev: rev(node), bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, pts: strokePoints(node), subpaths: subpathCount(node) }
    if (node.type === "STAMP") o.stamp = node.name
    return o
  }

  async function markupScope(input) {
    var page = activePage()
    if (input.pageId) {
      page = await getPage({ id: input.pageId })
      await page.loadAsync()
    }
    return page
  }

  async function collectMarkup(page, input) {
    var nodes
    if (Array.isArray(input.ids) && input.ids.length) {
      nodes = (await getNodes(input.ids, 200)).filter(function (n) { return MARKUP_TYPES[n.type] })
    } else {
      nodes = page.findAll(function (n) { return MARKUP_TYPES[n.type] })
    }
    if (input.sectionId) {
      var section = await getSection(input.sectionId)
      var sb = section.absoluteBoundingBox
      nodes = nodes.filter(function (n) {
        var b = n.absoluteBoundingBox
        return b && overlapArea(sb, b) > 0
      })
    }
    return markupItems(nodes.slice(0, 300).map(rawMarkup), coverTargets(page))
  }

  tool("read_markup",
    "What people drew on the board: pen strokes, highlighter, stamps and washi tape, interpreted. Each item: kind (highlight|pen|stamp|tape), gesture (underline|strike|circle|cross|arrow|check|scribble|mark — two pen strokes forming an X come back as ONE cross item with both ids), color, rev, bounds, and covers: the text nodes, table cells (row/col + row/column header text), stickies, shapes and sections it lies over, with coverage 0–1 (share of that target covered) and textCovered (approximate: estimated by line and width from bounding boxes). Use this to understand user annotations (\"the highlighted cells\", \"the crossed-out section\") before acting on them.",
    {
      pageId: str("Page to read (default current)."),
      sectionId: str("Only markup over this section."),
      ids: arr(str(), "Only these markup nodes."),
    }, [],
    async function (input) {
      var page = await markupScope(input)
      var items = await collectMarkup(page, input)
      return { pageId: page.id, items: items, count: items.length }
    }, { readOnly: true })

  return {
    MARKUP_TYPES: MARKUP_TYPES,
    box: box,
    markupScope: markupScope,
    collectMarkup: collectMarkup,
    classifyStroke: classifyStroke,
    underlineOrStrike: underlineOrStrike,
  }
})()
var MARKUP_TYPES = markupDomain.MARKUP_TYPES
var box = markupDomain.box
var markupScope = markupDomain.markupScope
var collectMarkup = markupDomain.collectMarkup
var classifyStroke = markupDomain.classifyStroke
var underlineOrStrike = markupDomain.underlineOrStrike
