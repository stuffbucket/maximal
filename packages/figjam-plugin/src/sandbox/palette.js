// ------------------------------------------------------------------ palette

function h(r, g, b) {
  return { r: r / 255, g: g / 255, b: b / 255 }
}

// FigJam palettes (hex/255 so FigJam treats them as palette colors).
var STICKY = {
  white: h(0xff, 0xff, 0xff), gray: h(0xe6, 0xe6, 0xe6), green: h(0xb3, 0xef, 0xbd),
  teal: h(0xb3, 0xf4, 0xef), blue: h(0xa8, 0xda, 0xff), violet: h(0xd3, 0xbd, 0xff),
  pink: h(0xff, 0xa8, 0xdb), red: h(0xff, 0xb8, 0xa8), orange: h(0xff, 0xd3, 0xa8),
  yellow: h(0xff, 0xe2, 0x99),
}
var SECTION = {
  white: h(0xff, 0xff, 0xff), gray: h(0xf9, 0xf9, 0xf9), green: h(0xeb, 0xff, 0xee),
  teal: h(0xf1, 0xfe, 0xfd), blue: h(0xf5, 0xfb, 0xff), violet: h(0xf8, 0xf5, 0xff),
  pink: h(0xff, 0xf0, 0xfa), red: h(0xff, 0xf5, 0xf5), orange: h(0xff, 0xf7, 0xf0),
  yellow: h(0xff, 0xfb, 0xf0),
}
var CONNECTOR = {
  black: h(0x1e, 0x1e, 0x1e), gray: h(0x75, 0x75, 0x75), green: h(0x66, 0xd5, 0x75),
  teal: h(0x5a, 0xd8, 0xcc), blue: h(0x3d, 0xad, 0xff), violet: h(0x87, 0x4f, 0xff),
  pink: h(0xf8, 0x49, 0xc1), red: h(0xff, 0x75, 0x56), orange: h(0xff, 0x9e, 0x42),
  yellow: h(0xff, 0xc9, 0x43),
}
var WHITE = h(0xff, 0xff, 0xff)
var CHARCOAL = h(0x1e, 0x1e, 0x1e)
var SHAPE = {
  black: { fill: h(0x1e, 0x1e, 0x1e), stroke: h(0xb3, 0xb3, 0xb3), text: WHITE },
  green: { fill: h(0x66, 0xd5, 0x75), stroke: h(0x3e, 0x9b, 0x4b), text: WHITE },
  teal: { fill: h(0x5a, 0xd8, 0xcc), stroke: h(0x36, 0x9e, 0x94), text: WHITE },
  blue: { fill: h(0x3d, 0xad, 0xff), stroke: h(0x00, 0x7a, 0xd2), text: WHITE },
  violet: { fill: h(0x87, 0x4f, 0xff), stroke: h(0x54, 0x27, 0xb4), text: WHITE },
  pink: { fill: h(0xf8, 0x49, 0xc1), stroke: h(0xb4, 0x24, 0x87), text: WHITE },
  red: { fill: h(0xff, 0x75, 0x56), stroke: h(0xdc, 0x30, 0x09), text: WHITE },
  orange: { fill: h(0xff, 0x9e, 0x42), stroke: h(0xeb, 0x75, 0x00), text: WHITE },
  gray: { fill: h(0xb3, 0xb3, 0xb3), stroke: h(0x8f, 0x8f, 0x8f), text: CHARCOAL },
  yellow: { fill: h(0xff, 0xc9, 0x43), stroke: h(0xe8, 0xa3, 0x02), text: CHARCOAL },
  white: { fill: h(0xff, 0xff, 0xff), stroke: h(0xb3, 0xb3, 0xb3), text: CHARCOAL },
}
// Labels (numbered circles) use the shape presets plus two grays.
var LABEL = {}
Object.keys(SHAPE).forEach(function (k) { LABEL[k] = SHAPE[k] })
LABEL.darkGray = { fill: h(0x75, 0x75, 0x75), stroke: h(0x5e, 0x5e, 0x5e), text: WHITE }
LABEL.lightGray = { fill: h(0xd9, 0xd9, 0xd9), stroke: h(0xb3, 0xb3, 0xb3), text: CHARCOAL }
// Table and cell fills (FigJam's table palette).
var TABLE = {
  black: { fill: h(0x1e, 0x1e, 0x1e), text: WHITE }, darkGray: { fill: h(0x75, 0x75, 0x75), text: WHITE },
  green: { fill: h(0x66, 0xd5, 0x75), text: WHITE }, teal: { fill: h(0x5a, 0xd8, 0xcc), text: WHITE },
  blue: { fill: h(0x3d, 0xad, 0xff), text: WHITE }, violet: { fill: h(0x87, 0x4f, 0xff), text: WHITE },
  pink: { fill: h(0xf8, 0x49, 0xc1), text: WHITE }, red: { fill: h(0xf2, 0x48, 0x22), text: WHITE },
  orange: { fill: h(0xff, 0x9e, 0x42), text: WHITE },
  gray: { fill: h(0xb3, 0xb3, 0xb3), text: CHARCOAL }, lightGray: { fill: h(0xd9, 0xd9, 0xd9), text: CHARCOAL },
  lightGreen: { fill: h(0xcd, 0xf4, 0xd3), text: CHARCOAL }, lightTeal: { fill: h(0xc6, 0xfa, 0xf6), text: CHARCOAL },
  lightBlue: { fill: h(0xc2, 0xe5, 0xff), text: CHARCOAL }, lightViolet: { fill: h(0xdc, 0xcc, 0xff), text: CHARCOAL },
  lightPink: { fill: h(0xff, 0xc2, 0xec), text: CHARCOAL }, lightRed: { fill: h(0xff, 0xc7, 0xc2), text: CHARCOAL },
  lightOrange: { fill: h(0xff, 0xe0, 0xc2), text: CHARCOAL }, yellow: { fill: h(0xff, 0xc9, 0x43), text: CHARCOAL },
  lightYellow: { fill: h(0xff, 0xec, 0xbd), text: CHARCOAL }, white: { fill: h(0xff, 0xff, 0xff), text: CHARCOAL },
}

