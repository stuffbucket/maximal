function resolveFont(base, o) {
  var family = o.fontFamily || (base && base !== figma.mixed && base.family) || DEFAULT_FONT.family
  if (o.fontStyle) return { family: family, style: String(o.fontStyle) }
  var style = (base && base !== figma.mixed && base.style && !o.fontFamily) ? base.style : (family === "Inter" ? "Medium" : "Regular")
  var italic = /italic/i.test(style)
  var weight = style.replace(/\s*italic\s*/i, "").trim() || "Regular"
  if (o.bold === true) weight = "Bold"
  if (o.bold === false && /bold|black|heavy|semi/i.test(weight)) weight = family === "Inter" ? "Medium" : "Regular"
  if (typeof o.italic === "boolean") italic = o.italic
  return { family: family, style: italic ? (weight === "Regular" ? "Italic" : weight + " Italic") : weight }
}

// FigJam text sublayers can throw on properties they don't support.
function hasProp(target, key) {
  try {
    return typeof target[key] === "string"
  } catch (error) {
    return false
  }
}

function hasFontChange(o) {
  return Boolean(o.fontFamily || o.fontStyle || typeof o.bold === "boolean" || typeof o.italic === "boolean")
}

// Apply style options to characters [start, end) of a text target.
async function styleRange(t, start, end, o) {
  if (end <= start) return
  if (hasFontChange(o)) {
    var segs = t.getStyledTextSegments(["fontName"])
    for (var i = 0; i < segs.length; i++) {
      var s = Math.max(start, segs[i].start)
      var e = Math.min(end, segs[i].end)
      if (e <= s) continue
      var font = await loadFont(resolveFont(segs[i].fontName, o))
      t.setRangeFontName(s, e, font)
    }
  }
  if (typeof o.fontSize === "number") t.setRangeFontSize(start, end, o.fontSize)
  if (typeof o.lineHeight === "number") t.setRangeLineHeight(start, end, o.lineHeight > 0 ? { value: o.lineHeight, unit: "PIXELS" } : { unit: "AUTO" })
  if (typeof o.letterSpacing === "number") t.setRangeLetterSpacing(start, end, { value: o.letterSpacing, unit: "PERCENT" })
  if (o.textCase) t.setRangeTextCase(start, end, oneOf(["ORIGINAL", "UPPER", "LOWER", "TITLE"], o.textCase, "textCase"))
  if (o.color) t.setRangeFills(start, end, [solid(o.color)])
  if (typeof o.underline === "boolean" || typeof o.strikethrough === "boolean") {
    t.setRangeTextDecoration(start, end, o.underline ? "UNDERLINE" : o.strikethrough ? "STRIKETHROUGH" : "NONE")
  }
  if (typeof o.url === "string") t.setRangeHyperlink(start, end, o.url ? { type: "URL", value: o.url } : null)
}

function rangesFor(t, r) {
  var chars = t.characters
  if (typeof r.match === "string" && r.match) {
    var out = []
    var from = 0
    while (true) {
      var at = chars.indexOf(r.match, from)
      if (at < 0) break
      out.push([at, at + r.match.length])
      if (!r.all) break
      from = at + r.match.length
    }
    if (out.length === 0) throw new Error("Text \"" + r.match + "\" not found.")
    return out
  }
  var start = Math.max(0, Math.min(chars.length, Number(r.start) || 0))
  var end = typeof r.end === "number" ? Math.max(start, Math.min(chars.length, r.end)) : chars.length
  return [[start, end]]
}

var RANGE_PROPS = {}
Object.keys(TEXT_STYLE_PROPS).forEach(function (k) { RANGE_PROPS[k] = TEXT_STYLE_PROPS[k] })
RANGE_PROPS.start = int("First character (default 0).")
RANGE_PROPS.end = int("End character, exclusive (default: end of text).")
RANGE_PROPS.match = str("Style this substring instead of start/end.")
RANGE_PROPS.all = bool("With match: every occurrence (default first only).")

