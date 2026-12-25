// Maximal Agent (dev) — FigJam side.
//
// Runs in Figma's plugin sandbox. The panel (ui.html) runs the agent loop and
// asks this file to run one tool at a time; each tool call is one undo step.
// Every tool's schema lives next to its implementation (see `tool(...)`) and
// is sent to the panel on init, so the panel's agent and the bridge use the
// same list.
//
// Written without optional chaining, nullish coalescing, object spread or
// arrow functions to stay within what the plugin sandbox is known to accept.

// Bump the patch for every change (see README → Versions).
var PLUGIN_VERSION = "0.10.0"
var LOADED_AT = new Date().toISOString()
var SETTINGS_KEY = "maximal-agent-settings"
var loadedSettings = {}
var settingsLoadProblem

function clamp(value, min, max, fallback) {
  var number = Number(value)
  if (!isFinite(number)) number = fallback
  return Math.min(Math.max(number, min), max)
}

async function loadSettings() {
  return (await figma.clientStorage.getAsync(SETTINGS_KEY)) || {}
}

// The instance name ("giddy-otter") identifies this plugin run to the bridge
// and is shown in Figma's window title. Figma only takes the title at
// showUI, so it's chosen here and handed to the panel on its <html> tag.
var MOODS = ["giddy", "calm", "brave", "sleepy", "curious", "jolly", "grumpy", "proud", "shy", "eager",
  "happy", "merry", "bold", "keen", "zany", "witty", "cheery", "plucky", "sunny", "chill",
  "dreamy", "fierce", "gentle", "glad", "hasty", "humble", "jaunty", "kind", "lively", "lucky",
  "mellow", "nimble", "perky", "quiet", "silly", "snappy", "spry", "upbeat", "wise", "zesty"]
var ANIMALS = ["otter", "lynx", "heron", "panda", "gecko", "moose", "koala", "falcon", "badger", "bison",
  "crane", "dingo", "eagle", "ferret", "gibbon", "hare", "ibis", "jackal", "kiwi", "lemur",
  "marten", "newt", "ocelot", "puffin", "quail", "raven", "seal", "tapir", "urchin", "vole",
  "walrus", "yak", "zebra", "beaver", "camel", "dove", "egret", "fox", "goose", "llama"]
function pickOne(list) {
  return list[Math.floor(Math.random() * list.length)]
}
var INSTANCE_NAME = pickOne(MOODS) + "-" + pickOne(ANIMALS)

// Current window size in UI pixels (Figma has no getter for it).
var uiSize = { width: 400, height: 640 }
// Figma's own title bar above the panel, in UI pixels (approximate).
var TITLE_BAR = 40
var SCREEN_MARGIN = 8

function showPlugin(settings) {
  var savedWindow = settings && settings.window ? settings.window : {}
  var compact = savedWindow.mode === "compact"
  var width = compact ? 300 : clamp(savedWindow.width, 320, 1400, 400)
  var height = compact ? 48 : clamp(savedWindow.height, 360, 1200, 640)
  uiSize = { width: width, height: height }
  var html = String(__html__).replace("<html", '<html data-session="' + INSTANCE_NAME + '"')
  figma.showUI(html, { width: width, height: height, themeColors: true, title: "Agent · " + INSTANCE_NAME })
}

// Resize the window. With `anchor`, switching between the bar and the full
// panel grows away from the nearest screen edge: a bar in the bottom half
// keeps its bottom edge and opens upward, one in the right half keeps its
// right edge and opens leftward. The result is then kept inside the visible
// canvas, so it never opens off screen. Collapsing goes back to where the bar
// was, unless the panel was moved while it was open.
var anchorMemory = null // { bar: position before opening, open: position after }

function samePosition(a, b, zoom) {
  return Math.abs(a.x - b.x) <= 2 / zoom && Math.abs(a.y - b.y) <= 2 / zoom
}

function resizeUI(width, height, anchor) {
  var prev = uiSize
  figma.ui.resize(width, height)
  uiSize = { width: width, height: height }
  if (!anchor) return
  try {
    var pos = figma.ui.getPosition().canvasSpace
    var view = figma.viewport.bounds
    var zoom = figma.viewport.zoom
    var growing = width * height > prev.width * prev.height
    if (!growing && anchorMemory && samePosition(pos, anchorMemory.open, zoom)) {
      var bar = anchorMemory.bar
      anchorMemory = null
      if (!samePosition(pos, bar, zoom)) figma.ui.reposition(bar.x, bar.y)
      return
    }
    anchorMemory = null
    var prevW = prev.width / zoom
    var prevH = (prev.height + TITLE_BAR) / zoom
    var nextW = width / zoom
    var nextH = (height + TITLE_BAR) / zoom
    var margin = SCREEN_MARGIN / zoom
    var x = pos.x
    var y = pos.y
    if (y + prevH / 2 > view.y + view.height / 2) y += prevH - nextH
    if (x + prevW / 2 > view.x + view.width / 2) x += prevW - nextW
    // Fit inside the view; if it can't fit, keep the top-left (title bar) visible.
    x = Math.max(Math.min(x, view.x + view.width - nextW - margin), view.x + margin)
    y = Math.max(Math.min(y, view.y + view.height - nextH - margin), view.y + margin)
    if (!samePosition({ x: x, y: y }, pos, zoom)) figma.ui.reposition(x, y)
    if (growing) anchorMemory = { bar: { x: pos.x, y: pos.y }, open: { x: x, y: y } }
  } catch (error) {
    // Position APIs unavailable: the resize above still happened.
  }
}

var startupReady = loadSettings().then(function (settings) {
  loadedSettings = settings
  showPlugin(settings)
}, function (error) {
  settingsLoadProblem = "Couldn't read saved settings: " + String((error && error.message) || error)
  showPlugin({})
})
