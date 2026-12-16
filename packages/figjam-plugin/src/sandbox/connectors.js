var MAGNETS = ["AUTO", "TOP", "BOTTOM", "LEFT", "RIGHT", "CENTER", "NONE"]

function magnet(value) {
  return oneOf(MAGNETS, value || "AUTO", "magnet")
}

// An endpoint attached to a node side, or a fixed point on the page.
async function endpoint(id, point, side) {
  if (point && typeof point.x === "number" && typeof point.y === "number") return { position: { x: point.x, y: point.y } }
  if (!id) throw new Error("Each end needs a node id or a point {x, y}.")
  var node = await getNode(id)
  return { endpointNodeId: node.id, magnet: magnet(side) }
}

// The new value for one end of an existing connector: a new node or point
// wins; a magnet alone re-sides the current node. Free ends stay free.
async function changeEnd(current, id, point, side) {
  if (point && typeof point.x === "number") return endpoint(undefined, point)
  if (id) return endpoint(id, undefined, side || (!isFloating(current) && current.magnet) || "AUTO")
  if (isFloating(current)) {
    if (side) throw new Error("That end of the connector isn't attached to a node; pass fromId/toId with the magnet.")
    return { position: current.position }
  }
  return endpoint(current.endpointNodeId, undefined, side)
}

var LINE_TYPES = ["ELBOWED", "STRAIGHT", "CURVED"]

// Straight connectors only accept CENTER/NONE magnets; map side magnets to
// CENTER so a straight line still attaches (it points at the node's center).
function forStraight(end) {
  if (end && end.endpointNodeId && end.magnet && end.magnet !== "CENTER" && end.magnet !== "NONE") {
    return { endpointNodeId: end.endpointNodeId, magnet: "CENTER" }
  }
  return end
}

function applyConnectorStyle(connector, input) {
  if (input.lineType) connector.connectorLineType = oneOf(["ELBOWED", "STRAIGHT", "CURVED"], input.lineType, "lineType")
  if (typeof input.arrow === "boolean") connector.connectorEndStrokeCap = input.arrow ? "ARROW_LINES" : "NONE"
  if (input.startCap) connector.connectorStartStrokeCap = oneOf(CAPS, input.startCap, "cap")
  if (input.endCap) connector.connectorEndStrokeCap = oneOf(CAPS, input.endCap, "cap")
  if (input.color) connector.strokes = [solid(input.color, CONNECTOR)]
  if (input.stroke) connector.strokes = [solid(input.stroke, CONNECTOR)]
  if (typeof input.strokeWeight === "number") connector.strokeWeight = input.strokeWeight
  if (Array.isArray(input.dashPattern)) connector.dashPattern = input.dashPattern
}

// ---- connector routing (pure helpers; boxes are {x, y, width, height})

// Pick facing sides from two boxes. The axis with the larger clear gap wins;
// if the boxes overlap on one axis, route along the other; if they overlap on
// both, the larger center offset decides.
function pickMagnets(a, b) {
  var acx = a.x + a.width / 2
  var acy = a.y + a.height / 2
  var bcx = b.x + b.width / 2
  var bcy = b.y + b.height / 2
  var gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  var gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  var horizontal
  if (gapX >= 0 && gapY < 0) horizontal = true
  else if (gapY >= 0 && gapX < 0) horizontal = false
  else if (gapX >= 0 && gapY >= 0) horizontal = gapX >= gapY
  else horizontal = Math.abs(bcx - acx) >= Math.abs(bcy - acy)
  if (horizontal) {
    var right = bcx >= acx
    return { start: right ? "RIGHT" : "LEFT", end: right ? "LEFT" : "RIGHT", axis: "x", aligned: Math.abs(acy - bcy) <= 4 }
  }
  var down = bcy >= acy
  return { start: down ? "BOTTOM" : "TOP", end: down ? "TOP" : "BOTTOM", axis: "y", aligned: Math.abs(acx - bcx) <= 4 }
}

function facing(s, e) {
  return (s === "RIGHT" && e === "LEFT") || (s === "LEFT" && e === "RIGHT") || (s === "TOP" && e === "BOTTOM") || (s === "BOTTOM" && e === "TOP")
}

// Resolve one connection spec into endpoints + line type.
async function routeConnection(c) {
  var start = await endpoint(c.fromId || c.from, c.fromPoint, c.startMagnet)
  var end = await endpoint(c.toId || c.to, c.toPoint, c.endMagnet)
  var picked
  if (start.endpointNodeId && end.endpointNodeId && (!c.startMagnet || !c.endMagnet)) {
    picked = pickMagnets(bbox(await getNode(start.endpointNodeId)), bbox(await getNode(end.endpointNodeId)))
    if (!c.startMagnet) start.magnet = picked.start
    if (!c.endMagnet) end.magnet = picked.end
  }
  var lineType
  if (c.lineType) lineType = oneOf(LINE_TYPES, c.lineType, "lineType")
  else if (picked && picked.aligned && facing(start.magnet, end.magnet)) lineType = "STRAIGHT"
  else lineType = "ELBOWED"
  return { start: start, end: end, lineType: lineType }
}

