;(function structureDomain() {
  tool("delete_nodes", "Delete nodes by id. Only when the user asked for it.", { ids: IDS }, ["ids"],
    async function (input) {
      var ids = Array.isArray(input.ids) ? input.ids : []
      var deleted = []
      for (var i = 0; i < ids.length; i++) {
        var node = await getNode(ids[i])
        node.remove()
        deleted.push(String(ids[i]))
      }
      return { deleted: deleted }
    })

  tool("duplicate",
    "Duplicate nodes (keeps them in the same section/group). Copies are offset by dx/dy (default: to the right of the set). Connectors whose two ends are both duplicated are re-attached to the copies.",
    { ids: IDS, dx: num(), dy: num() }, ["ids"],
    async function (input) {
      var nodes = await getNodes(input.ids, 100)
      var box = unionBox(nodes)
      var dx = typeof input.dx === "number" ? input.dx : box.width + GAP
      var dy = typeof input.dy === "number" ? input.dy : 0
      var map = {}
      var copies = []
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i]
        var b = bbox(n)
        var copy = n.clone()
        var parent = n.parent
        if (copy.parent !== parent) parent.insertChild(parent.children.indexOf(n) + 1, copy)
        if (copy.type !== "CONNECTOR") moveAbs(copy, b.x + dx, b.y + dy)
        map[n.id] = copy.id
        copies.push(copy)
      }
      // A copied connector: ends on copied nodes follow the copies, free ends
      // move with the offset, ends on other nodes stay put.
      function copyEnd(ep) {
        if (!ep) return ep
        if (isFloating(ep)) return ep.position ? { position: { x: ep.position.x + dx, y: ep.position.y + dy } } : ep
        if (map[ep.endpointNodeId]) return { endpointNodeId: map[ep.endpointNodeId], magnet: ep.magnet || "AUTO" }
        return ep
      }
      for (var k = 0; k < copies.length; k++) {
        var c = copies[k]
        if (c.type !== "CONNECTOR") continue
        c.connectorStart = copyEnd(c.connectorStart)
        c.connectorEnd = copyEnd(c.connectorEnd)
      }
      return { created: copies.map(describe), idMap: map }
    })

  tool("group", "Group nodes (they must share a parent). Returns the group.", { ids: IDS, name: str() }, ["ids"],
    async function (input) {
      var nodes = await getNodes(input.ids, 200)
      var parent = nodes[0].parent
      for (var i = 1; i < nodes.length; i++) {
        if (nodes[i].parent !== parent) throw new Error("All nodes must share one parent; use move_to first.")
      }
      var g = figma.group(nodes, parent)
      if (input.name) g.name = String(input.name)
      return describe(g)
    })

  tool("ungroup", "Ungroup a group, or remove a section and keep its contents (children move to the section's parent at the same board position, then the section is deleted). Returns the former children.", { id: str() }, ["id"],
    async function (input) {
      var g = await getNode(input.id)
      if (g.type === "SECTION") return { children: removeSectionKeepContents(g).map(describe), removed: g.id }
      if (g.type !== "GROUP") throw new Error("Node " + input.id + " is a " + g.type + ", not a GROUP or SECTION.")
      return { children: figma.ungroup(g).map(describe) }
    })

  function removeSectionKeepContents(section) {
    var parent = section.parent
    var idx = parent.children.indexOf(section) + 1
    var kids = section.children.slice()
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i]
      var before = k.absoluteTransform
      parent.insertChild(idx++, k)
      var after = k.absoluteTransform
      k.x += before[0][2] - after[0][2]
      k.y += before[1][2] - after[1][2]
    }
    section.remove()
    return kids
  }

  tool("move_to",
    "Move nodes into a section or group, back onto the page (parentId \"page\"), or to another page (pageId or pageName: FigJam's Move to page; top level there, same board position). Moving to another page needs expect or confirm from remote agents. Connectors whose ends move to another page are reported in connectorsLeft (they stay on the old page).",
    {
      ids: IDS,
      parentId: str("Section or group id, or \"page\"."),
      pageId: str("Move to this page (Move to page)."),
      pageName: str("Or the target page's exact name."),
      keepPosition: bool("Keep page position (default true). False: use x/y relative to the new parent."),
      x: num(),
      y: num(),
    }, ["ids"],
    async function (input) {
      var nodes = await getNodes(input.ids, 200)
      if (input.pageId || input.pageName) return moveToPage(nodes, await getPage({ id: input.pageId, name: input.pageName }))
      if (!input.parentId) throw toolError("bad_input", "Pass parentId (section, group or \"page\"), or pageId/pageName to move to another page.")
      var parent
      if (input.parentId === "page" || input.parentId === activePage().id) parent = activePage()
      else {
        parent = await getNode(input.parentId)
        if (parent.type !== "SECTION" && parent.type !== "GROUP") throw new Error("Can only move into a SECTION, GROUP or the page, not a " + parent.type + ".")
      }
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i]
        var b = bbox(n)
        parent.appendChild(n)
        if (input.keepPosition === false) {
          if (typeof input.x === "number") n.x = input.x
          if (typeof input.y === "number") n.y = input.y
        } else moveAbs(n, b.x, b.y)
      }
      if (parent.type === "SECTION") fitSection(parent)
      return { moved: nodes.map(describe) }
    })

  async function moveToPage(nodes, page) {
    await page.loadAsync()
    var moved = []
    var unchanged = []
    var from = {}
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i]
      var src = pageOf(n)
      if (src === page && n.parent === page) {
        unchanged.push(n.id)
        continue
      }
      if (src) from[src.id] = src
      var b = bbox(n)
      var oldParent = n.parent
      page.appendChild(n)
      moveAbs(n, b.x, b.y)
      if (oldParent && oldParent.type === "SECTION") fitSection(oldParent)
      moved.push(n)
    }
    var ids = {}
    moved.forEach(function (n) { ids[n.id] = true })
    var left = []
    Object.keys(from).forEach(function (pid) {
      if (from[pid] === page) return
      from[pid].findAllWithCriteria({ types: ["CONNECTOR"] }).forEach(function (c) {
        var a = c.connectorStart && c.connectorStart.endpointNodeId
        var z = c.connectorEnd && c.connectorEnd.endpointNodeId
        if (!ids[c.id] && (ids[a] || ids[z])) left.push(c.id)
      })
    })
    var out = { page: { id: page.id, name: page.name }, moved: moved.map(describe), changed: moved.length > 0 }
    if (unchanged.length) out.alreadyThere = unchanged
    if (left.length) out.connectorsLeft = left
    return out
  }

  tool("unlock_all",
    "FigJam's Unlock all objects: unlock every locked node on a page (default the current page) or inside one section (the section too). Returns the ids it unlocked (empty + changed: false when nothing was locked). Remote agents pass expect or confirm.",
    { pageId: str("Page to unlock (default current)."), sectionId: str("Only this section and its contents.") }, [],
    async function (input) {
      var root
      if (input.sectionId) root = await getSection(input.sectionId)
      else if (input.pageId) {
        root = await getPage({ id: input.pageId })
        await root.loadAsync()
      } else root = activePage()
      var locked = root.findAll(function (n) { return Boolean(n.locked) })
      if (root.type === "SECTION" && root.locked) locked.unshift(root)
      for (var i = 0; i < locked.length; i++) locked[i].locked = false
      var page = root.type === "PAGE" ? root : pageOf(root)
      return { ids: locked.map(function (n) { return n.id }), count: locked.length, changed: locked.length > 0, pageId: page ? page.id : undefined }
    })
})()
