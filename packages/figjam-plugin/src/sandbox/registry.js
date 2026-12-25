// ------------------------------------------------------------------ tool registry
//
// tool(name, description, properties, required, fn, options)
// options.readOnly: the tool doesn't change the document (no undo step).

var tools = {}
var toolSpecs = []
var toolMeta = {}

// Tools that change or remove existing content (see guardDestructive).
var DESTRUCTIVE = { delete_nodes: true, ungroup: true, rename_page: true, run_code: true, convert_node: true, unlock_all: true }
var CLIENT_ID_KEY = "maximal.clientId"
// Tools about the user's own view/selection or the page list: no page targeting.
var NO_PAGE_TARGET = { get_selection: true, select: true, focus: true, switch_page: true, create_page: true, list_pages: true, batch: true,
  // Comments belong to the file, not a page.
  get_comments: true, add_comment: true, react_to_comment: true }

// ------------------------------------------------------------------ page targeting
//
// A call with pageId/pageName acts on that page without switching the user's
// view: TARGET_PAGE is set for the call and activePage() returns it. Targeted
// calls take the page lock exclusively (one at a time, no other call in flight);
// untargeted calls share it, so TARGET_PAGE never leaks into an interleaved call.
var TARGET_PAGE = null
function activePage() { return TARGET_PAGE || figma.currentPage }

var PAGE_LOCK_TIMEOUT_MS = 20000
var pageLock = { readers: 0, writer: false, waiting: [] }
function pageLockPump() {
  while (pageLock.waiting.length && !pageLock.writer) {
    var next = pageLock.waiting[0]
    if (next.exclusive) {
      if (pageLock.readers) return
      pageLock.writer = true
    } else pageLock.readers++
    pageLock.waiting.shift()
    clearTimeout(next.timer)
    next.resolve()
  }
}
function withPageLock(exclusive, fn) {
  return new Promise(function (resolve, reject) {
    var waiter = { exclusive: exclusive, resolve: resolve }
    // Expire only waiters. A running tool owns TARGET_PAGE until it settles.
    waiter.timer = setTimeout(function () {
      var i = pageLock.waiting.indexOf(waiter)
      if (i < 0) return
      pageLock.waiting.splice(i, 1)
      reject(toolError("timeout", "Timed out waiting for the page lock."))
      pageLockPump()
    }, PAGE_LOCK_TIMEOUT_MS)
    pageLock.waiting.push(waiter)
    pageLockPump()
  }).then(async function () {
    try {
      return await fn()
    } finally {
      if (exclusive) pageLock.writer = false
      else pageLock.readers--
      pageLockPump()
    }
  })
}

function wantsPage(name, input) {
  if (!isPlainObject(input)) return false
  if (name === "batch") return Array.isArray(input.calls) && input.calls.some(function (c) { return c && wantsPage(c.name, c.input) })
  return Boolean(tools[name] && !toolMeta[name].ownsPage && (input.pageId || input.pageName))
}

async function resolveTargetPage(input) {
  var page = null
  if (input.pageId) {
    page = await figma.getNodeByIdAsync(String(input.pageId))
    if (!page || page.type !== "PAGE") throw toolError("not_found", "No page with id " + input.pageId + ".")
  } else {
    var name = String(input.pageName)
    page = figma.root.children.filter(function (p) { return p.name === name })[0]
    if (!page) throw toolError("not_found", "No page named \"" + name + "\". Pages: " + figma.root.children.map(function (p) { return p.name + " (" + p.id + ")" }).join(", "))
  }
  if (page !== figma.currentPage) await page.loadAsync()
  return page
}

// figma.createX() appends to figma.currentPage: move what a targeted call
// left there (new top-level nodes) onto the target page, same position.
function adoptStrays(host, before, page) {
  var kids = host.children.slice()
  for (var i = 0; i < kids.length; i++) if (!before[kids[i].id]) page.appendChild(kids[i])
}

var EXPECT_SCHEMA = {
  type: "object",
  description: "Preconditions, checked before anything changes; on mismatch nothing changes and the result is {ok: false, code: \"precondition_failed\", mismatches}. Pass pageId (the page you read), revs {nodeId: rev} for the nodes you change (revs come from your last read), names {nodeId: name} (pages too), absent [ids] that must not exist, fileKey/boardId to pin the file.",
  properties: {
    fileKey: str(), boardId: str(), pageId: str(),
    revs: { type: "object", description: "{nodeId: rev} from your last read." },
    names: { type: "object", description: "{nodeId: name}." },
    absent: arr(str(), "Ids that must not exist."),
  },
}

