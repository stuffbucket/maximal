var flipTransform = (function updateDomain() {
  // ------------------------------------------------------------------ tools: editing

  var UPDATE_PROPS = {
    id: str(),
    text: str("Replace the text (stickies, shapes, text, connector labels, code blocks)."),
    color: str("Palette color for the node type (sticky, section tint, shape preset, connector) or hex."),
    name: str(),
    sectionId: str("Move the node into this section (then x/y are section-relative)."),
    x: num(),
    y: num(),
    width: num(),
    height: num(),
    fill: str("Custom fill, hex or palette name."),
    stroke: str("Custom stroke, hex or palette name."),
    textColor: str("Text color, hex or palette name."),
    strokeWeight: num(),
    dashPattern: arr(num(), "e.g. [10, 6]; [] for solid."),
    fillMode: str("Toolbar fill mode: fill, transparent (translucent tint) or none."),
    strokeMode: str("Toolbar stroke mode: solid, dashed or none."),
    fontSize: FONT_SIZE,
    fontFamily: FONT_FAMILY,
    textStyle: TEXT_STYLE,
    opacity: num("0–1."),
    rotation: num("Degrees, about the node's center."),
    locked: bool(),
    visible: bool(),
    shape: str("New shape type for a shape-with-text."),
    wide: bool("Sticky: wide shape."),
    authorVisible: bool("Sticky: show the author."),
    contentsHidden: bool("Section: hide its contents."),
    fitToContents: bool("Section: shrink/grow to its contents plus padding (keeps content in place)."),
    padding: num("Padding for fitToContents (default 48)."),
    code: str("Code block content."),
    language: str("Code block language."),
    fromId: str(),
    toId: str(),
    startMagnet: str(MAGNET_DESC),
    endMagnet: str(MAGNET_DESC),
    fromPoint: obj(POINT),
    toPoint: obj(POINT),
    lineType: str("Connector: ELBOWED, STRAIGHT or CURVED."),
    label: str("Connector label."),
    autoRoute: bool("Connector: re-pick facing sides and line type from the end nodes' current positions (use after moving nodes)."),
    arrow: bool(),
    startCap: str("Connector start cap: " + CAP_DESC),
    endCap: str("Connector end cap: " + CAP_DESC),
    flipH: bool("Mirror left-right about the node's center (position kept). Some node types (stickies, sections, tables) may refuse a mirrored transform; the error is returned."),
    flipV: bool("Mirror top-bottom about the node's center (position kept)."),
    lockMode: str("Section: \"all\" (section and every child locked), \"background\" (section locked, children unlocked; FigJam may still treat children of a locked section as locked) or \"none\" (unlock section and children)."),
    reverse: bool("Connector: swap direction (ends incl. magnets/points, and start/end caps)."),
  }

  // Mirror a 2x3 transform in the node's own space about its center: the
  // bounding box and center stay put, only the content is reflected.
  function flipTransform(t, w, hh, horiz, vert) {
    var a = t[0][0], c = t[0][1], tx = t[0][2]
    var b = t[1][0], d = t[1][1], ty = t[1][2]
    if (horiz) { tx += a * w; ty += b * w; a = -a; b = -b }
    if (vert) { tx += c * hh; ty += d * hh; c = -c; d = -d }
    return [[a, c, tx], [b, d, ty]]
  }

  function copyEndpoint(ep) {
    if (!ep) return ep
    if (isFloating(ep)) return { position: { x: ep.position.x, y: ep.position.y } }
    var out = { endpointNodeId: ep.endpointNodeId, magnet: ep.magnet || "AUTO" }
    if (ep.position) out.position = { x: ep.position.x, y: ep.position.y }
    return out
  }

  function reverseConnector(node) {
    var s = copyEndpoint(node.connectorStart)
    var e = copyEndpoint(node.connectorEnd)
    var sc = node.connectorStartStrokeCap
    var ec = node.connectorEndStrokeCap
    node.connectorStart = e
    node.connectorEnd = s
    if (sc !== undefined && ec !== undefined) {
      node.connectorStartStrokeCap = ec
      node.connectorEndStrokeCap = sc
    }
  }

  tool("update_node",
    "Change an existing node: text, color (palette, toolbar swatch like \"light blue\", or hex), fill/stroke/text color, fillMode (fill | transparent | none), strokeMode (solid | dashed | none), stroke weight, dashes, font size (px or small…huge), fontFamily (simple | bookish | technical | scribbled or a family), name, position, size, rotation, flipH/flipV (mirror about center), opacity, lock, visibility, move into a section; sticky wide/author; shape type; section contentsHidden/fitToContents/lockMode (all | background | none); code/language. For connectors: fromId/toId, startMagnet/endMagnet, fromPoint/toPoint, lineType, label, arrow, startCap/endCap, reverse (swap direction); autoRoute (or re-pointing an end without magnets) re-picks facing sides like connect does.",
    UPDATE_PROPS, ["id"],
    async function (input) {
      var node = await getNode(input.id)
      input = await resolveTextOptions(input, node.type)
      if (input.reverse) {
        if (node.type !== "CONNECTOR") throw new Error("Only connectors can be reversed.")
        reverseConnector(node)
      }
      if (node.type === "CONNECTOR") {
        // Auto-route: re-pick facing sides (and STRAIGHT vs ELBOWED) from geometry.
        var reEnd = (input.fromId || input.toId) && !input.startMagnet && !input.endMagnet && !input.fromPoint && !input.toPoint
        if (input.autoRoute || reEnd) {
          var aId = input.fromId || (!isFloating(node.connectorStart) && node.connectorStart.endpointNodeId)
          var bId = input.toId || (!isFloating(node.connectorEnd) && node.connectorEnd.endpointNodeId)
          if (aId && bId) {
            var copy = {}
            for (var ck in input) copy[ck] = input[ck]
            var routed = await routeConnection({ fromId: aId, toId: bId, lineType: input.lineType })
            copy.fromId = aId
            copy.toId = bId
            copy.startMagnet = routed.start.magnet
            copy.endMagnet = routed.end.magnet
            copy.lineType = routed.lineType
            input = copy
          }
        }
        var lineType = input.lineType ? oneOf(LINE_TYPES, input.lineType, "lineType") : node.connectorLineType
        var straight = lineType === "STRAIGHT"
        // Leaving STRAIGHT: switch first so side magnets are accepted.
        if (input.lineType && !straight) node.connectorLineType = lineType
        if (input.fromId || input.fromPoint || input.startMagnet) {
          var s = await changeEnd(node.connectorStart, input.fromId, input.fromPoint, input.startMagnet)
          node.connectorStart = straight ? forStraight(s) : s
        }
        if (input.toId || input.toPoint || input.endMagnet) {
          var e = await changeEnd(node.connectorEnd, input.toId, input.toPoint, input.endMagnet)
          node.connectorEnd = straight ? forStraight(e) : e
        }
        // Entering STRAIGHT: move both ends to CENTER first, then switch.
        if (input.lineType && straight) {
          node.connectorStart = forStraight(node.connectorStart)
          node.connectorEnd = forStraight(node.connectorEnd)
          node.connectorLineType = "STRAIGHT"
        }
        var style = {}
        for (var k in input) if (k !== "lineType") style[k] = input[k]
        applyConnectorStyle(node, style)
        if (typeof input.label === "string") {
          await loadTextFont(node.text)
          node.text.characters = input.label
        }
      }
      if (typeof input.text === "string") {
        if (node.type === "CODE_BLOCK") await setCode(node, input.text)
        else {
          var t = textTarget(node)
          if (!t) throw new Error(node.type + " has no text.")
          await loadTextFont(t)
          t.characters = input.text
        }
      }
      if (node.type === "CODE_BLOCK" && (typeof input.code === "string" || input.language)) await setCode(node, input.code, input.language)
      if (input.shape) {
        if (node.type !== "SHAPE_WITH_TEXT") throw new Error("Only shapes-with-text have a shape type.")
        node.shapeType = oneOf(SHAPES, input.shape, "shape")
      }
      if (input.color && node.type !== "CONNECTOR") {
        if (node.type === "STICKY") node.fills = [solid(input.color, STICKY)]
        else if (node.type === "SECTION") node.fills = [solid(input.color, SECTION)]
        else if (node.type === "SHAPE_WITH_TEXT") {
          await loadFontFor(node)
          applyShapeColors(node, { color: input.color })
        }
        else if (node.type === "TABLE") node.fills = [solid(input.color, TABLE, "fill")]
        else if (node.type === "TEXT") node.fills = [solid(input.color)]
        else if ("fills" in node) node.fills = [solid(input.color)]
        else throw new Error("Can't color a " + node.type + ".")
      }
      if (input.fill && node.type !== "CONNECTOR") {
        if (!("fills" in node)) throw new Error(node.type + " has no fill.")
        var fillPalette = node.type === "STICKY" ? STICKY : node.type === "SECTION" ? SECTION : node.type === "TABLE" ? TABLE : SHAPE
        node.fills = [solid(input.fill, fillPalette, "fill")]
      }
      if (input.stroke && node.type !== "CONNECTOR") {
        if (!("strokes" in node)) throw new Error(node.type + " has no stroke.")
        node.strokes = [solid(input.stroke, SHAPE, "stroke")]
      }
      if (node.type !== "CONNECTOR") {
        if (typeof input.strokeWeight === "number") node.strokeWeight = input.strokeWeight
        if (Array.isArray(input.dashPattern)) node.dashPattern = input.dashPattern
        applyPaintModes(node, input)
      }
      if (input.fontFamily) {
        var ft = textTarget(node)
        if (!ft) throw new Error(node.type + " has no text.")
        await styleWhole(ft, { fontFamily: input.fontFamily, fontStyle: input.fontStyle })
      }
      if (input.textColor || typeof input.fontSize === "number") {
        var tt = textTarget(node)
        if (!tt) throw new Error(node.type + " has no text.")
        await loadTextFont(tt)
        if (input.textColor) tt.fills = [solid(input.textColor, SHAPE, "text")]
        if (typeof input.fontSize === "number") tt.fontSize = input.fontSize
      }
      if (input.__ramp) {
        var rt = textTarget(node)
        if (!rt) throw new Error(node.type + " has no text.")
        await styleWhole(rt, rampOpts(input))
      }
      if (node.type === "STICKY") {
        if (typeof input.wide === "boolean") node.isWideWidth = input.wide
        if (typeof input.authorVisible === "boolean") node.authorVisible = input.authorVisible
      }
      if (node.type === "SECTION" && typeof input.contentsHidden === "boolean") node.sectionContentsHidden = input.contentsHidden
      if (typeof input.name === "string") node.name = input.name
      if (input.sectionId) {
        var section = await getSection(input.sectionId)
        section.appendChild(node)
      }
      if (typeof input.x === "number") node.x = input.x
      if (typeof input.y === "number") node.y = input.y
      var wantW = typeof input.width === "number"
      var wantH = typeof input.height === "number"
      if ((wantW || wantH) && node.type !== "STICKY" && node.type !== "CONNECTOR") {
        var nw = wantW ? input.width : node.width
        var nh = wantH ? input.height : node.height
        if (node.type === "SECTION") node.resizeWithoutConstraints(nw, nh)
        else if (node.type === "TEXT") {
          if (wantW && !wantH) node.textAutoResize = "HEIGHT"
          else node.textAutoResize = "NONE"
          node.resize(nw, nh)
        } else if ("resize" in node) node.resize(nw, nh)
        else throw new Error(node.type + " can't be resized.")
      }
      if (typeof input.rotation === "number") {
        if (!("rotation" in node)) throw new Error(node.type + " can't be rotated.")
        rotateAboutCenter(node, input.rotation)
      }
      if (input.flipH || input.flipV) {
        if (node.type === "CONNECTOR" || !("relativeTransform" in node)) throw new Error(node.type + " can't be flipped.")
        try {
          node.relativeTransform = flipTransform(node.relativeTransform, node.width, node.height, Boolean(input.flipH), Boolean(input.flipV))
        } catch (error) {
          throw new Error(node.type + " can't be flipped here: " + errorText(error))
        }
      }
      if (typeof input.opacity === "number") node.opacity = Math.min(1, Math.max(0, input.opacity))
      if (typeof input.visible === "boolean") node.visible = input.visible
      if (input.lockMode) {
        if (node.type !== "SECTION") throw new Error("lockMode is for sections; use locked for other nodes.")
        var mode = oneOf(["ALL", "BACKGROUND", "NONE"], input.lockMode, "lockMode")
        node.locked = mode !== "NONE"
        for (var lk = 0; lk < node.children.length; lk++) node.children[lk].locked = mode === "ALL"
      }
      if (node.type === "SECTION" && input.fitToContents) fitSectionTight(node, input.padding)
      if (node.parent && node.parent.type === "SECTION") fitSection(node.parent)
      if (typeof input.locked === "boolean") node.locked = input.locked
      return withRamp(describe(node), input)
    })

  return flipTransform
})()
