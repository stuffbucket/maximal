// ------------------------------------------------------------------ version

function fnv1a(s) {
  var hash = 0x811c9dc5
  for (var i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return ("0000000" + hash.toString(16)).slice(-8)
}

// A short build id that changes whenever ui.html, a tool schema or a tool's
// code changes, even if PLUGIN_VERSION wasn't bumped.
var BUILD = (function () {
  var sources = ""
  Object.keys(tools).forEach(function (k) {
    try {
      sources += String(tools[k])
    } catch (error) {
      // Function source unavailable in this sandbox; the schemas still count.
    }
  })
  return fnv1a(String(__html__)).slice(0, 4) + fnv1a(JSON.stringify(toolSpecs) + sources).slice(0, 4)
})()

function versionInfo() {
  return { version: PLUGIN_VERSION, build: BUILD, loadedAt: LOADED_AT }
}