// FigJam's 20-swatch toolbar palette (shape fill/stroke and text popovers):
// row 1 saturated, row 2 light tints. "light blue", "lightBlue" and
// "light-blue" are the same name (see normName).
var SWATCH = {
  black: h(0x1e, 0x1e, 0x1e), darkGray: h(0x75, 0x75, 0x75), red: h(0xff, 0x75, 0x56),
  orange: h(0xff, 0x9e, 0x42), yellow: h(0xff, 0xc9, 0x43), green: h(0x66, 0xd5, 0x75),
  teal: h(0x5a, 0xd8, 0xcc), blue: h(0x3d, 0xad, 0xff), violet: h(0x87, 0x4f, 0xff),
  pink: h(0xf8, 0x49, 0xc1), white: h(0xff, 0xff, 0xff),
  lightGray: h(0xd9, 0xd9, 0xd9), lighterGray: h(0xf5, 0xf5, 0xf5), lightRed: h(0xff, 0xc7, 0xc2),
  lightOrange: h(0xff, 0xe0, 0xc2), lightYellow: h(0xff, 0xec, 0xbd), lightGreen: h(0xcd, 0xf4, 0xd3),
  lightTeal: h(0xc6, 0xfa, 0xf6), lightBlue: h(0xc2, 0xe5, 0xff), lightViolet: h(0xdc, 0xcc, 0xff),
  lightPink: h(0xff, 0xc2, 0xec),
}
// convert_node maps colors onto these (pastel tints would win nearest-RGB).
var SHAPE_BASE_KEYS = Object.keys(SHAPE)
// Shape presets for swatches the SHAPE table lacks: dark gray and the tints
// (tint fill, the base hue's stroke, charcoal text).
SHAPE.darkGray = { fill: SWATCH.darkGray, stroke: h(0x5e, 0x5e, 0x5e), text: WHITE }
;["Red", "Orange", "Yellow", "Green", "Teal", "Blue", "Violet", "Pink"].forEach(function (hue) {
  SHAPE["light" + hue] = { fill: SWATCH["light" + hue], stroke: SHAPE[hue.toLowerCase()].stroke, text: CHARCOAL }
})
SHAPE.lightGray = { fill: SWATCH.lightGray, stroke: h(0xb3, 0xb3, 0xb3), text: CHARCOAL }
SHAPE.lighterGray = { fill: SWATCH.lighterGray, stroke: h(0xb3, 0xb3, 0xb3), text: CHARCOAL }
LABEL.lighterGray = SHAPE.lighterGray
Object.keys(SHAPE).forEach(function (k) { if (!LABEL[k]) LABEL[k] = SHAPE[k] })
// FigJam's "Transparent" fill mode: the chosen hue, translucent (approximated).
var TRANSPARENT_OPACITY = 0.25
var DASHED = [10, 6]

