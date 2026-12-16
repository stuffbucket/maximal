// Board URL: figma.fileKey (private plugins only) or a link the user pasted.
var BOARD_URL_KEY = "maximal.boardUrl"
var LINK_HINT = "Ask the user for the board's share link (Share → Copy link) and call set_board_url."

function parseBoardUrl(url) {
  var m = /figma\.com\/(board|file|design|proto)\/([A-Za-z0-9]+)/.exec(String(url || ""))
  return m ? { kind: m[1], fileKey: m[2] } : undefined
}

function boardUrl() {
  var stored = ""
  try { stored = figma.root.getPluginData(BOARD_URL_KEY) } catch (error) { stored = "" }
  if (stored) {
    var parsed = parseBoardUrl(stored)
    var baseUrl = stored.split("#")[0].split("?")[0]
    return { url: baseUrl, fileKey: parsed && parsed.fileKey, source: "set_board_url" }
  }
  var key
  try { key = figma.fileKey } catch (error) { key = undefined }
  if (key) return { url: "https://www.figma.com/board/" + key + "/", fileKey: key, source: "fileKey" }
  return { url: null, fileKey: null, hint: LINK_HINT }
}

function nodeLink(id) {
  var b = boardUrl()
  if (!b.url) return null
  return b.url + "?node-id=" + encodeURIComponent(String(id).replace(/:/g, "-"))
}

tool("set_board_url",
  "Remember this board's share URL (pasted by the user, e.g. https://www.figma.com/board/AbC123/Name) so get_link can produce links to pages and nodes. Stored in the file.",
  { url: str("The board's figma.com URL.") }, ["url"],
  async function (input) {
    var parsed = parseBoardUrl(input.url)
    if (!parsed) throw new Error("That doesn't look like a Figma board URL (expected figma.com/board/<key>/…, /file/<key>/… or /design/<key>/…).")
    var clean = String(input.url).trim().split("#")[0].split("?")[0]
    figma.root.setPluginData(BOARD_URL_KEY, clean)
    return { url: clean, fileKey: parsed.fileKey }
  })

tool("get_link",
  "Get shareable links: the board URL, links to given nodes (opens the board zoomed to them), and links to every page. Include links to what you made in your final reply. If no URL is known, returns url null and a hint: ask the user for the share link and call set_board_url.",
  { ids: arr(str(), "Node ids to link (default: the current selection)."), pages: bool("Include a link per page (default true).") }, [],
  async function (input) {
    var b = boardUrl()
    var out = { url: b.url, fileKey: b.fileKey || null }
    if (!b.url) {
      out.hint = LINK_HINT
      return out
    }
    var ids = Array.isArray(input.ids) && input.ids.length ? input.ids : figma.currentPage.selection.map(function (n) { return n.id })
    if (ids.length > 100) throw new Error("At most 100 ids per call.")
    var nodes = []
    for (var i = 0; i < ids.length; i++) {
      var n = await getNode(ids[i])
      nodes.push({ id: n.id, type: n.type, name: n.name, link: nodeLink(n.id) })
    }
    out.nodes = nodes
    if (input.pages !== false) {
      out.pages = figma.root.children.map(function (p) {
        return { id: p.id, name: p.name, current: p === figma.currentPage, link: nodeLink(p.id) }
      })
    }
    return out
  }, { readOnly: true })
