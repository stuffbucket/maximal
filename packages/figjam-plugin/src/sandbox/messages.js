// ------------------------------------------------------------------ messages

function selectionSummary() {
  return figma.currentPage.selection.slice(0, 20).map(describe)
}

figma.on("selectionchange", function () {
  figma.ui.postMessage({ type: "selection", selection: selectionSummary() })
  changes.noteSelection()
})

// What the panel and the bridge use to tell boards apart. figma.fileKey is
// only exposed to private plugins, so it may be missing.
function fileInfo() {
  var key
  try {
    key = figma.fileKey
  } catch (error) {
    key = undefined
  }
  var link = boardUrl()
  return { name: figma.root.name, page: figma.currentPage.name, pageId: figma.currentPage.id, fileKey: key || undefined, url: link.url, urlHint: link.url ? undefined : link.hint, boardId: boardId() }
}

figma.on("currentpagechange", function () {
  changes.watchPage()
  figma.ui.postMessage({ type: "page", file: fileInfo(), selection: selectionSummary() })
})

changes.watchPage()

figma.ui.onmessage = async function (msg) {
  if (!msg || typeof msg !== "object") return
  if (msg.type === "resize") {
    resizeUI(clamp(msg.width, 200, 1400, 400), clamp(msg.height, 40, 1200, 640), msg.anchor === true)
    return
  }
  // Links in rendered replies open in the user's browser. Only web and mail
  // links; anything else is ignored.
  if (msg.type === "open-external") {
    if (typeof msg.url === "string" && /^(https?:|mailto:)/i.test(msg.url)) figma.openExternal(msg.url)
    return
  }
  if (msg.type === "init") {
    await startupReady
    var activeBoardId = boardId()
    var chats = []
    var problem = settingsLoadProblem
    try {
      chats = await loadChatIndex(activeBoardId)
    } catch (error) {
      problem = (problem ? problem + " " : "") + "Couldn't read saved chats: " + errorText(error)
    }
    figma.ui.postMessage({
      type: "init",
      settings: loadedSettings,
      selection: selectionSummary(),
      file: fileInfo(),
      boardId: activeBoardId,
      chats: chats,
      tools: toolSpecs,
      plugin: versionInfo(),
      figmaToken: figmaTokenStatus(await loadFigmaToken()),
      problem: problem,
    })
    return
  }
  if (msg.type === "save-settings") {
    loadedSettings = msg.settings || {}
    await figma.clientStorage.setAsync(SETTINGS_KEY, loadedSettings)
    return
  }
  // The Figma access token for the comment tools: stored here once, never
  // sent back. The reply carries only {hasToken, last4}.
  if (msg.type === "figma-token-save" || msg.type === "figma-token-clear") {
    var newToken = msg.type === "figma-token-save" && typeof msg.token === "string" ? msg.token.trim() : ""
    var tokenReply = { type: "figma-token" }
    try {
      if (msg.type === "figma-token-save") {
        if (!newToken) throw new Error("Paste a token first.")
        if (/[^\x21-\x7e]/.test(newToken)) throw new Error("That doesn't look like a Figma token (it has spaces or unusual characters).")
        await figma.clientStorage.setAsync(FIGMA_TOKEN_KEY, newToken)
      } else {
        await figma.clientStorage.deleteAsync(FIGMA_TOKEN_KEY)
      }
    } catch (error) {
      tokenReply.error = scrubToken(errorText(error), newToken)
    }
    Object.assign(tokenReply, figmaTokenStatus(await loadFigmaToken()))
    figma.ui.postMessage(tokenReply)
    return
  }
  if (msg.type === "chats-list" || msg.type === "chat-load" || msg.type === "chat-save" || msg.type === "chat-rename" || msg.type === "chat-delete") {
    var chatBoardId = boardId()
    try {
      if (msg.type === "chats-list") {
        postChats(chatBoardId, await loadChatIndex(chatBoardId))
      } else if (msg.type === "chat-load") {
        var chat = await figma.clientStorage.getAsync(chatKey(chatBoardId, String(msg.id || "")))
        figma.ui.postMessage({
          type: "chat",
          id: msg.id,
          chat: chat || null,
          error: chat ? undefined : "Chat not found: " + msg.id,
        })
      } else if (msg.type === "chat-save") {
        postChats(chatBoardId, await saveChat(chatBoardId, msg.chat))
      } else if (msg.type === "chat-rename") {
        postChats(chatBoardId, await renameChat(chatBoardId, String(msg.id || ""), msg.title))
      } else {
        postChats(chatBoardId, await deleteChat(chatBoardId, String(msg.id || "")))
      }
    } catch (error) {
      figma.ui.postMessage({ type: "chats-error", error: errorText(error) })
    }
    return
  }
  if (msg.type === "notify") {
    figma.notify(String(msg.text || ""), { timeout: 2500 })
    return
  }
  if (msg.type === "fetch-result") {
    var waiting = pendingFetches[msg.id]
    if (!waiting) return
    delete pendingFetches[msg.id]
    clearTimeout(waiting.timer)
    if (msg.ok) waiting.resolve(msg.bytes instanceof Uint8Array ? msg.bytes : new Uint8Array(msg.bytes))
    else waiting.reject(new Error(String(msg.error || "fetch failed")))
    return
  }
  if (msg.type === "cancel-tool") {
    // Only calls this sandbox is still working on can be cancelled.
    if (liveTools[msg.id]) liveTools[msg.id].cancelled = true
    return
  }
  if (msg.type === "tool") {
    var actor = typeof msg.actor === "string" ? msg.actor : undefined
    var writes = Boolean(tools[msg.name]) && !toolMeta[msg.name].readOnly
    var live = { cancelled: false }
    liveTools[msg.id] = live
    var callCtx = { actor: actor, cancelled: function () { return live.cancelled } }
    var acquired = false
    try {
      var result = await withPageLock(wantsPage(msg.name, msg.input), async function () {
        acquired = true
        checkCancelled(callCtx)
        if (writes) changes.beginWrite(actor)
        var r = await runToolCall(msg.name, msg.input, callCtx)
        if (writes) figma.commitUndo()
        return r
      })
      var target = targetInfo(callCtx.page || figma.currentPage)
      if (isPlainObject(result)) result.target = target
      figma.ui.postMessage({ type: "tool-result", id: msg.id, ok: true, result: result, target: target })
    } catch (error) {
      var failure = { ok: false, code: errorCode(error), error: errorText(error), target: targetInfo(callCtx.page || figma.currentPage) }
      if (error && error.mismatches) failure.mismatches = error.mismatches
      var text = failure.code + ": " + failure.error
      if (failure.mismatches) text += " mismatches: " + JSON.stringify(failure.mismatches)
      text += " target: " + JSON.stringify(failure.target)
      figma.ui.postMessage({ type: "tool-result", id: msg.id, ok: false, error: text, code: failure.code, mismatches: failure.mismatches, target: failure.target, result: failure })
    } finally {
      delete liveTools[msg.id]
      if (writes && acquired) {
        changes.endWrite(actor)
      }
    }
  }
}