function colorName(palette, paints) {
  if (!Array.isArray(paints) || paints.length === 0 || paints[0].type !== "SOLID") return undefined
  var c = paints[0].color
  var names = Object.keys(palette)
  for (var i = 0; i < names.length; i++) {
    var p = palette[names[i]].fill || palette[names[i]]
    if (Math.abs(p.r - c.r) < 0.002 && Math.abs(p.g - c.g) < 0.002 && Math.abs(p.b - c.b) < 0.002) return names[i]
  }
  return "custom"
}

// "Light Blue", "light-blue", "light_blue", "lightBlue" -> "lightblue"; grey -> gray.
function normName(name) {
  return String(name).toLowerCase().replace(/[\s_-]+/g, "").replace(/grey/g, "gray")
}

function findKey(palette, name) {
  var want = normName(name)
  var keys = Object.keys(palette)
  for (var i = 0; i < keys.length; i++) if (normName(keys[i]) === want) return keys[i]
  return undefined
}

// A palette entry by name. Names only in the toolbar's 20 swatches fall back
// to that swatch (as {fill, stroke, text} when the palette holds presets).
function pick(palette, name, fallback) {
  var key = findKey(palette, name || fallback)
  if (key) return palette[key]
  var sw = palette !== SWATCH ? findKey(SWATCH, name || fallback) : undefined
  if (sw) {
    var c = SWATCH[sw]
    var first = palette[Object.keys(palette)[0]]
    if (first && first.r === undefined) return { fill: c, stroke: c, text: luminance(c) > 0.4 ? CHARCOAL : WHITE }
    return c
  }
  throw new Error("Unknown color \"" + name + "\". Use one of: " + Object.keys(palette).join(", ") + "; the toolbar swatches " + Object.keys(SWATCH).join(", ") + "; or a hex value.")
}

function isHex(value) {
  return typeof value === "string" && /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.trim())
}

// "#RGB", "#RRGGBB" or "#RRGGBBAA" → { color, opacity }.
function parseHex(value) {
  var s = value.trim().replace(/^#/, "")
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2]
  var out = { color: h(parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)) }
  if (s.length === 8) out.opacity = parseInt(s.slice(6, 8), 16) / 255
  return out
}

// A solid paint from a hex value or a palette name. `part` picks fill/stroke/text
// from presets that carry several colors.
function solid(value, palette, part) {
  if (isHex(value)) {
    var c = parseHex(value)
    var paint = { type: "SOLID", color: c.color }
    if (typeof c.opacity === "number") paint.opacity = c.opacity
    return paint
  }
  if (!palette) palette = SWATCH
  var entry = pick(palette, value)
  return { type: "SOLID", color: entry.r === undefined ? entry[part || "fill"] || entry.fill : entry }
}

function hex(c) {
  function two(v) {
    var s = Math.round(v * 255).toString(16)
    return s.length < 2 ? "0" + s : s
  }
  return "#" + (two(c.r) + two(c.g) + two(c.b)).toUpperCase()
}

function paintsOut(paints) {
  if (paints === figma.mixed) return "mixed"
  if (!Array.isArray(paints)) return undefined
  return paints.map(function (p) {
    var o = { type: p.type }
    if (p.color) o.color = hex(p.color)
    if (typeof p.opacity === "number" && p.opacity !== 1) o.opacity = Math.round(p.opacity * 100) / 100
    if (p.visible === false) o.visible = false
    if (p.imageHash) o.imageHash = p.imageHash
    if (p.scaleMode) o.scaleMode = p.scaleMode
    return o
  })
}
