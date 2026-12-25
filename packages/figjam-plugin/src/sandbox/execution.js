// ------------------------------------------------------------------ tools: batch and run_code

tool("batch",
  "Run several tool calls in order as ONE undo step. Returns each result. Stops at the first error unless stopOnError is false (earlier changes stay; there is no rollback). The batch's expect is checked once before any call (nothing runs on mismatch); each call may carry its own expect/clientId. The batch's expect or confirm covers destructive calls inside it.",
  {
    calls: arr(obj({ name: str(), input: { type: "object" } }), "Tool calls {name, input}."),
    stopOnError: bool("Default true."),
  }, ["calls"],
  async function (input, ctx) {
    var calls = input.calls
    var inner = { actor: ctx && ctx.actor, cancelled: ctx && ctx.cancelled, confirmed: Boolean((ctx && ctx.confirmed) || input.confirm === true || input.expect) }
    if (!Array.isArray(calls) || calls.length === 0) throw new Error("calls must be a non-empty list of {name, input}.")
    if (calls.length > 200) throw new Error("At most 200 calls per batch.")
    var stop = input.stopOnError !== false
    var results = []
    var failed = 0
    for (var i = 0; i < calls.length; i++) {
      var c = calls[i] || {}
      // A cancel ends the whole batch, whatever stopOnError says.
      if (ctx && ctx.cancelled && ctx.cancelled()) throw toolError("cancelled", "Cancelled after " + results.length + " of " + calls.length + " calls; the rest did not run.")
      try {
        if (c.name === "batch") throw new Error("batch can't be nested.")
        results.push({ name: c.name, ok: true, result: await runToolCall(c.name, c.input || {}, inner) })
      } catch (error) {
        failed++
        var bad = { name: c.name, ok: false, code: errorCode(error), error: errorText(error) }
        if (error.mismatches) bad.mismatches = error.mismatches
        results.push(bad)
        if (stop) break
      }
    }
    return { results: results, completed: results.length - failed, failed: failed, stopped: stop && failed > 0 && results.length < calls.length }
  })

// Make a run_code result JSON-safe: nodes become summaries, figma.mixed
// becomes "mixed", bytes become their length, cycles and depth are cut.
function jsonSafe(value, depth, seen) {
  if (value === null || value === undefined) return value === null ? null : undefined
  if (typeof value === "symbol") return value === figma.mixed ? "mixed" : String(value)
  if (typeof value === "function") return undefined
  if (typeof value !== "object") return typeof value === "number" && !isFinite(value) ? String(value) : value
  if (value instanceof Uint8Array) return { bytes: value.length }
  if (typeof value.id === "string" && typeof value.type === "string" && "removed" in value) {
    try {
      return value.type === "PAGE" ? { id: value.id, type: "PAGE", name: value.name } : describe(value)
    } catch (error) {
      return { id: value.id, type: value.type }
    }
  }
  if (depth > 8) return "[too deep]"
  if (seen.indexOf(value) >= 0) return "[circular]"
  seen.push(value)
  var out
  if (Array.isArray(value)) {
    out = value.slice(0, 1000).map(function (v) { return jsonSafe(v, depth + 1, seen) })
    if (value.length > 1000) out.push("[+" + (value.length - 1000) + " more]")
  } else {
    out = {}
    var keys = Object.keys(value)
    for (var i = 0; i < keys.length && i < 500; i++) {
      var v = jsonSafe(value[keys[i]], depth + 1, seen)
      if (v !== undefined) out[keys[i]] = v
    }
  }
  seen.pop()
  return out
}

var RUN_PARAMS = ["figma", "tools", "helpers", "console"]

// run_code gets its own copy of the tools, and every call goes through
// runToolCall like any other: expect/confirm checks, page targeting, clientId
// and change attribution under run_code's actor. Passing the raw `tools` map
// would let code skip all of that while looking like it used the guarded tools.
// Each call is checked on its own (run_code's own confirm doesn't carry over),
// and run_code and batch can't be called from inside it.
var NOT_FROM_RUN_CODE = { run_code: true, batch: true }