async function makeConnector(c, shared) {
  var spec = {}
  var k
  for (k in shared) if (k !== "connections") spec[k] = shared[k]
  for (k in c) spec[k] = c[k]
  var r = await routeConnection(spec)
  var connector = figma.createConnector()
  if (connector.parent !== activePage()) activePage().appendChild(connector)
  // Set the line type before the ends: a new connector starts STRAIGHT,
  // which rejects side magnets (TOP/BOTTOM/LEFT/RIGHT).
  connector.connectorLineType = r.lineType
  connector.connectorStart = r.lineType === "STRAIGHT" ? forStraight(r.start) : r.start
  connector.connectorEnd = r.lineType === "STRAIGHT" ? forStraight(r.end) : r.end
  connector.connectorStartStrokeCap = "NONE"
  connector.connectorEndStrokeCap = spec.arrow === false ? "NONE" : "ARROW_LINES"
  connector.strokes = [solid(spec.color || "gray", CONNECTOR)]
  applyConnectorStyle(connector, { startCap: spec.startCap, endCap: spec.endCap, strokeWeight: spec.strokeWeight, dashPattern: spec.dashPattern })
  var label = spec.label !== undefined ? spec.label : spec.text
  if (label) {
    await loadTextFont(connector.text)
    connector.text.characters = String(label)
  }
  return connector
}

var CONNECTOR_PROPS = {
  fromId: str(),
  toId: str(),
  startMagnet: str(MAGNET_DESC + " Omit to auto-pick the facing side from the nodes' positions."),
  endMagnet: str(MAGNET_DESC + " Omit to auto-pick."),
  fromPoint: obj(POINT, "Start at this page point {x, y} instead of a node."),
  toPoint: obj(POINT, "End at this page point {x, y} instead of a node."),
  label: str("Text on the connector (e.g. \"yes\", \"no\", \"calls\"). Alias: text."),
  text: str("Same as label."),
  lineType: str("ELBOWED, STRAIGHT or CURVED. Default: STRAIGHT when the auto-picked sides face each other and are aligned within 4px, else ELBOWED."),
  color: str("Connector color name (default gray) or hex."),
  arrow: bool("Arrowhead at the end (default true). Shorthand for endCap ARROW_LINES/NONE."),
  startCap: str("Start cap: " + CAP_DESC),
  endCap: str("End cap (overrides arrow): " + CAP_DESC),
  strokeWeight: num(),
  dashPattern: arr(num(), "e.g. [10, 6] for dashed; [] for solid."),
}
var CONNECTION_ITEM = {
  from: str("Start node id (alias fromId)."),
  to: str("End node id (alias toId)."),
  label: str(),
  startMagnet: str(),
  endMagnet: str(),
  lineType: str(),
  color: str(),
  arrow: bool(),
  dashPattern: arr(num()),
}
var CONNECT_PROPS = {}
Object.keys(CONNECTOR_PROPS).forEach(function (k) { CONNECT_PROPS[k] = CONNECTOR_PROPS[k] })
CONNECT_PROPS.connections = arr(obj(CONNECTION_ITEM), "Many connectors in one call: [{from, to, label?, ...}]. Top-level style fields are the defaults for each.")

tool("connect",
  "Draw connectors (arrows) between nodes, or between fixed page points. For flows and diagrams: lay shapes out on a grid with clear gaps, then connect them, ideally all edges in one call via connections [{from, to, label}]. Routing: with magnets omitted, sides are picked from the two nodes' bounding boxes along the dominant axis (side by side → RIGHT→LEFT, stacked → BOTTOM→TOP; if the boxes overlap on one axis the other is used). Line type defaults to ELBOWED (clean right angles), or STRAIGHT when the facing sides are aligned; pass CURVED for organic maps. Label edges (\"yes\"/\"no\", verbs). Waypoints/bends can't be set through the API, so lay nodes out to avoid crossings.",
  CONNECT_PROPS, [],
  async function (input) {
    if (Array.isArray(input.connections) && input.connections.length) {
      if (input.connections.length > 100) throw new Error("At most 100 connections per call.")
      var made = []
      for (var i = 0; i < input.connections.length; i++) made.push(describe(await makeConnector(input.connections[i] || {}, input)))
      return { created: made }
    }
    return describe(await makeConnector({}, input))
  })