var STYLE_TEXT_PROPS = { id: str(), row: int("Table cell row (with col) when id is a table."), col: int() }
Object.keys(TEXT_STYLE_PROPS).forEach(function (k) { STYLE_TEXT_PROPS[k] = TEXT_STYLE_PROPS[k] })
STYLE_TEXT_PROPS.align = str("LEFT, CENTER, RIGHT, JUSTIFIED. Text nodes and shapes only (sticky text has no alignment API).")
STYLE_TEXT_PROPS.verticalAlign = str("TOP, CENTER, BOTTOM, where the node supports it.")
STYLE_TEXT_PROPS.list = str("Bullets for the whole text: UNORDERED, ORDERED or NONE.")
STYLE_TEXT_PROPS.lineHeight = num("Pixels (0 = auto).")
STYLE_TEXT_PROPS.letterSpacing = num("Percent.")
STYLE_TEXT_PROPS.ranges = arr(obj(RANGE_PROPS), "Styles for parts of the text, applied after the whole-text options.")

tool("style_text",
  "Style the text of a sticky, shape, connector label, text node or table cell: font family/style, bold/italic, size, color, underline/strikethrough, links, list bullets, line height, alignment (text nodes only), and per-range styles (by start/end or matching substring).",
  STYLE_TEXT_PROPS, ["id"],
  async function (input) {
    var node = await getNode(input.id)
    input = await resolveTextOptions(input, node.type)
    var t
    if (node.type === "TABLE") {
      if (typeof input.row !== "number" || typeof input.col !== "number") throw new Error("Pass row and col for a table cell.")
      t = node.cellAt(input.row, input.col).text
    } else t = textTarget(node)
    if (!t) throw new Error(node.type + " has no text to style.")
    await loadAllFonts(t)
    var len = t.characters.length
    if (len === 0 && hasFontChange(input)) {
      t.fontName = await loadFont(resolveFont(t.fontName, input))
    }
    await styleRange(t, 0, len, input)
    if (input.align) {
      if (!hasProp(t, "textAlignHorizontal")) throw new Error("FigJam doesn't expose text alignment on " + node.type + " text (TEXT nodes and shapes have it; stickies don't).")
      t.textAlignHorizontal = oneOf(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"], input.align, "align")
    }
    if (input.verticalAlign) {
      if (!hasProp(t, "textAlignVertical")) throw new Error("FigJam doesn't expose vertical alignment on " + node.type + " text.")
      t.textAlignVertical = oneOf(["TOP", "CENTER", "BOTTOM"], input.verticalAlign, "verticalAlign")
    }
    if (input.list && len > 0) t.setRangeListOptions(0, len, { type: oneOf(["UNORDERED", "ORDERED", "NONE"], input.list, "list") })
    if (typeof input.lineHeight === "number" && len > 0) t.setRangeLineHeight(0, len, input.lineHeight > 0 ? { value: input.lineHeight, unit: "PIXELS" } : { unit: "AUTO" })
    if (typeof input.letterSpacing === "number" && len > 0) t.setRangeLetterSpacing(0, len, { value: input.letterSpacing, unit: "PERCENT" })
    if (Array.isArray(input.ranges)) {
      for (var i = 0; i < input.ranges.length; i++) {
        var spans = rangesFor(t, input.ranges[i])
        var ro = await resolveTextOptions(input.ranges[i], node.type)
        for (var j = 0; j < spans.length; j++) await styleRange(t, spans[j][0], spans[j][1], ro)
      }
    }
    var d = describe(node)
    d.textStyle = textStyleOut(t)
    return withRamp(d, input)
  })

tool("set_link",
  "Add or remove a hyperlink on the text of a sticky, shape-with-text, connector label or text node. nodeId links to a node (works across pages); url links to a web page; neither removes the link. Default range is the whole text.",
  {
    id: str(),
    url: str(),
    nodeId: str("Link target node id (may be on another page)."),
    start: int(),
    end: int(),
    match: str("Link this substring instead of start/end."),
  }, ["id"],
  async function (input) {
    var node = await getNode(input.id)
    var t = textTarget(node)
    if (!t) throw new Error(node.type + " has no text to link. Link a sticky, shape, connector label or text node.")
    if (t.characters.length === 0) throw new Error("The text is empty; add text before linking it.")
    await loadAllFonts(t)
    var target = null
    if (input.nodeId) {
      var linked = await figma.getNodeByIdAsync(String(input.nodeId))
      if (!linked) throw new Error("No node with id " + input.nodeId + " in this file.")
      target = { type: "NODE", value: linked.id }
    } else if (input.url) target = { type: "URL", value: String(input.url) }
    var spans = rangesFor(t, input)
    for (var i = 0; i < spans.length; i++) t.setRangeHyperlink(spans[i][0], spans[i][1], target)
    var d = describe(node)
    d.link = linkOf(t) || null
    return d
  })
