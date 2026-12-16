// ------------------------------------------------------------------ tools: creating

tool("create_stickies",
  "Create one or more sticky notes, laid out in a grid. Optionally inside a section (placed below its existing content). Vary colors by meaning (e.g. green=positive, pink=concern, red=blocker, blue=discussion, violet=idea, yellow=question) rather than all yellow; use wide stickies for longer text (~20+ words); hide the author line for clean facilitator content.",
  {
    items: arr(obj({
      text: str(),
      color: str("Sticky palette color name or hex."),
      wide: bool("Wide sticky (2x width), for longer text (~20+ words)."),
      authorVisible: bool("Show the author line."),
      fontFamily: FONT_FAMILY,
      fontSize: FONT_SIZE,
      textStyle: TEXT_STYLE,
    }), "Stickies to create (objects, or plain strings)."),
    textStyle: str("Default type ramp role for items without one (see type_ramp). Sticky text only takes sizes 16/24/40/64/96, so role sizes snap to the nearest (reported in ramp)."),
    fontFamily: str("Default toolbar font for items without one: simple, bookish, technical, scribbled, or a family name."),
    fontSize: { type: ["number", "string"], description: "Default size for items without one: px or small (16), medium, large, extra large, huge." },
    color: str("Default color for items without one (default yellow)."),
    wide: bool("Default wide setting for items without one. Default: wide when the text is over ~120 characters."),
    authorVisible: bool("Default author-line visibility for items without one (false hides it)."),
    sectionId: str("Put the stickies in this section."),
    columns: int("Grid columns (default: roughly square)."),
    x: num(),
    y: num(),
  }, ["items"],
  async function (input) {
    var items = input.items
    if (!Array.isArray(items) || items.length === 0) throw new Error("items must be a non-empty list.")
    if (items.length > 50) throw new Error("At most 50 stickies per call.")
    var made = []
    var ramps = []
    for (var i = 0; i < items.length; i++) {
      var item = typeof items[i] === "string" ? { text: items[i] } : items[i]
      var sticky = figma.createSticky()
      await loadFontFor(sticky)
      sticky.text.characters = String(item.text || "")
      sticky.fills = [solid(item.color || input.color || "yellow", STICKY)]
      var wide = typeof item.wide === "boolean" ? item.wide : typeof input.wide === "boolean" ? input.wide : String(item.text || "").length > 120
      if (wide) sticky.isWideWidth = true
      var author = typeof item.authorVisible === "boolean" ? item.authorVisible : input.authorVisible
      if (typeof author === "boolean") sticky.authorVisible = author
      var fam = item.fontFamily || input.fontFamily
      var size = item.fontSize !== undefined ? item.fontSize : input.fontSize
      var role = item.textStyle || input.textStyle
      if (fam || size !== undefined || role) {
        var so = await resolveTextOptions({ fontFamily: fam, fontSize: size, textStyle: role }, "STICKY")
        await styleWhole(sticky.text, rampOpts(so))
        if (so.__ramp) ramps.push(so.__ramp)
      }
      made.push(sticky)
    }
    var section
    var origin
    if (input.sectionId) {
      section = await getSection(input.sectionId)
      var bottom = PAD
      for (var s = 0; s < section.children.length; s++) {
        bottom = Math.max(bottom, section.children[s].y + section.children[s].height + GAP)
      }
      for (var k = 0; k < made.length; k++) section.appendChild(made[k])
      origin = { x: typeof input.x === "number" ? input.x : PAD, y: typeof input.y === "number" ? input.y : bottom }
    } else {
      for (var m = 0; m < made.length; m++) if (made[m].parent !== activePage()) activePage().appendChild(made[m])
      origin = typeof input.x === "number" && typeof input.y === "number" ? { x: input.x, y: input.y } : freeSpot()
    }
    layoutGrid(made, origin.x, origin.y, input.columns)
    if (section) fitSection(section)
    var res = { created: made.map(describe) }
    if (ramps.length) res.ramp = ramps[0]
    return res
  })

tool("create_section", "Create a section (a titled, tinted area that groups content).",
  {
    name: str(),
    color: str("Section tint name (default gray) or hex."),
    width: num("Default 800."),
    height: num("Default 500."),
    x: num(),
    y: num(),
    contentsHidden: bool("Hide the section's contents."),
    textStyle: str("Ignored: FigJam's API can't style section titles (fixed style). For a ramp heading inside, add create_text textStyle section."),
  }, ["name"],
  async function (input) {
    var section = figma.createSection()
    if (section.parent !== activePage()) activePage().appendChild(section)
    section.name = String(input.name || "Section")
    section.fills = [solid(input.color || "gray", SECTION)]
    section.resizeWithoutConstraints(Number(input.width) || 800, Number(input.height) || 500)
    if (typeof input.x === "number" && typeof input.y === "number") {
      section.x = input.x
      section.y = input.y
    } else {
      var spot = freeSpot()
      section.x = spot.x
      section.y = spot.y
    }
    if (input.contentsHidden) section.sectionContentsHidden = true
    var sd = describe(section)
    if (input.textStyle) sd.ramp = { role: String(input.textStyle), applied: null, substitutions: ["Section titles use FigJam's fixed style; the plugin API can't set their font. Use create_text with textStyle for an on-canvas heading."] }
    return sd
  })

