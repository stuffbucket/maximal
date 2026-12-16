var DEFAULT_FONT = { family: "Inter", style: "Medium" }
var CODE_FONT = { family: "Source Code Pro", style: "Medium" }

// Load the font a text sublayer (sticky, shape, connector label) or text node
// uses. A fresh node can report an empty family or mixed fonts; fall back to
// FigJam's default, Inter Medium, and apply it so the edit can go ahead.
async function loadTextFont(target) {
  var font = target.fontName
  if (font === figma.mixed && typeof target.getRangeAllFontNames === "function" && target.characters.length > 0) {
    await loadAllFonts(target)
    return
  }
  if (!font || font === figma.mixed || !font.family) {
    await figma.loadFontAsync(DEFAULT_FONT)
    target.fontName = DEFAULT_FONT
    return
  }
  await figma.loadFontAsync(font)
}

// Load every font used in the text; any range with an empty family gets Inter Medium.
async function loadAllFonts(target) {
  var len = target.characters.length
  if (len === 0) return loadTextFont(target)
  var fonts = target.getRangeAllFontNames(0, len)
  var broken = false
  for (var i = 0; i < fonts.length; i++) {
    if (!fonts[i] || !fonts[i].family) broken = true
    else await figma.loadFontAsync(fonts[i])
  }
  if (broken) {
    await figma.loadFontAsync(DEFAULT_FONT)
    var segs = target.getStyledTextSegments(["fontName"])
    for (var s = 0; s < segs.length; s++) {
      if (!segs[s].fontName.family) target.setRangeFontName(segs[s].start, segs[s].end, DEFAULT_FONT)
    }
  }
}

async function loadFontFor(node) {
  await loadTextFont(node.text)
}

// Load a font and return the one actually loaded: when the exact style is
// missing but the family exists, the closest style (same italic/bold-ness,
// Regular/Medium preferred) is used instead.
async function loadFont(font) {
  try {
    await figma.loadFontAsync(font)
    return font
  } catch (error) {
    var styles = (await fontList()).filter(function (f) { return f.family.toLowerCase() === String(font.family).toLowerCase() })
    if (styles.length) {
      var best = closestStyle(styles, font.style)
      try {
        await figma.loadFontAsync(best)
        return best
      } catch (error2) {
        // Fall through to the error below.
      }
    }
    throw new Error("Font \"" + font.family + " " + font.style + "\" isn't available: " + errorText(error))
  }
}

function closestStyle(fonts, style) {
  var bold = /bold|black|heavy|semi/i.test(style)
  var italic = /italic/i.test(style)
  function score(f) {
    var s = 0
    if (/italic/i.test(f.style) === italic) s += 4
    if (/bold|black|heavy|semi/i.test(f.style) === bold) s += 2
    if (/^(regular|medium|book|normal)( italic)?$/i.test(f.style)) s += 1
    if (f.style.toLowerCase() === String(style).toLowerCase()) s += 8
    return s
  }
  return fonts.slice().sort(function (a, b) { return score(b) - score(a) })[0]
}

// FigJam's text toolbar fonts -> family + style, first available wins. The
// first entry of each is what FigJam itself uses (read from real stickies);
// the rest are fallbacks for files where it isn't available. bold/italic
// still switch to the family's Bold/Italic styles. calibrate_fonts can
// override these per user.
var FONT_PRESETS = {
  simple: [{ family: "Inter", style: "Medium" }],
  bookish: [{ family: "Merriweather", style: "Regular" }, { family: "Roboto Serif", style: "Regular" }, { family: "Source Serif 4", style: "Regular" }, { family: "Georgia", style: "Regular" }],
  technical: [{ family: "Roboto Mono", style: "Medium" }, { family: "Source Code Pro", style: "Medium" }, { family: "IBM Plex Mono", style: "Medium" }],
  scribbled: [{ family: "Figma Hand", style: "Regular" }, { family: "Caveat", style: "Regular" }, { family: "Patrick Hand", style: "Regular" }],
}
// Toolbar size presets in px, per node type (sticky Small = 16, seen in the
// toolbar). Overridden by sizes learned with calibrate_fonts.
var SIZE_PRESETS = {
  STICKY: { small: 16, medium: 24, large: 40, extralarge: 64, huge: 96 },
  TEXT: { small: 16, medium: 24, large: 40, extralarge: 64, huge: 96 },
  SHAPE_WITH_TEXT: { small: 12, medium: 16, large: 24, extralarge: 40, huge: 64 },
  default: { small: 16, medium: 24, large: 40, extralarge: 64, huge: 96 },
}
var SIZE_ALIASES = { s: "small", sm: "small", m: "medium", md: "medium", l: "large", lg: "large", xl: "extralarge", xlarge: "extralarge", extralarge: "extralarge", h: "huge", xxl: "huge" }
var FONT_STORE_KEY = "maximal.fontPresets"
var FONT_FAMILY = str("Toolbar font: simple (Inter Medium), bookish (Merriweather), technical (Roboto Mono Medium) or scribbled (Figma Hand), or a raw family name. bold/italic pick the family's Bold/Italic style.")
var FONT_SIZE = { type: ["number", "string"], description: "Pixels, or a toolbar preset: small, medium, large, extra large, huge (sticky: 16/24/40/64/96; shape: 12/16/24/40/64)." }
var learnedFonts = null
var availableFonts = null

