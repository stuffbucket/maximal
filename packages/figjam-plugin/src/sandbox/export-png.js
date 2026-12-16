;(function exportPngDomain() {
  // ------------------------------------------------------------------ tools: export

  var MAX_EXPORT_BYTES = 12 * 1024 * 1024

  async function exportOne(target, box, input, label) {
    var fmt = String(input.format || "PNG").toUpperCase()
    if (fmt === "SVG") {
      var svg = await target.exportAsync({ format: "SVG_STRING" })
      if (svg.length > MAX_EXPORT_BYTES) throw new Error("SVG of " + label + " is " + svg.length + " characters; export fewer nodes.")
      return { id: label, format: "SVG", width: Math.round(box.width), height: Math.round(box.height), bytes: svg.length, svg: svg }
    }
    if (fmt !== "PNG" && fmt !== "JPG") throw new Error("format must be PNG, JPG or SVG.")
    var maxDim = Math.min(Math.max(Number(input.maxDimension) || 2048, 16), 4096)
    var scale = Math.min(Math.max(Number(input.scale) || 1, 0.01), 4)
    var longest = Math.max(box.width, box.height, 1)
    if (longest * scale > maxDim) scale = maxDim / longest
    var bytes = await target.exportAsync({ format: fmt, constraint: { type: "SCALE", value: scale } })
    if (bytes.length > MAX_EXPORT_BYTES) throw new Error("Export of " + label + " is " + bytes.length + " bytes; lower maxDimension or scale.")
    return {
      id: label,
      format: fmt,
      width: Math.round(box.width * scale),
      height: Math.round(box.height * scale),
      scale: round(scale),
      bytes: bytes.length,
      base64: figma.base64Encode(bytes),
    }
  }

  // Export a page rectangle by dropping a temporary slice over it.
  async function exportRect(rect, input, label) {
    var slice = figma.createSlice()
    try {
      activePage().appendChild(slice)
      slice.x = rect.x
      slice.y = rect.y
      slice.resize(Math.max(1, rect.width), Math.max(1, rect.height))
      return await exportOne(slice, rect, input, label)
    } finally {
      slice.remove()
    }
  }

  tool("export_png",
    "Render nodes, a page rectangle, or the whole current page to PNG/JPG for a visual check, or to SVG markup. PNG/JPG come back as base64 (the bridge saves them under exports/ and returns the file path instead); SVG comes back as `svg` text. Bounded by maxDimension. Nothing goes to the clipboard (plugins have no clipboard access).",
    {
      ids: arr(str(), "Export each node separately (max 10)."),
      combine: bool("With ids: one image of the area covering all of them."),
      rect: obj({ x: num(), y: num(), width: num(), height: num() }, "Page rectangle to render."),
      padding: num("Extra margin around combined/rect exports (default 0)."),
      scale: num("Default 1 (max 4)."),
      maxDimension: num("Longest side in pixels (default 2048, max 4096)."),
      format: str("PNG (default), JPG, or SVG (returned inline as `svg` text; not written to exports/)."),
    }, [],
    async function (input) {
      var images = []
      var pad = Number(input.padding) || 0
      if (Array.isArray(input.ids) && input.ids.length) {
        var nodes = await getNodes(input.ids, 10)
        if (input.combine) {
          var u = unionBox(nodes)
          images.push(await exportRect({ x: u.x - pad, y: u.y - pad, width: u.width + 2 * pad, height: u.height + 2 * pad }, input, "combined"))
        } else {
          for (var i = 0; i < nodes.length; i++) images.push(await exportOne(nodes[i], bbox(nodes[i]), input, nodes[i].id))
        }
      } else if (input.rect) {
        var r = input.rect
        images.push(await exportRect({ x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad }, input, "rect"))
      } else {
        var kids = activePage().children
        if (kids.length === 0) throw new Error("The page is empty.")
        var box = unionBox(kids)
        try {
          images.push(await exportOne(activePage(), box, input, "page"))
        } catch (error) {
          images.push(await exportRect(box, input, "page"))
        }
      }
      return { images: images }
    }, { readOnly: true })
})()