// FigJam's toolbar fill modes (fill / transparent / no fill) and stroke modes
// (solid / dashed / none), applied after any color options.
function applyPaintModes(node, input) {
  if (input.fillMode) {
    var mode = oneOf(["FILL", "TRANSPARENT", "NONE"], input.fillMode, "fillMode")
    if (!("fills" in node)) throw new Error(node.type + " has no fill.")
    if (mode === "NONE") node.fills = []
    else {
      var c = solidColor(node.fills) || WHITE
      node.fills = [{ type: "SOLID", color: c, opacity: mode === "TRANSPARENT" ? TRANSPARENT_OPACITY : 1 }]
    }
  }
  if (input.strokeMode) {
    var sm = oneOf(["SOLID", "DASHED", "NONE"], input.strokeMode, "strokeMode")
    if (!("strokes" in node)) throw new Error(node.type + " has no stroke.")
    if (sm === "NONE") node.strokes = []
    else {
      if (!solidColor(node.strokes)) node.strokes = [{ type: "SOLID", color: h(0xb3, 0xb3, 0xb3) }]
      if ("dashPattern" in node) node.dashPattern = sm === "DASHED" ? DASHED : []
    }
  }
}

function applyShapeColors(shape, input, defaultColor) {
  if (input.color || defaultColor) {
    var preset = isHex(input.color) ? undefined : pick(SHAPE, input.color, defaultColor)
    if (preset) {
      shape.fills = [{ type: "SOLID", color: preset.fill }]
      shape.strokes = [{ type: "SOLID", color: preset.stroke }]
      shape.text.fills = [{ type: "SOLID", color: preset.text }]
    } else shape.fills = [solid(input.color)]
  }
  if (input.fill) shape.fills = [solid(input.fill, SHAPE, "fill")]
  if (input.stroke) shape.strokes = [solid(input.stroke, SHAPE, "stroke")]
  if (input.textColor) shape.text.fills = [solid(input.textColor, SHAPE, "text")]
}

tool("create_shape", "Create a shape with text (flowcharts, diagrams, journey steps, architecture). Any FigJam shape type (DIAMOND for decisions, ENG_DATABASE for stores, ELLIPSE for start/end…), preset color or custom hex fill/stroke/text, dashes, size. For flows: ≥ 160×80, textStyle body or body-lg, gaps ≥ 64px so connectors read as arrows; color by one meaning (stage/status/owner) with ≤ 4 hues + a legend, otherwise a single neutral (white/gray).",
  {
    text: str(),
    shape: str("Shape type: " + SHAPES.join(", ") + ". Default ROUNDED_RECTANGLE."),
    color: str("Shape preset name (default white): sets fill, stroke and text color together."),
    fill: str("Custom fill (hex or preset name)."),
    stroke: str("Custom stroke (hex or preset name)."),
    textColor: str("Custom text color (hex or preset name)."),
    strokeWeight: num(),
    dashPattern: arr(num(), "e.g. [10, 6]; [] for solid."),
    fillMode: str("Toolbar fill mode: fill (solid, default), transparent (translucent tint of the fill color) or none."),
    strokeMode: str("Toolbar stroke mode: solid, dashed or none."),
    fontSize: { type: ["number", "string"], description: "Default 16 (18 on shapes ≥ 240×120), or a toolbar preset: small, medium, large, extra large, huge." },
    fontFamily: FONT_FAMILY,
    textStyle: TEXT_STYLE,
    width: num("Default 200."),
    height: num("Default 120."),
    sectionId: SECTION_ID,
    x: X,
    y: Y,
  }, ["text"],
  async function (input) {
    var type = oneOf(SHAPES, input.shape || "ROUNDED_RECTANGLE", "shape")
    input = await resolveTextOptions(input, "SHAPE_WITH_TEXT")
    var shape = figma.createShapeWithText()
    shape.shapeType = type
    await loadFontFor(shape)
    shape.text.characters = String(input.text || "")
    // Readable by default: 16px, 18px on big shapes (FigJam's default is small).
    var big = (Number(input.width) || 200) >= 240 && (Number(input.height) || 120) >= 120
    shape.text.fontSize = typeof input.fontSize === "number" ? input.fontSize : big ? 18 : 16
    applyShapeColors(shape, input, "white")
    if (typeof input.strokeWeight === "number") shape.strokeWeight = input.strokeWeight
    if (Array.isArray(input.dashPattern)) shape.dashPattern = input.dashPattern
    applyPaintModes(shape, input)
    if (input.__ramp) await styleWhole(shape.text, rampOpts(input))
    else if (input.fontFamily) await styleWhole(shape.text, { fontFamily: input.fontFamily, fontStyle: input.fontStyle })
    shape.resize(Number(input.width) || 200, Number(input.height) || 120)
    await place(shape, input)
    return withRamp(describe(shape), input)
  })