async function fontMemory() {
  if (!learnedFonts) {
    try {
      learnedFonts = (await figma.clientStorage.getAsync(FONT_STORE_KEY)) || {}
    } catch (error) {
      learnedFonts = {}
    }
    learnedFonts.families = learnedFonts.families || {}
    learnedFonts.sizes = learnedFonts.sizes || {}
  }
  return learnedFonts
}

async function fontList() {
  if (!availableFonts) {
    try {
      availableFonts = (await figma.listAvailableFontsAsync()).map(function (f) { return f.fontName })
    } catch (error) {
      availableFonts = []
    }
  }
  return availableFonts
}

function presetKey(name) {
  var k = normName(name)
  return FONT_PRESETS[k] ? k : undefined
}

function sizeKey(name) {
  var k = normName(name)
  if (SIZE_ALIASES[k]) return SIZE_ALIASES[k]
  return SIZE_PRESETS.default[k] !== undefined ? k : undefined
}

// A toolbar font name or raw family -> { family, style?, preset?, source }.
// available: [{family, style}] (empty = unknown); learned: {preset: {family, style}}.
function pickFamily(name, available, learned) {
  var key = presetKey(name)
  if (!key) return { family: String(name).trim(), source: "raw" }
  if (learned && learned[key] && learned[key].family) return { family: learned[key].family, style: learned[key].style, preset: key, source: "learned" }
  var have = {}
  for (var i = 0; i < available.length; i++) have[available[i].family.toLowerCase()] = true
  var cands = FONT_PRESETS[key]
  if (!available.length) return { family: cands[0].family, style: cands[0].style, preset: key, source: "figjam" }
  for (var c = 0; c < cands.length; c++) {
    if (have[cands[c].family.toLowerCase()]) return { family: cands[c].family, style: cands[c].style, preset: key, source: c === 0 ? "figjam" : "substitute" }
  }
  return { family: DEFAULT_FONT.family, style: DEFAULT_FONT.style, preset: key, source: "fallback" }
}

// A font size value: a number, a numeric string, or a toolbar preset name.
function sizeValue(v, nodeType, learnedSizes) {
  if (v === undefined || v === null || v === "") return undefined
  if (typeof v === "number" && isFinite(v) && v > 0) return v
  if (typeof v === "string" && /^\s*\d+(\.\d+)?\s*(px)?\s*$/i.test(v)) return parseFloat(v)
  var k = typeof v === "string" ? sizeKey(v) : undefined
  if (!k) throw toolError("bad_input", "fontSize \"" + v + "\" must be a number or one of: small, medium, large, extra large, huge.")
  var learned = learnedSizes && learnedSizes[nodeType]
  if (learned && typeof learned[k] === "number") return learned[k]
  return (SIZE_PRESETS[nodeType] || SIZE_PRESETS.default)[k]
}

