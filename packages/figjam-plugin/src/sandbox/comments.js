var commentsDomain = (function () {
  // ------------------------------------------------------------------ tools: comments (REST API)
  //
  // The Plugin API has no comments surface, so these tools call Figma's REST API
  // from the sandbox with a personal access token the user pasted into the
  // panel's Settings → Figma access token. The token lives only in
  // figma.clientStorage under FIGMA_TOKEN_KEY (this computer, this plugin). The
  // panel sends it once on save and only ever gets {hasToken, last4} back; it
  // never goes into tool results, errors (they're scrubbed of it), logs, chats,
  // bridge messages or the system prompt.
  // Caveat: run_code can read figma.clientStorage, so code it runs could read the
  // token. run_code is off by default; it runs only when the user ticks "Allow
  // run_code" in the panel.
  // These tools are readOnly: comments live outside the document (no undo step).
  var FIGMA_TOKEN_KEY = "maximal.figmaToken"
  var FIGMA_API = "https://api.figma.com/v1"
  var FIGMA_API_TIMEOUT_MS = 20000
  var NO_FIGMA_TOKEN = "No Figma token: add one in the panel's Settings → Figma access token."
  var COMMENT_LIMITS = "Comments can't be resolved, edited or deleted through the API; ask the user to do that in Figma."

  async function loadFigmaToken() {
    var token
    try { token = await figma.clientStorage.getAsync(FIGMA_TOKEN_KEY) } catch (error) { token = undefined }
    return typeof token === "string" ? token : ""
  }

  // All the panel ever learns about the token.
  function figmaTokenStatus(token) {
    return token ? { hasToken: true, last4: token.slice(-4) } : { hasToken: false, last4: "" }
  }

  function scrubToken(text, token) {
    text = String(text)
    return token ? text.split(token).join("[token]") : text
  }

  function commentsFileKey() {
    var key
    try { key = figma.fileKey } catch (error) { key = undefined }
    if (key) return key
    var b = boardUrl()
    if (b.fileKey) return b.fileKey
    throw toolError("no_file_key", "This board's file key isn't available, so its comments can't be reached. " + LINK_HINT)
  }

  // Figma's sandbox fetch returns headersObject; a standard Response has headers.get.
  function responseHeader(res, name) {
    try {
      if (res.headers && typeof res.headers.get === "function") return res.headers.get(name)
    } catch (error) {
      // fall through to headersObject
    }
    var h = res.headersObject || res.headers
    if (!h || typeof h !== "object") return null
    var keys = Object.keys(h)
    for (var i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === name.toLowerCase()) return h[keys[i]]
    return null
  }

  function figmaApiError(status, retryAfter, data, text, what) {
    var detail = ""
    if (data && typeof data === "object") detail = data.err || data.message || (typeof data.error === "string" ? data.error : "")
    if (!detail) detail = String(text || "").slice(0, 200)
    var said = detail ? " Figma said: " + detail : ""
    if (status === 401 || status === 403) {
      return toolError("forbidden", "Figma refused the request (" + status + "): the token is missing a scope (file_comments:read to read, file_comments:write to post or react, file_content:read), has expired, or its account has no access to this file. The user can save a new token in the panel's Settings → Figma access token." + said)
    }
    if (status === 404) return toolError("not_found", "Not found (404): Figma has no " + what + " that this token's account can see." + said)
    if (status === 429) {
      var seconds = parseInt(retryAfter, 10)
      return toolError("rate_limited", "Figma rate-limited this token (429): retry after " + (isFinite(seconds) ? seconds + " seconds" : "a minute") + "." + said, isFinite(seconds) ? { retryAfter: seconds } : undefined)
    }
    if (status === 400) return toolError("bad_request", "Figma rejected the request (400)." + said)
    return toolError("http_error", "Figma's API answered " + status + "." + said)
  }

  // One REST call with the stored token. `what` names the thing for a 404.
  async function figmaApi(method, path, body, what) {
    var token = await loadFigmaToken()
    if (!token) throw toolError("no_token", NO_FIGMA_TOKEN)
    if (typeof fetch !== "function") throw toolError("unsupported", "This Figma version's plugin sandbox has no fetch, so comments can't be reached.")
    var init = { method: method, headers: { "X-Figma-Token": token } }
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json"
      init.body = JSON.stringify(body)
    }
    var timer
    var reply
    try {
      reply = await Promise.race([
        fetch(FIGMA_API + path, init).then(function (res) {
          return res.text().then(function (text) { return { res: res, text: text } }, function () { return { res: res, text: "" } })
        }),
        new Promise(function (resolve, reject) {
          timer = setTimeout(function () { reject(toolError("timeout", "Figma's API didn't answer within " + FIGMA_API_TIMEOUT_MS / 1000 + " seconds. Try again.")) }, FIGMA_API_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      if (error && error.code === "timeout") throw error
      throw toolError("network", "Couldn't reach Figma's API: " + scrubToken(errorText(error), token))
    } finally {
      clearTimeout(timer)
    }
    var data = null
    try { data = reply.text ? JSON.parse(reply.text) : null } catch (error) { data = null }
    if (reply.res.status >= 200 && reply.res.status < 300) return data
    var failure = figmaApiError(reply.res.status, responseHeader(reply.res, "Retry-After"), data, reply.text, what)
    failure.message = scrubToken(failure.message, token)
    throw failure
  }

  function commentNodeId(c) {
    var meta = c && c.client_meta
    return meta && typeof meta.node_id === "string" ? meta.node_id : null
  }

  function commentAuthor(c) {
    return c && c.user ? c.user.handle || c.user.id || null : null
  }

  // [{emoji, count, by: [handles]}], in first-reacted order.
  function reactionSummary(reactions) {
    var out = []
    var byEmoji = {}
    ;(Array.isArray(reactions) ? reactions : []).forEach(function (r) {
      if (!r || !r.emoji) return
      var entry = byEmoji[r.emoji]
      if (!entry) {
        entry = byEmoji[r.emoji] = { emoji: r.emoji, count: 0, by: [] }
        out.push(entry)
      }
      entry.count++
      var who = r.user ? r.user.handle || r.user.id : null
      if (who) entry.by.push(who)
    })
    return out
  }

  function commentOut(c) {
    return { id: c.id, author: commentAuthor(c), message: c.message, createdAt: c.created_at || null, reactions: reactionSummary(c.reactions) }
  }

  function byCreated(a, b) {
    var x = String(a.created_at || "")
    var y = String(b.created_at || "")
    return x < y ? -1 : x > y ? 1 : 0
  }

  async function nodeNameIfLoaded(id) {
    try {
      var n = await figma.getNodeByIdAsync(String(id))
      return n && !n.removed ? n.name : null
    } catch (error) {
      return null
    }
  }

  tool("get_comments",
    "Read this board's Figma comments as threads: {id, author, message, createdAt, resolvedAt, nodeId (the node it's pinned to), nodeName, reactions, replies}. Works when the user saved a Figma access token in the panel's Settings; without one it says how to add one. Unresolved threads only unless includeResolved. " + COMMENT_LIMITS,
    {
      nodeIds: arr(str(), "Only threads pinned to these node ids."),
      includeResolved: bool("Include resolved threads (default false)."),
      markdown: bool("Return messages as Markdown where Figma has it."),
    }, [],
    async function (input) {
      var key = commentsFileKey()
      var data = await figmaApi("GET", "/files/" + encodeURIComponent(key) + "/comments" + (input.markdown ? "?as_md=true" : ""), undefined, "file " + key)
      var all = data && Array.isArray(data.comments) ? data.comments.slice() : []
      all.sort(byCreated)
      var threads = []
      var byId = {}
      all.forEach(function (c) {
        if (c.parent_id) return
        var t = commentOut(c)
        t.resolvedAt = c.resolved_at || null
        t.nodeId = commentNodeId(c)
        t.nodeName = null
        t.replies = []
        byId[c.id] = t
        threads.push(t)
      })
      all.forEach(function (c) {
        if (c.parent_id && byId[c.parent_id]) byId[c.parent_id].replies.push(commentOut(c))
      })
      var wanted = Array.isArray(input.nodeIds) && input.nodeIds.length ? input.nodeIds.map(String) : null
      var resolvedHidden = 0
      threads = threads.filter(function (t) {
        if (wanted && wanted.indexOf(t.nodeId) < 0) return false
        if (t.resolvedAt && !input.includeResolved) {
          resolvedHidden++
          return false
        }
        return true
      })
      for (var i = 0; i < threads.length; i++) if (threads[i].nodeId) threads[i].nodeName = await nodeNameIfLoaded(threads[i].nodeId)
      var out = { fileKey: key, count: threads.length, threads: threads }
      if (resolvedHidden) out.resolvedHidden = resolvedHidden
      if (!threads.length) {
        out.note = "No " + (input.includeResolved ? "" : "unresolved ") + "comments" + (wanted ? " pinned to those nodes" : " on this board") + "." + (resolvedHidden ? " " + resolvedHidden + " resolved thread(s) hidden; pass includeResolved: true to see them." : "")
      }
      out.limits = COMMENT_LIMITS
      return out
    }, { readOnly: true })

  tool("add_comment",
    "Post a Figma comment on this board as the token's owner: top-level, pinned to a node (nodeId), or a reply to a thread (replyTo = the thread's id from get_comments). Only post when the user asked you to comment; otherwise say what you'd write, or use a sticky for your own notes. Needs the user's Figma access token (panel Settings). " + COMMENT_LIMITS,
    {
      message: str("The comment text."),
      nodeId: str("Pin the comment to this node (id from a read)."),
      replyTo: str("Reply to this thread (top-level comment id from get_comments). Replies can't be pinned."),
    }, ["message"],
    async function (input) {
      var message = typeof input.message === "string" ? input.message.trim() : ""
      if (!message) throw toolError("bad_input", "message is required.")
      if (input.nodeId && input.replyTo) throw toolError("bad_input", "Pass nodeId or replyTo, not both: replies sit in their thread and can't be pinned.")
      var key = commentsFileKey()
      var body = { message: message }
      var nodeName = null
      if (input.replyTo) body.comment_id = String(input.replyTo)
      if (input.nodeId) {
        var node = await lookupAny(input.nodeId)
        if (!node) throw toolError("not_found", "No node with id " + input.nodeId + ".")
        nodeName = node.name
        body.client_meta = { node_id: node.id, node_offset: { x: 0, y: 0 } }
      }
      var posted
      try {
        posted = await figmaApi("POST", "/files/" + encodeURIComponent(key) + "/comments", body, input.replyTo ? "comment " + input.replyTo + " in file " + key : "file " + key)
      } catch (error) {
        if (body.client_meta && error && error.code === "bad_request") {
          error.message += " Pinning comments to nodes may not work on FigJam boards: retry without nodeId to post an unpinned comment (mention the node in the text)."
        }
        throw error
      }
      var out = { posted: true, replyTo: input.replyTo ? String(input.replyTo) : null, nodeId: body.client_meta ? body.client_meta.node_id : null, nodeName: nodeName }
      if (posted && posted.id) {
        out.comment = commentOut(posted)
        if (out.nodeId && commentNodeId(posted) !== out.nodeId) out.note = "Figma posted the comment but didn't keep the node pin."
      }
      return out
    }, { readOnly: true })

  tool("react_to_comment",
    "Add an emoji reaction to a Figma comment (id from get_comments), as the token's owner. Only when the user asked. Needs the user's Figma access token (panel Settings).",
    {
      commentId: str("Comment id from get_comments (a thread or a reply)."),
      emoji: str("Emoji shortcode, e.g. :+1:, :heart:, :eyes:, :tada:."),
    }, ["commentId", "emoji"],
    async function (input) {
      var commentId = String(input.commentId || "").trim()
      var emoji = String(input.emoji || "").trim()
      if (!commentId || !emoji) throw toolError("bad_input", "commentId and emoji are required.")
      if (/^[a-z0-9_+-]+$/i.test(emoji)) emoji = ":" + emoji + ":"
      var key = commentsFileKey()
      await figmaApi("POST", "/files/" + encodeURIComponent(key) + "/comments/" + encodeURIComponent(commentId) + "/reactions", { emoji: emoji }, "comment " + commentId + " in file " + key)
      return { reacted: true, commentId: commentId, emoji: emoji }
    }, { readOnly: true })

  return {
    FIGMA_TOKEN_KEY: FIGMA_TOKEN_KEY,
    loadFigmaToken: loadFigmaToken,
    figmaTokenStatus: figmaTokenStatus,
    scrubToken: scrubToken,
  }
})()
var FIGMA_TOKEN_KEY = commentsDomain.FIGMA_TOKEN_KEY
var loadFigmaToken = commentsDomain.loadFigmaToken
var figmaTokenStatus = commentsDomain.figmaTokenStatus
var scrubToken = commentsDomain.scrubToken
