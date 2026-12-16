var chatsDomain = (function () {
  // ------------------------------------------------------------------ chats

  var BOARD_ID_KEY = "maximal.boardId"
  var CHAT_INDEX_PREFIX = "maximal.chats."
  var CHAT_PREFIX = "maximal.chat."
  var CHAT_SIZE_LIMIT = 800000
  var CHAT_LIMIT = 40

  function boardId() {
    var id = figma.root.getPluginData(BOARD_ID_KEY)
    if (id) return id
    var alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    id = ""
    for (var i = 0; i < 10; i++) id += alphabet.charAt(Math.floor(Math.random() * alphabet.length))
    figma.root.setPluginData(BOARD_ID_KEY, id)
    return id
  }

  function chatIndexKey(id) {
    return CHAT_INDEX_PREFIX + id
  }

  function chatKey(id, chatId) {
    return CHAT_PREFIX + id + "." + chatId
  }

  function sortChats(chats) {
    return chats.sort(function (a, b) {
      var aTime = Date.parse(a.updatedAt || "") || 0
      var bTime = Date.parse(b.updatedAt || "") || 0
      return bTime - aTime
    })
  }

  async function loadChatIndex(id) {
    var chats = await figma.clientStorage.getAsync(chatIndexKey(id))
    if (!Array.isArray(chats)) return []
    return sortChats(chats.filter(function (chat) {
      return chat && typeof chat === "object" && typeof chat.id === "string"
    }))
  }

  function stripChatImages(value) {
    if (Array.isArray(value)) {
      return value.map(function (item) { return stripChatImages(item) })
    }
    if (!value || typeof value !== "object") return value
    if (value.type === "image") return { type: "text", text: "[image not saved]" }
    var copy = {}
    Object.keys(value).forEach(function (key) {
      copy[key] = stripChatImages(value[key])
    })
    return copy
  }

  function collectToolResultText(value, insideToolResult, refs) {
    if (Array.isArray(value)) {
      value.forEach(function (item) { collectToolResultText(item, insideToolResult, refs) })
      return
    }
    if (!value || typeof value !== "object") return
    var inside = insideToolResult || value.type === "tool_result"
    Object.keys(value).forEach(function (key) {
      var child = value[key]
      if (inside && (key === "content" || key === "text") && typeof child === "string" && child.length > 2000) {
        refs.push({ holder: value, key: key })
      } else if (child && typeof child === "object") {
        collectToolResultText(child, inside, refs)
      }
    })
  }

  function prepareChat(chat) {
    var prepared = stripChatImages(chat)
    var json = JSON.stringify(prepared)
    if (json.length <= CHAT_SIZE_LIMIT) return prepared
    var refs = []
    collectToolResultText(prepared.messages, false, refs)
    for (var i = 0; i < refs.length && json.length > CHAT_SIZE_LIMIT; i++) {
      var ref = refs[i]
      ref.holder[ref.key] = ref.holder[ref.key].slice(0, 2000) + "…[truncated]"
      json = JSON.stringify(prepared)
    }
    if (json.length > CHAT_SIZE_LIMIT) throw new Error("Chat is too large to save after truncating tool results.")
    return prepared
  }

  function countTurns(messages) {
    if (!Array.isArray(messages)) return 0
    var turns = 0
    messages.forEach(function (message) {
      if (!message || message.role !== "user") return
      if (typeof message.content === "string") {
        turns++
        return
      }
      if (Array.isArray(message.content) && message.content.some(function (block) {
        return block && block.type === "text"
      })) turns++
    })
    return turns
  }

  function chatIndexEntry(chat) {
    return {
      id: chat.id,
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      model: chat.model,
      effort: chat.effort,
      turns: countTurns(chat.messages),
    }
  }

  async function saveChat(id, input) {
    if (!input || typeof input !== "object" || !input.id) throw new Error("Chat id is required.")
    var now = new Date().toISOString()
    var record = prepareChat({
      id: String(input.id),
      title: String(input.title || "Untitled chat"),
      createdAt: input.createdAt || now,
      updatedAt: now,
      model: input.model || "",
      effort: input.effort || "",
      messages: Array.isArray(input.messages) ? input.messages : [],
    })
    await figma.clientStorage.setAsync(chatKey(id, record.id), record)
    var chats = await loadChatIndex(id)
    chats = chats.filter(function (chat) { return chat.id !== record.id })
    chats.unshift(chatIndexEntry(record))
    sortChats(chats)
    var removed = chats.slice(CHAT_LIMIT)
    chats = chats.slice(0, CHAT_LIMIT)
    await figma.clientStorage.setAsync(chatIndexKey(id), chats)
    for (var i = 0; i < removed.length; i++) {
      await figma.clientStorage.deleteAsync(chatKey(id, removed[i].id))
    }
    return chats
  }

  async function renameChat(id, chatId, title) {
    var key = chatKey(id, chatId)
    var record = await figma.clientStorage.getAsync(key)
    if (!record) throw new Error("Chat not found: " + chatId)
    record.title = String(title || "Untitled chat")
    record.updatedAt = new Date().toISOString()
    await figma.clientStorage.setAsync(key, record)
    var chats = await loadChatIndex(id)
    chats = chats.filter(function (chat) { return chat.id !== chatId })
    chats.unshift(chatIndexEntry(record))
    sortChats(chats)
    await figma.clientStorage.setAsync(chatIndexKey(id), chats)
    return chats
  }

  async function deleteChat(id, chatId) {
    await figma.clientStorage.deleteAsync(chatKey(id, chatId))
    var chats = await loadChatIndex(id)
    chats = chats.filter(function (chat) { return chat.id !== chatId })
    await figma.clientStorage.setAsync(chatIndexKey(id), chats)
    return chats
  }

  function postChats(id, chats) {
    figma.ui.postMessage({ type: "chats", boardId: id, chats: chats })
  }

  return {
    boardId: boardId,
    chatKey: chatKey,
    loadChatIndex: loadChatIndex,
    saveChat: saveChat,
    renameChat: renameChat,
    deleteChat: deleteChat,
    postChats: postChats,
  }
})()
var boardId = chatsDomain.boardId
var chatKey = chatsDomain.chatKey
var loadChatIndex = chatsDomain.loadChatIndex
var saveChat = chatsDomain.saveChat
var renameChat = chatsDomain.renameChat
var deleteChat = chatsDomain.deleteChat
var postChats = chatsDomain.postChats