// A copy of text options with fontFamily presets and fontSize presets resolved.
async function resolveTextOptions(o, nodeType) {
  var out = {}
  for (var k in o) out[k] = o[k]
  delete out.__ramp
  var role = rampRole(o.textStyle)
  if (o.fontSize === undefined && o.fontFamily === undefined && !role) return out
  var mem = await fontMemory()
  if (o.fontSize !== undefined) out.fontSize = sizeValue(o.fontSize, nodeType, mem.sizes)
  if (o.fontFamily) {
    var f = pickFamily(o.fontFamily, presetKey(o.fontFamily) ? await fontList() : [], mem.families)
    out.fontFamily = f.family
    if (f.style && !o.fontStyle && typeof o.bold !== "boolean" && typeof o.italic !== "boolean") out.fontStyle = f.style
  }
  if (role) {
    var notes = []
    var overrides = []
    var available = await fontList()
    var sticky = nodeType === "STICKY"
    if (out.fontFamily === undefined) {
      var rf = pickFamily(role.family, available, mem.families)
      out.fontFamily = rf.family
      if (rf.source === "substitute" || rf.source === "fallback") notes.push(role.family + " family " + FONT_PRESETS[role.family][0].family + " isn't installed; used " + rf.family + ".")
    } else overrides.push("fontFamily")
    if (!o.fontStyle && typeof o.bold !== "boolean" && typeof o.italic !== "boolean") {
      out.fontStyle = rampStyle(out.fontFamily, role.style, available)
      if (out.fontStyle.toLowerCase() !== role.style.toLowerCase()) notes.push(out.fontFamily + " " + role.style + " isn't installed; used " + out.fontStyle + ".")
    } else overrides.push("fontStyle")
    if (o.fontSize === undefined) {
      out.fontSize = sticky ? snapSticky(role.size) : role.size
      if (sticky && out.fontSize !== role.size) notes.push("Sticky text only takes sizes " + STICKY_TEXT_SIZES.join("/") + "; " + role.size + "px snapped to " + out.fontSize + "px.")
    } else overrides.push("fontSize")
    if (sticky) {
      notes.push("Sticky text keeps FigJam's own line height and letter spacing.")
      delete out.lineHeight
      delete out.letterSpacing
    } else {
      // An overridden size keeps the role's leading ratio, on the 4px grid.
      if (o.lineHeight === undefined) out.lineHeight = o.fontSize !== undefined ? Math.ceil(out.fontSize * role.lineHeight / role.size / 4) * 4 : role.lineHeight
      else overrides.push("lineHeight")
      if (o.letterSpacing === undefined) out.letterSpacing = role.letterSpacing
      else overrides.push("letterSpacing")
    }
    if (role.textCase && o.textCase === undefined) out.textCase = role.textCase
    var applied = { fontFamily: out.fontFamily, fontStyle: out.fontStyle, fontSize: out.fontSize }
    if (out.lineHeight !== undefined) applied.lineHeight = out.lineHeight
    if (out.letterSpacing !== undefined) applied.letterSpacing = out.letterSpacing
    if (out.textCase) applied.textCase = out.textCase
    out.__ramp = { role: role.role, applied: applied }
    if (overrides.length) out.__ramp.overridden = overrides
    if (notes.length) out.__ramp.substitutions = notes
  }
  return out
}

// The canvas type ramp: named roles (family preset + style + size + line height
// on a 4px grid + letter spacing %, optional case). textStyle on the text tools
// applies a role; explicit fontSize/fontFamily/fontStyle/lineHeight/
// letterSpacing alongside it override that property.
var TYPE_RAMP = [
  { role: "display", family: "simple", style: "Bold", size: 96, lineHeight: 104, letterSpacing: -2, use: "One per board: the title of a huge map." },
  { role: "title", family: "simple", style: "Bold", size: 64, lineHeight: 72, letterSpacing: -1.5, use: "Board / page title." },
  { role: "headline", family: "simple", style: "Semi Bold", size: 40, lineHeight: 48, letterSpacing: -1, use: "Major area headings." },
  { role: "section", family: "simple", style: "Semi Bold", size: 28, lineHeight: 36, letterSpacing: -0.5, use: "Section/area headings on canvas." },
  { role: "subhead", family: "simple", style: "Medium", size: 20, lineHeight: 28, letterSpacing: 0, use: "Subheadings, card titles." },
  { role: "body-lg", family: "simple", style: "Regular", size: 18, lineHeight: 28, letterSpacing: 0, use: "Lead text, text on big shapes." },
  { role: "body", family: "simple", style: "Regular", size: 16, lineHeight: 24, letterSpacing: 0, use: "Body text, shape text, card descriptions." },
  { role: "caption", family: "simple", style: "Regular", size: 13, lineHeight: 20, letterSpacing: 0.5, use: "Captions, secondary card descriptions." },
  { role: "label", family: "simple", style: "Semi Bold", size: 12, lineHeight: 16, letterSpacing: 4, textCase: "UPPER", use: "Tags, legend keys." },
  { role: "quote", family: "bookish", style: "Regular", size: 24, lineHeight: 36, letterSpacing: 0, use: "Quotes, verbatims." },
  { role: "code", family: "technical", style: "Regular", size: 14, lineHeight: 20, letterSpacing: 0, use: "Inline code, paths, values." },
  { role: "code-label", family: "technical", style: "Medium", size: 16, lineHeight: 24, letterSpacing: 0, use: "Tool/identifier names on cards." },
  { role: "note", family: "scribbled", style: "Regular", size: 20, lineHeight: 28, letterSpacing: 0, use: "Handwritten annotations." },
]
// Fallback order when a role's style isn't installed in its family.
var STYLE_FALLBACKS = {
  "semi bold": ["SemiBold", "Semibold", "Bold", "Medium", "Regular"],
  bold: ["Semi Bold", "SemiBold", "Extra Bold", "Medium", "Regular"],
  medium: ["Regular", "Semi Bold", "Bold"],
  regular: ["Book", "Normal", "Medium"],
}
// FigJam sticky text only takes the sticky toolbar sizes (and keeps its own
// line height), so ramp sizes on stickies snap to the nearest of these.
var STICKY_TEXT_SIZES = [16, 24, 40, 64, 96]
var TEXT_STYLE = str("Type ramp role (see type_ramp): display, title, headline, section, subhead, body-lg, body, caption, label, quote, code, code-label, note. Sets family, style, size, line height, letter spacing and case; explicit fontSize/fontFamily/fontStyle/lineHeight/letterSpacing override that part.")

