;(function pagesDomain() {
  tool("list_pages", "List the pages in this file: id, name, node count (all nodes, nested included) and which one is current.", {}, [],
    async function () {
      var out = []
      var pages = figma.root.children
      for (var i = 0; i < pages.length; i++) {
        var p = pages[i]
        var o = { id: p.id, name: p.name, rev: rev(p), current: p === figma.currentPage }
        try {
          if (p !== figma.currentPage) await p.loadAsync()
          o.topLevelCount = p.children.length
          o.nodeCount = p.findAll().length
        } catch (error) {
          o.countError = errorText(error)
        }
        out.push(o)
      }
      return out
    }, { readOnly: true })

  tool("switch_page", "Make another page current (by id or exact name). All tools then work on that page.",
    { id: str(), name: str() }, [],
    async function (input) {
      var page = await getPage(input)
      var changed = page !== figma.currentPage
      if (changed) await figma.setCurrentPageAsync(page)
      return { id: page.id, name: page.name, rev: rev(page), changed: changed, childCount: page.children.length }
    }, { readOnly: true })

  tool("rename_page", "Rename a page, idempotently and guarded against renaming the wrong one. Pass pageId (from list_pages or a result's target.pageId) and from (the name you saw): if the page already has `name` it's a no-op (changed: false); if its name is neither `from` nor `name`, nothing changes (precondition_failed). pageId may be omitted only with from or expect.pageId (then: the current page) or when the file has one page. Give pages meaningful names (\"Retro – Sprint 12\", \"Checkout flow\"), not \"Page 2\".",
    { pageId: str("Page id."), page: str("Alternative to pageId: page id or exact current name."), name: str("New name."), from: str("The page's current name as you last read it.") }, ["name"],
    async function (input) {
      var name = String(input.name || "").trim()
      if (!name) throw toolError("bad_input", "name can't be empty.")
      var pages = figma.root.children
      var page
      if (input.pageId) page = await getPage({ id: input.pageId })
      else if (input.page) page = await getPage({ id: input.page, name: input.page })
      else if (input.from !== undefined || (input.expect && input.expect.pageId) || pages.length === 1) page = activePage()
      else {
        throw toolError("bad_input", "This file has " + pages.length + " pages: pass pageId (or from / expect.pageId for the current page). Pages: " + pages.map(function (p) { return p.name + " (" + p.id + ")" }).join(", "))
      }
      var out = { id: page.id, current: page === figma.currentPage, link: nodeLink(page.id) }
      if (page.name === name) {
        out.changed = false
        out.name = page.name
        out.rev = rev(page)
        return out
      }
      if (input.from !== undefined && page.name !== String(input.from)) {
        throw toolError("precondition_failed", "Nothing changed: page " + page.id + " is named \"" + page.name + "\", not \"" + input.from + "\".", { mismatches: [{ field: "names", id: page.id, expected: String(input.from), actual: page.name }] })
      }
      out.previousName = page.name
      page.name = name
      out.changed = true
      out.name = page.name
      out.rev = rev(page)
      return out
    })

  tool("create_page", "Add a named page to this file and (by default) switch to it, so the following tools work there. Use a new page for a distinct, large artifact (a new workshop, diagram, or plan) when the user asks for something new; keep small additions on the current page.",
    { name: str("Page name (meaningful, e.g. \"User journey\")."), switchTo: bool("Make it the current page (default true).") }, [],
    async function (input) {
      var page = figma.createPage()
      if (input.name && String(input.name).trim()) page.name = String(input.name).trim()
      if (input.switchTo !== false) await figma.setCurrentPageAsync(page)
      return { id: page.id, name: page.name, current: page === figma.currentPage, link: nodeLink(page.id) }
    })
})()
