function viewportCenter() {
  try {
    return figma.viewport.center
  } catch (error) {
    return { x: 0, y: 0 }
  }
}

function viewportBounds() {
  try {
    var v = figma.viewport.bounds
    return { x: Math.round(v.x), y: Math.round(v.y), width: Math.round(v.width), height: Math.round(v.height) }
  } catch (error) {
    return undefined
  }
}

// Top-left of empty space to the right of everything on the page.
function freeSpot() {
  var kids = activePage().children
  if (kids.length === 0) {
    var c = viewportCenter()
    return { x: Math.round(c.x - 200), y: Math.round(c.y - 200) }
  }
  var right = -Infinity
  var top = Infinity
  for (var i = 0; i < kids.length; i++) {
    right = Math.max(right, kids[i].x + kids[i].width)
    top = Math.min(top, kids[i].y)
  }
  return { x: Math.round(right + 160), y: Math.round(top) }
}

// Grow a section so it holds all its children with padding.
function fitSection(section) {
  var maxRight = 0
  var maxBottom = 0
  for (var i = 0; i < section.children.length; i++) {
    var c = section.children[i]
    maxRight = Math.max(maxRight, c.x + c.width)
    maxBottom = Math.max(maxBottom, c.y + c.height)
  }
  var w = Math.max(section.width, maxRight + PAD)
  var hgt = Math.max(section.height, maxBottom + PAD)
  if (w !== section.width || hgt !== section.height) section.resizeWithoutConstraints(w, hgt)
}

// Shrink or grow a section to exactly its contents plus padding, keeping
// every child where it is on the page.
function fitSectionTight(section, pad, headerGap) {
  var kids = section.children
  if (kids.length === 0) return
  var p = typeof pad === "number" ? pad : PAD
  var minX = Infinity
  var minY = Infinity
  var maxX = -Infinity
  var maxY = -Infinity
  for (var i = 0; i < kids.length; i++) {
    minX = Math.min(minX, kids[i].x)
    minY = Math.min(minY, kids[i].y)
    maxX = Math.max(maxX, kids[i].x + kids[i].width)
    maxY = Math.max(maxY, kids[i].y + kids[i].height)
  }
  var top = p + (typeof headerGap === "number" ? headerGap : 0)
  var dx = minX - p
  var dy = minY - top
  section.x += dx
  section.y += dy
  for (var k = 0; k < kids.length; k++) {
    kids[k].x -= dx
    kids[k].y -= dy
  }
  section.resizeWithoutConstraints(Math.max(1, maxX - minX + 2 * p), Math.max(1, maxY - minY + p + top))
}

// Place nodes left-to-right in rows using their real sizes (two-pass layout).
function layoutGrid(nodes, originX, originY, columns, gap) {
  var g = typeof gap === "number" ? gap : GAP
  var cols = Math.max(1, columns || Math.ceil(Math.sqrt(nodes.length)))
  var y = originY
  for (var r = 0; r * cols < nodes.length; r++) {
    var row = nodes.slice(r * cols, r * cols + cols)
    var x = originX
    var rowH = 0
    for (var i = 0; i < row.length; i++) {
      row[i].x = x
      row[i].y = y
      x += row[i].width + g
      rowH = Math.max(rowH, row[i].height)
    }
    y += rowH + g
  }
}

// Page-space bounds of a node.
function bbox(node) {
  var b = node.absoluteBoundingBox
  if (b) return b
  var t = node.absoluteTransform
  return { x: t[0][2], y: t[1][2], width: node.width, height: node.height }
}

function unionBox(nodes) {
  var minX = Infinity
  var minY = Infinity
  var maxX = -Infinity
  var maxY = -Infinity
  for (var i = 0; i < nodes.length; i++) {
    var b = bbox(nodes[i])
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

// Move a node so its page-space bounding box starts at (ax, ay).
function moveAbs(node, ax, ay) {
  var b = bbox(node)
  node.x += ax - b.x
  node.y += ay - b.y
}

// Rotate about the node's center (Figma's `rotation` pivots on the top-left).
function rotateAboutCenter(node, degrees) {
  var w = node.width
  var hh = node.height
  var t = node.relativeTransform
  var cx = t[0][2] + t[0][0] * w / 2 + t[0][1] * hh / 2
  var cy = t[1][2] + t[1][0] * w / 2 + t[1][1] * hh / 2
  node.rotation = degrees
  var n = node.relativeTransform
  node.x = cx - (n[0][0] * w / 2 + n[0][1] * hh / 2)
  node.y = cy - (n[1][0] * w / 2 + n[1][1] * hh / 2)
}

// Put a new node either in a section (section-local coordinates) or on the page.
async function place(node, input) {
  if (input.sectionId) {
    var section = await getSection(input.sectionId)
    section.appendChild(node)
    if (typeof input.x === "number" && typeof input.y === "number") {
      node.x = input.x
      node.y = input.y
    } else {
      // Below the section's current content.
      var bottom = PAD
      for (var i = 0; i < section.children.length; i++) {
        var c = section.children[i]
        if (c !== node) bottom = Math.max(bottom, c.y + c.height + GAP)
      }
      node.x = PAD
      node.y = bottom
    }
    fitSection(section)
    return
  }
  if (node.parent !== activePage()) activePage().appendChild(node)
  if (typeof input.x === "number" && typeof input.y === "number") {
    node.x = input.x
    node.y = input.y
  } else {
    var spot = freeSpot()
    node.x = spot.x
    node.y = spot.y
  }
}

function base64ToBytes(b64) {
  var clean = String(b64).replace(/^data:[^,]*,/, "").replace(/\s+/g, "")
  return figma.base64Decode(clean)
}