tool("create_text", "Create a text node (headings, prompts, instructions, labels).",
  {
    text: str(),
    fontSize: { type: ["number", "string"], description: "Default 24 (medium). Prefer textStyle (title, section, body…). Or a toolbar preset: small, medium, large, extra large, huge." },
    fontFamily: FONT_FAMILY,
    textStyle: TEXT_STYLE,
    lineHeight: num("Pixels (overrides the textStyle's)."),
    letterSpacing: num("Percent (overrides the textStyle's)."),
    fontStyle: str("Default Medium (Bold when bold is true)."),
    bold: bool(),
    italic: bool(),
    color: str("Hex (default #1E1E1E)."),
    align: str("LEFT, CENTER, RIGHT or JUSTIFIED."),
    width: num("Fixed width; text wraps and height grows."),
    sectionId: SECTION_ID,
    x: X,
    y: Y,
  }, ["text"],
  async function (input) {
    input = await resolveTextOptions(input, "TEXT")
    var text = figma.createText()
    await loadTextFont(text)
    text.characters = String(input.text || "")
    text.fontSize = Number(input.fontSize) || 24
    text.fills = [input.color ? solid(input.color) : { type: "SOLID", color: CHARCOAL }]
    if (input.fontFamily || input.fontStyle || input.bold || input.italic) {
      text.fontName = await loadFont(resolveFont(text.fontName, input))
    }
    if (input.__ramp || typeof input.lineHeight === "number" || typeof input.letterSpacing === "number") await styleWhole(text, rampOpts(input))
    if (input.align) text.textAlignHorizontal = oneOf(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"], input.align, "align")
    if (typeof input.width === "number") {
      text.textAutoResize = "HEIGHT"
      text.resize(input.width, text.height)
    }
    await place(text, input)
    return withRamp(describe(text), input)
  })

tool("create_label",
  "Create a small numbered/lettered circle marker (1–2 characters), e.g. step numbers or callouts. Pass targetId to pin it on a node's corner.",
  {
    text: str("1–2 characters, e.g. \"1\" or \"A\"."),
    color: str("Preset (default blue): " + Object.keys(LABEL).join(", ") + "."),
    targetId: str("Place the label on this node's corner."),
    corner: str("TOP_LEFT (default), TOP_RIGHT, BOTTOM_LEFT or BOTTOM_RIGHT."),
    textStyle: TEXT_STYLE,
    sectionId: SECTION_ID,
    x: X,
    y: Y,
  }, ["text"],
  async function (input) {
    var label = figma.createShapeWithText()
    label.shapeType = "ELLIPSE"
    await loadFontFor(label)
    var chars = String(input.text || "")
    label.text.characters = chars
    var size = chars.length > 1 ? 64 : 48
    label.resize(size, size)
    label.text.fontSize = 20
    input = await resolveTextOptions(input, "SHAPE_WITH_TEXT")
    if (input.__ramp) await styleWhole(label.text, rampOpts(input))
    var preset = pick(LABEL, input.color, "blue")
    label.fills = [{ type: "SOLID", color: preset.fill }]
    label.strokes = [{ type: "SOLID", color: preset.stroke }]
    label.text.fills = [{ type: "SOLID", color: preset.text }]
    if (input.targetId) {
      var target = await getNode(input.targetId)
      var parent = target.parent && (target.parent.type === "SECTION" || target.parent.type === "GROUP") ? target.parent : activePage()
      parent.appendChild(label)
      var b = bbox(target)
      var corner = String(input.corner || "TOP_LEFT").toUpperCase()
      var ax = corner.indexOf("RIGHT") >= 0 ? b.x + b.width - size / 2 : b.x - size / 2
      var ay = corner.indexOf("BOTTOM") >= 0 ? b.y + b.height - size / 2 : b.y - size / 2
      moveAbs(label, ax, ay)
    } else await place(label, input)
    return withRamp(describe(label), input)
  })
