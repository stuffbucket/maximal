;(function copyStyleDomain() {
  var STYLE_PROPS = ["fill", "stroke", "strokeWeight", "dashPattern", "opacity", "cornerRadius", "shape", "wide", "font", "fontSize", "textColor", "textAlign", "connector"]

  function usable(v) {
    return v !== undefined && v !== figma.mixed
  }

  // Apply one style property from src to dst; returns null or a skip reason.
  async function copyStyleProp(src, dst, prop) {
    var sT = textTarget(src)
    var dT = textTarget(dst)
    var conn = src.type === "CONNECTOR" || dst.type === "CONNECTOR"
    switch (prop) {
      case "fill":
        if (conn) return "connectors have no fill"
        if (!("fills" in src) || !("fills" in dst) || !usable(src.fills)) return "no fill on one side"
        var dPal = dst.type === "STICKY" ? STICKY : dst.type === "SECTION" ? SECTION : null
        if (dPal && src.type !== dst.type) {
          var name = mapColorName(paletteFor(src), dPal, src.fills)
          if (!name) return "source has no solid fill"
          dst.fills = [solid(name, dPal)]
        } else dst.fills = JSON.parse(JSON.stringify(src.fills))
        return null
      case "stroke":
        if (conn && src.type !== dst.type) return "connector stroke only copies to connectors"
        if (!("strokes" in src) || !("strokes" in dst) || !usable(src.strokes)) return "no stroke on one side"
        dst.strokes = JSON.parse(JSON.stringify(src.strokes))
        return null
      case "strokeWeight": case "dashPattern": case "opacity": case "cornerRadius":
        if (!(prop in src) || !(prop in dst) || !usable(src[prop])) return "not supported by " + (prop in src ? dst.type : src.type)
        dst[prop] = Array.isArray(src[prop]) ? src[prop].slice() : src[prop]
        return null
      case "shape":
        if (src.type !== "SHAPE_WITH_TEXT" || dst.type !== "SHAPE_WITH_TEXT") return "only between shapes"
        dst.shapeType = src.shapeType
        return null
      case "wide":
        if (src.type !== "STICKY" || dst.type !== "STICKY") return "only between stickies"
        dst.isWideWidth = src.isWideWidth
        return null
      case "font": case "fontSize": case "textColor": case "textAlign":
        if (!sT || !dT) return "no text on one side"
        var key = { font: "fontName", fontSize: "fontSize", textColor: "fills", textAlign: "textAlignHorizontal" }[prop]
        if (!usable(sT[key])) return "source has mixed " + prop
        if (!(key in dT)) return "not supported by " + dst.type
        await loadTextFont(dT)
        if (prop === "font") await figma.loadFontAsync(sT.fontName)
        dT[key] = typeof sT[key] === "object" ? JSON.parse(JSON.stringify(sT[key])) : sT[key]
        return null
      case "connector":
        if (src.type !== "CONNECTOR" || dst.type !== "CONNECTOR") return "only between connectors"
        dst.connectorLineType = src.connectorLineType
        dst.strokes = JSON.parse(JSON.stringify(src.strokes))
        dst.strokeWeight = src.strokeWeight
        if (Array.isArray(src.dashPattern)) dst.dashPattern = src.dashPattern.slice()
        dst.connectorStartStrokeCap = src.connectorStartStrokeCap
        dst.connectorEndStrokeCap = src.connectorEndStrokeCap
        return null
    }
    return "unknown property"
  }

  tool("copy_style",
    "Copy properties from one node to others (FigJam's copy/paste properties, node to node; plugins have no clipboard). props (default all): fill (sticky/section targets get the nearest palette color), stroke, strokeWeight, dashPattern, opacity, cornerRadius, shape (shape type), wide (sticky), font, fontSize, textColor, textAlign, connector (line type, color, weight, dashes, caps). Only properties both nodes support are copied; each target reports applied and skipped [{prop, reason}].",
    {
      fromId: str("Source node."),
      toIds: arr(str(), "Target node ids."),
      props: arr(str(), "Subset of: " + STYLE_PROPS.join(", ") + "."),
    }, ["fromId", "toIds"],
    async function (input) {
      var src = await getNode(input.fromId)
      var targets = await getNodes(input.toIds, 200)
      var props = Array.isArray(input.props) && input.props.length ? input.props.map(function (p) {
        var k = STYLE_PROPS.filter(function (s) { return s.toLowerCase() === String(p).toLowerCase() })[0]
        if (!k) throw new Error("Unknown prop \"" + p + "\". Use: " + STYLE_PROPS.join(", "))
        return k
      }) : STYLE_PROPS
      var results = []
      for (var i = 0; i < targets.length; i++) {
        var dst = targets[i]
        var applied = []
        var skipped = []
        for (var j = 0; j < props.length; j++) {
          var reason
          try {
            reason = await copyStyleProp(src, dst, props[j])
          } catch (error) {
            reason = errorText(error)
          }
          if (reason) skipped.push({ prop: props[j], reason: reason })
          else applied.push(props[j])
        }
        if (dst.parent && dst.parent.type === "SECTION") fitSection(dst.parent)
        results.push({ id: dst.id, applied: applied, skipped: skipped })
      }
      return { results: results }
    })
})()