function guardedTools(ctx) {
  var actor = ctx && ctx.actor
  var out = {}
  Object.keys(tools).forEach(function (name) {
    out[name] = function (input) {
      if (NOT_FROM_RUN_CODE[name]) return Promise.reject(new Error(name + " can't be called from run_code."))
      return runToolCall(name, input || {}, { actor: actor })
    }
  })
  return Object.freeze(out)
}

// Compile `code` as the body of an async function, trying each mechanism the
// sandbox might allow.
function compileAsync(code) {
  var errors = []
  var syntax
  try {
    var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
    return { fn: AsyncFunction.apply(null, RUN_PARAMS.concat([code])), via: "AsyncFunction" }
  } catch (error) {
    if (error && error.name === "SyntaxError") syntax = error
    errors.push("AsyncFunction: " + errorText(error))
  }
  var wrapped = "(async function (" + RUN_PARAMS.join(", ") + ") {\n" + code + "\n})"
  try {
    return { fn: (0, eval)(wrapped), via: "eval" }
  } catch (error) {
    if (error && error.name === "SyntaxError") syntax = error
    errors.push("eval: " + errorText(error))
  }
  try {
    return { fn: new Function("return " + wrapped)(), via: "Function" }
  } catch (error) {
    if (error && error.name === "SyntaxError") syntax = error
    errors.push("Function: " + errorText(error))
  }
  if (syntax) throw new Error("Syntax error in code: " + errorText(syntax))
  throw new Error("This sandbox won't compile code at runtime (" + errors.join("; ") + ").")
}

tool("run_code",
  "Escape hatch: run async Figma Plugin API JavaScript in the plugin sandbox and return its JSON-safe result. The code is a function body: use await and `return`. In scope: figma, tools (call any tool: await tools.get_board({})), helpers (describe, detail, getNode, loadTextFont, solid, hex, palettes), console (log lines are returned). Only works when the user ticked \"Allow run_code\" in the panel.",
  {
    code: str("Function body, e.g. const n = await figma.getNodeByIdAsync(\"1:2\"); return n.name"),
    timeoutMs: int("Default 30000, max 110000."),
  }, ["code"],
  async function (input, ctx) {
    var settings = await loadSettings()
    if (!settings.allowRunCode) throw new Error("run_code is off. The user can turn it on with \"Allow run_code\" in the panel's settings.")
    var compiled = compileAsync(String(input.code || ""))
    var logs = []
    function line(args) {
      var parts = []
      for (var i = 0; i < args.length; i++) {
        var a = args[i]
        parts.push(typeof a === "string" ? a : JSON.stringify(jsonSafe(a, 0, [])))
      }
      if (logs.length < 200) logs.push(parts.join(" ").slice(0, 2000))
    }
    var sandboxConsole = {
      log: function () { line(arguments) },
      info: function () { line(arguments) },
      warn: function () { line(arguments) },
      error: function () { line(arguments) },
    }
    var timeout = Math.min(Math.max(Number(input.timeoutMs) || 30000, 100), 110000)
    var timer
    var result = await Promise.race([
      compiled.fn(figma, guardedTools(ctx), helpers, sandboxConsole),
      new Promise(function (resolve, reject) {
        timer = setTimeout(function () { reject(new Error("run_code timed out after " + timeout + " ms (it may still be running).")) }, timeout)
      }),
    ]).then(function (v) { clearTimeout(timer); return v }, function (e) { clearTimeout(timer); throw e })
    var safe = jsonSafe(result, 0, [])
    var text = JSON.stringify(safe === undefined ? null : safe)
    if (text && text.length > 500000) safe = { truncated: true, preview: text.slice(0, 500000) }
    return { result: safe === undefined ? null : safe, logs: logs, via: compiled.via }
  })

var helpers = {
  describe: describe,
  detail: detail,
  getNode: getNode,
  loadTextFont: loadTextFont,
  loadAllFonts: loadAllFonts,
  solid: solid,
  hex: hex,
  bbox: bbox,
  moveAbs: moveAbs,
  palettes: { STICKY: STICKY, SECTION: SECTION, CONNECTOR: CONNECTOR, SHAPE: SHAPE, LABEL: LABEL, TABLE: TABLE },
}