var PAGE_TARGET_DESC = "Act on this page without switching the user's view"
function tool(name, description, properties, required, fn, options) {
  properties = Object.assign({}, properties)
  options = Object.assign({}, options)
  // Tools with their own pageId/pageName (move_to, rename_page, readers with a
  // page option) keep that meaning; every other tool gets central page targeting.
  if (properties.pageId || properties.pageName) options.ownsPage = true
  else if (!NO_PAGE_TARGET[name]) {
    properties.pageId = str(PAGE_TARGET_DESC + " (page id from list_pages or a result's target.pageId).")
    properties.pageName = str(PAGE_TARGET_DESC + " (exact page name; alternative to pageId).")
  }
  if (!(options && options.readOnly)) {
    properties.expect = EXPECT_SCHEMA
    if (DESTRUCTIVE[name] || name === "edit_table" || name === "move_to") properties.confirm = bool("Required (or expect) for remote agents: the user explicitly asked for this.")
    if (isCreateTool(name)) properties.clientId = str("Your idempotency key: a retry with the same clientId returns the node(s) already made (changed: false) instead of duplicating.")
  }
  var schema = { type: "object", properties: properties }
  if (required && required.length) schema.required = required
  toolSpecs.push({ name: name, description: description, input_schema: schema })
  tools[name] = fn
  toolMeta[name] = options
}

// Schema shorthands.
function str(description) { return description ? { type: "string", description: description } : { type: "string" } }
function num(description) { return description ? { type: "number", description: description } : { type: "number" } }
function int(description) { return description ? { type: "integer", description: description } : { type: "integer" } }
function bool(description) { return description ? { type: "boolean", description: description } : { type: "boolean" } }
function arr(items, description) {
  var o = { type: "array", items: items }
  if (description) o.description = description
  return o
}
function obj(properties, description) {
  var o = { type: "object", properties: properties }
  if (description) o.description = description
  return o
}
var POINT = { x: num(), y: num() }
var IDS = arr(str(), "Node ids.")
var X = num("Page x, or section-relative x with sectionId.")
var Y = num("Page y, or section-relative y with sectionId.")
var SECTION_ID = str("Put it in this section (x/y then section-relative; omitted x/y = below existing content).")
var MAGNET_DESC = "AUTO (default), TOP, BOTTOM, LEFT, RIGHT, CENTER or NONE."
var CAPS = ["NONE", "ARROW_LINES", "ARROW_EQUILATERAL", "TRIANGLE_FILLED", "DIAMOND_FILLED", "CIRCLE_FILLED", "ERD_ZERO_OR_ONE", "ERD_EXACTLY_ONE", "ERD_ZERO_OR_MORE", "ERD_ONE_OR_MORE", "ERD_ONE", "ERD_MANY"]
var CAP_DESC = CAPS.join(", ") + "."
var SHAPES = ["SQUARE", "ELLIPSE", "ROUNDED_RECTANGLE", "DIAMOND", "TRIANGLE_UP", "TRIANGLE_DOWN", "PARALLELOGRAM_RIGHT", "PARALLELOGRAM_LEFT", "ENG_DATABASE", "ENG_QUEUE", "ENG_FILE", "ENG_FOLDER", "TRAPEZOID", "PREDEFINED_PROCESS", "SHIELD", "DOCUMENT_SINGLE", "DOCUMENT_MULTIPLE", "MANUAL_INPUT", "HEXAGON", "CHEVRON", "PENTAGON", "OCTAGON", "STAR", "PLUS", "ARROW_LEFT", "ARROW_RIGHT", "SUMMING_JUNCTION", "OR", "SPEECH_BUBBLE", "INTERNAL_STORAGE"]
var LANGUAGES = ["TYPESCRIPT", "JAVASCRIPT", "PYTHON", "GO", "RUST", "RUBY", "CSS", "HTML", "JSON", "GRAPHQL", "SQL", "SWIFT", "KOTLIN", "CPP", "BASH", "DART", "PLAINTEXT"]

function oneOf(list, value, what) {
  var v = String(value).toUpperCase()
  if (list.indexOf(v) < 0) throw new Error("Unknown " + what + " \"" + value + "\". Use one of: " + list.join(", "))
  return v
}

// Text styling options shared by style_text and its ranges.
var TEXT_STYLE_PROPS = {
  textStyle: TEXT_STYLE,
  fontSize: FONT_SIZE,
  fontFamily: FONT_FAMILY,
  fontStyle: str("Exact style name, e.g. Regular, Medium, Bold, Bold Italic. Overrides bold/italic."),
  bold: bool(),
  italic: bool(),
  color: str("Hex like #1E1E1E."),
  underline: bool(),
  strikethrough: bool(),
  url: str("Make the text a link to this URL (empty string removes the link)."),
}
