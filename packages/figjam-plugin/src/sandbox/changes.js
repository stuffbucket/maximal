var changes = (function () {
  // ------------------------------------------------------------------ change feed

  var changeQueue = []
  var changeIndex = {}
  var changeTimer = null
  var changeSelection = null
  var currentCall = null // the write call executing now: { actor }
  var lastCall = null // { actor, endedAt }
  var watchedPage = null

  function changeActor(change) {
    if (change.origin === "REMOTE") return "remote"
    var recent = recentWrites[change.id]
    if (recent && recent.until > Date.now() && recent.actor) return recent.actor
    if (currentCall) return currentCall.actor || "plugin"
    if (lastCall && Date.now() - lastCall.endedAt < 500 && lastCall.actor) return lastCall.actor
    return "user"
  }

  function scheduleChanges() {
    if (!changeTimer) changeTimer = setTimeout(flushChanges, 250)
  }

  function onNodeChange(event) {
    var list = (event && event.nodeChanges) || []
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      var actor = changeActor(c)
      var key = c.id + "|" + actor
      var prev = changeIndex[key]
      if (prev) {
        if (c.type === "DELETE") prev.kind = "DELETE"
        else if (c.type === "PROPERTY_CHANGE" && prev.kind === "PROPERTY_CHANGE" && c.properties) {
          c.properties.forEach(function (p) { if (prev.properties.indexOf(p) < 0) prev.properties.push(p) })
        }
        prev.node = c.node
        continue
      }
      var o = { id: c.id, kind: c.type, nodeType: c.node && c.node.type, actor: actor, node: c.node, properties: c.type === "PROPERTY_CHANGE" && c.properties ? c.properties.slice() : undefined }
      changeIndex[key] = o
      changeQueue.push(o)
    }
    scheduleChanges()
  }

  function flushChanges() {
    changeTimer = null
    var batch = changeQueue
    changeQueue = []
    changeIndex = {}
    var cheap = batch.length <= 200
    var changes = batch.map(function (c) {
      var o = { id: c.id, kind: c.kind, actor: c.actor }
      if (c.nodeType) o.nodeType = c.nodeType
      if (c.properties) o.properties = c.properties
      if (cheap && c.kind !== "DELETE" && c.node && !c.node.removed) {
        try {
          o.rev = rev(c.node)
        } catch (error) {
          // Node went away between the event and the flush.
        }
      }
      return o
    })
    var msg = { type: "changes", target: targetInfo(figma.currentPage), changes: changes }
    if (changeSelection) {
      msg.selection = changeSelection
      changeSelection = null
    }
    if (changes.length || msg.selection) figma.ui.postMessage(msg)
    var now = Date.now()
    Object.keys(recentWrites).forEach(function (id) { if (recentWrites[id].until < now) delete recentWrites[id] })
  }

  function noteSelection() {
    changeSelection = { ids: figma.currentPage.selection.map(function (n) { return n.id }), actor: "user" }
    scheduleChanges()
  }

  // nodechange on the current page only (no loadAllPagesAsync); re-subscribed on page switches.
  function watchPage() {
    if (watchedPage) {
      try {
        watchedPage.off("nodechange", onNodeChange)
      } catch (error) {
        // Page gone.
      }
    }
    watchedPage = figma.currentPage
    try {
      watchedPage.on("nodechange", onNodeChange)
    } catch (error) {
      watchedPage = null
    }
  }

  function beginWrite(actor) {
    currentCall = { actor: actor }
  }

  function endWrite(actor) {
    currentCall = null
    lastCall = { actor: actor, endedAt: Date.now() }
  }

  return { beginWrite: beginWrite, endWrite: endWrite, noteSelection: noteSelection, watchPage: watchPage }
})()
