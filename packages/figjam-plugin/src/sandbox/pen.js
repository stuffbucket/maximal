;(function penDomain() {
  // ------------------------------------------------------------------ tools: pen, stamps, links

  // Catmull-Rom through the points → cubic Bézier path data (Figma vector
  // path syntax: M/L/C/Z with space-separated numbers). Points are [x, y].
  function strokePath(points, smooth, closed) {
    function f(v) { return String(Math.round(v * 100) / 100) }
    var n = points.length
    if (n === 0) return ""
    var d = ["M", f(points[0][0]), f(points[0][1])]
    if (n === 1) {
      d.push("L", f(points[0][0] + 0.01), f(points[0][1]))
      return d.join(" ")
    }
    if (!smooth || n === 2) {
      for (var i = 1; i < n; i++) d.push("L", f(points[i][0]), f(points[i][1]))
      if (closed) d.push("Z")
      return d.join(" ")
    }
    function at(k) {
      if (closed) return points[(k + n) % n]
      return points[Math.max(0, Math.min(n - 1, k))]
    }
    var segments = closed ? n : n - 1
    for (var s = 0; s < segments; s++) {
      var p0 = at(s - 1)
      var p1 = at(s)
      var p2 = at(s + 1)
      var p3 = at(s + 2)
      d.push("C",
        f(p1[0] + (p2[0] - p0[0]) / 6), f(p1[1] + (p2[1] - p0[1]) / 6),
        f(p2[0] - (p3[0] - p1[0]) / 6), f(p2[1] - (p3[1] - p1[1]) / 6),
        f(p2[0]), f(p2[1]))
    }
    if (closed) d.push("Z")
    return d.join(" ")
  }

  var STROKE_ITEM = {
    points: arr(arr(num()), "[[x, y], ...] in page coordinates (section-relative with sectionId). 2+ points."),
    smooth: bool("Smooth curve through the points (default true); false = straight segments."),
    color: str("Connector palette name (black, gray, green, teal, blue, violet, pink, red, orange, yellow) or hex."),
    width: num("Stroke width (default 4 pen, 20 highlighter)."),
    opacity: num("0–1 (default 1 pen, 0.4 highlighter)."),
    closed: bool("Close the path (e.g. a circle around something)."),
  }

  tool("draw",
    "Draw freehand marker strokes (pen) or highlighter strokes, as vectors with round caps/joins. Use to annotate: circle a cluster (closed loop of ~8–12 points around its bounding box), underline a heading, draw an arrow-ish squiggle, or highlight across text. style \"highlighter\" = wide, translucent, yellow by default. Points are smoothed with Catmull-Rom curves. Returns the new vector ids. (These are vector nodes, not FigJam's native pen strokes.)",
    {
      strokes: arr(obj(STROKE_ITEM), "Strokes to draw."),
      style: str("pen (default) or highlighter."),
      color: str("Default color for strokes without one (pen: black, highlighter: yellow)."),
      sectionId: str("Put the strokes in this section (points then section-relative)."),
      name: str("Layer name (default Pen / Highlighter)."),
    }, ["strokes"],
    async function (input) {
      var strokes = input.strokes
      if (!Array.isArray(strokes) || strokes.length === 0) throw new Error("strokes must be a non-empty list.")
      if (strokes.length > 50) throw new Error("At most 50 strokes per call.")
      var highlighter = String(input.style || "pen").toLowerCase() === "highlighter"
      var section = input.sectionId ? await getSection(input.sectionId) : undefined
      var made = []
      for (var i = 0; i < strokes.length; i++) {
        var st = strokes[i] || {}
        var pts = (st.points || []).filter(function (p) { return Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" })
        if (pts.length < 2) throw new Error("Stroke " + i + " needs at least 2 [x, y] points.")
        var minX = Infinity
        var minY = Infinity
        for (var k = 0; k < pts.length; k++) {
          minX = Math.min(minX, pts[k][0])
          minY = Math.min(minY, pts[k][1])
        }
        var local = pts.map(function (p) { return [p[0] - minX, p[1] - minY] })
        var vector = figma.createVector()
        if (section) section.appendChild(vector)
        else if (vector.parent !== activePage()) activePage().appendChild(vector)
        vector.vectorPaths = [{ windingRule: "NONE", data: strokePath(local, st.smooth !== false, !!st.closed) }]
        vector.fills = []
        vector.strokes = [solid(st.color || input.color || (highlighter ? "yellow" : "black"), CONNECTOR)]
        vector.strokeWeight = clamp(st.width, 0.5, 200, highlighter ? 20 : 4)
        if (highlighter && vector.strokeWeight < 16) vector.strokeWeight = 16
        vector.strokeCap = "ROUND"
        vector.strokeJoin = "ROUND"
        vector.opacity = clamp(st.opacity, 0.05, 1, highlighter ? 0.4 : 1)
        if (highlighter) vector.opacity = Math.max(0.35, Math.min(0.5, vector.opacity))
        vector.name = input.name || (highlighter ? "Highlighter" : "Pen")
        vector.x = minX
        vector.y = minY
        made.push(vector)
      }
      if (section) fitSection(section)
      return { ids: made.map(function (n) { return n.id }), created: made.map(describe) }
    })
})()
