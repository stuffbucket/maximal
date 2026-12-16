;(function readDomain() {
  // ------------------------------------------------------------------ tools: reading

  tool("get_board",
    "List the nodes on the current FigJam page (sections and groups are expanded), with ids, types, text, colors, positions, sizes and rev, plus the current selection ids, the viewport, and the board url (null + urlHint when unknown: ask the user for the share link and call set_board_url). Every result carries target {fileKey, boardId, fileName, pageId, pageName}: check it is the board/page you mean. When you then change nodes, pass expect {pageId, revs: {id: rev}} so nothing changes if someone edited them meanwhile, and clientId on creates so retries don't duplicate. For structure prefer board_tree; for what people drew/highlighted use read_markup.",
    { limit: int("Max nodes to return (default 150, max 400).") }, [],
    async function (input) {
      var limit = Math.min(Math.max(Number(input.limit) || 150, 1), 400)
      var out = []
      var total = 0
      function walk(nodes) {
        for (var i = 0; i < nodes.length; i++) {
          total++
          if (out.length < limit) out.push(describe(nodes[i]))
          if (nodes[i].type === "SECTION" || nodes[i].type === "GROUP") walk(nodes[i].children)
        }
      }
      walk(activePage().children)
      var link = boardUrl()
      return {
        page: activePage().name,
        pageId: activePage().id,
        url: link.url,
        urlHint: link.url ? undefined : link.hint,
        nodes: out,
        totalNodes: total,
        truncated: total > out.length,
        selection: figma.currentPage.selection.map(function (n) { return n.id }),
        viewport: viewportBounds(),
      }
    }, { readOnly: true })

  tool("get_selection", "Describe the nodes the user has selected (section and group children included).", {}, [],
    async function () {
      return figma.currentPage.selection.map(function (n) {
        var d = describe(n)
        if (n.type === "SECTION" || n.type === "GROUP") d.children = n.children.map(describe)
        return d
      })
    }, { readOnly: true })

  tool("get_node",
    "Full detail for one or more nodes: fills, strokes, dash pattern, opacity, rotation, lock, text style and styled segments (fonts, colors, links), connector endpoints/magnets/caps, sticky options, section contents, table cells, code, page and parent.",
    { id: str(), ids: IDS, depth: int("Child levels to detail for sections/groups (default 0 = children summarized; max 3).") }, [],
    async function (input) {
      var depth = Math.min(Math.max(Number(input.depth) || 0, 0), 3)
      if (input.id) return detail(await getNode(input.id), depth)
      return (await getNodes(input.ids, 50)).map(function (n) { return detail(n, depth) })
    }, { readOnly: true })

  tool("find_nodes",
    "Find nodes by type, name and/or text (case-insensitive substrings) on the current page, another page, or within a section/group.",
    {
      types: arr(str(), "Node types, e.g. STICKY, SHAPE_WITH_TEXT, CONNECTOR, SECTION, TEXT, TABLE, CODE_BLOCK, GROUP, STAMP, LINK_UNFURL, EMBED, MEDIA, RECTANGLE."),
      name: str("Substring of the layer name."),
      text: str("Substring of the text content."),
      withinId: str("Search only inside this section/group."),
      pageId: str("Search this page instead of the current one."),
      limit: int("Default 100, max 500."),
    }, [],
    async function (input) {
      var root
      if (input.withinId) {
        root = await getNode(input.withinId)
        if (!("findAll" in root)) throw new Error(root.type + " has no children to search.")
      } else if (input.pageId) {
        root = await getPage({ id: input.pageId })
        await root.loadAsync()
      } else root = activePage()
      var types = Array.isArray(input.types) && input.types.length ? input.types.map(function (t) { return String(t).toUpperCase() }) : undefined
      var found = types ? root.findAllWithCriteria({ types: types }) : root.findAll()
      var name = input.name ? String(input.name).toLowerCase() : undefined
      var text = input.text ? String(input.text).toLowerCase() : undefined
      var limit = Math.min(Math.max(Number(input.limit) || 100, 1), 500)
      var out = []
      var total = 0
      for (var i = 0; i < found.length; i++) {
        var n = found[i]
        if (name && String(n.name).toLowerCase().indexOf(name) < 0) continue
        if (text) {
          var t = textOf(n)
          if (typeof t !== "string" || t.toLowerCase().indexOf(text) < 0) continue
        }
        total++
        if (out.length < limit) out.push(describe(n))
      }
      return { nodes: out, total: total, truncated: total > out.length }
    }, { readOnly: true })
})()