function rampRole(name) {
  if (name === undefined || name === null || name === "") return undefined
  var k = String(name).trim().toLowerCase().replace(/[\s_]+/g, "-")
  for (var i = 0; i < TYPE_RAMP.length; i++) if (TYPE_RAMP[i].role.replace(/-/g, "") === k.replace(/-/g, "")) return TYPE_RAMP[i]
  throw toolError("bad_input", "textStyle \"" + name + "\" isn't a ramp role. Use one of: " + TYPE_RAMP.map(function (r) { return r.role }).join(", ") + ".")
}

function snapSticky(size) {
  var best = STICKY_TEXT_SIZES[0]
  for (var i = 1; i < STICKY_TEXT_SIZES.length; i++) {
    if (Math.abs(STICKY_TEXT_SIZES[i] - size) <= Math.abs(best - size)) best = STICKY_TEXT_SIZES[i]
  }
  return best
}

// The installed style closest to `want` in `family` (available empty = unknown: keep it).
function rampStyle(family, want, available) {
  var styles = available.filter(function (f) { return f.family.toLowerCase() === String(family).toLowerCase() }).map(function (f) { return f.style })
  if (!styles.length) return want
  function has(s) { for (var i = 0; i < styles.length; i++) if (styles[i].toLowerCase() === s.toLowerCase()) return styles[i] }
  if (has(want)) return has(want)
  var chain = STYLE_FALLBACKS[want.toLowerCase()] || ["Regular", "Medium"]
  for (var c = 0; c < chain.length; c++) if (has(chain[c])) return has(chain[c])
  return styles[0]
}

function familyInPreset(family, preset) {
  var f = String(family || "").toLowerCase()
  var learned = learnedFonts && learnedFonts.families && learnedFonts.families[preset]
  if (learned && learned.family && learned.family.toLowerCase() === f) return true
  return FONT_PRESETS[preset].some(function (c) { return c.family.toLowerCase() === f })
}

// The ramp role a text's size + family matches, else undefined.
function rampMatch(size, family, sticky) {
  for (var i = 0; i < TYPE_RAMP.length; i++) {
    var r = TYPE_RAMP[i]
    var s = sticky ? snapSticky(r.size) : r.size
    if (Math.abs(s - size) < 0.5 && familyInPreset(family, r.family)) return r
  }
}

// The nearest role for off-ramp text: same family preset first, then nearest size.
function nearestRole(size, family) {
  var same = TYPE_RAMP.filter(function (r) { return familyInPreset(family, r.family) })
  var pool = same.length ? same : TYPE_RAMP.filter(function (r) { return r.family === "simple" })
  return pool.slice().sort(function (a, b) { return Math.abs(a.size - size) - Math.abs(b.size - size) || b.size - a.size })[0]
}

function rampOut() {
  return TYPE_RAMP.map(function (r) {
    var o = { role: r.role, family: r.family, fontFamily: FONT_PRESETS[r.family][0].family, fontStyle: r.style, fontSize: r.size, lineHeight: r.lineHeight, letterSpacing: r.letterSpacing, stickySize: snapSticky(r.size), use: r.use }
    if (r.textCase) o.textCase = r.textCase
    return o
  })
}

// Copy a resolved ramp report (o.__ramp) onto a tool result.
function withRamp(result, o) {
  if (o && o.__ramp) result.ramp = o.__ramp
  return result
}

// Only the typographic part of resolved options (so color etc. isn't re-applied).
function rampOpts(o) {
  var out = {}
  ;["fontFamily", "fontStyle", "fontSize", "lineHeight", "letterSpacing", "textCase", "bold", "italic"].forEach(function (k) { if (o[k] !== undefined) out[k] = o[k] })
  return out
}

// Apply resolved font options to all of a text target (empty text included).
async function styleWhole(t, o) {
  await loadAllFonts(t)
  var len = t.characters.length
  if (len === 0) {
    if (hasFontChange(o)) t.fontName = await loadFont(resolveFont(t.fontName, o))
    if (typeof o.fontSize === "number") t.fontSize = o.fontSize
    return
  }
  await styleRange(t, 0, len, o)
}
