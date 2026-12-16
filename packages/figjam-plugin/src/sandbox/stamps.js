;(function stampsDomain() {
  // Stamp names → aliases and the emoji used when no real stamp is available.
  var STAMPS = [
    { key: "thumbs up", emoji: "👍", aliases: ["thumbs up", "thumbsup", "thumbs-up", "+1", "plus one", "plus1", "like", "yes", "agree"] },
    { key: "thumbs down", emoji: "👎", aliases: ["thumbs down", "thumbsdown", "-1", "dislike", "no"] },
    { key: "heart", emoji: "❤️", aliases: ["heart", "love"] },
    { key: "star", emoji: "⭐", aliases: ["star", "favorite"] },
    { key: "question", emoji: "❓", aliases: ["question", "question mark", "?"] },
    { key: "check", emoji: "✅", aliases: ["check", "checkmark", "tick", "done"] },
    { key: "eyes", emoji: "👀", aliases: ["eyes", "look"] },
    { key: "fire", emoji: "🔥", aliases: ["fire", "hot"] },
    { key: "100", emoji: "💯", aliases: ["100", "hundred"] },
    { key: "party", emoji: "🎉", aliases: ["party", "tada", "celebrate"] },
  ]

  function stampKind(name) {
    var want = String(name || "thumbs up").toLowerCase().trim()
    for (var i = 0; i < STAMPS.length; i++) if (STAMPS[i].aliases.indexOf(want) >= 0) return STAMPS[i]
    return { key: want, emoji: Array.from(want).length <= 2 ? want : undefined, aliases: [want] }
  }

  async function findStamp(kind) {
    function match(nodes) {
      for (var i = 0; i < nodes.length; i++) {
        var n = String(nodes[i].name || "").toLowerCase()
        for (var a = 0; a < kind.aliases.length; a++) if (n.indexOf(kind.aliases[a]) >= 0) return nodes[i]
      }
      return undefined
    }
    var found = match(activePage().findAllWithCriteria({ types: ["STAMP"] }))
    if (found) return found
    var pages = figma.root.children
    for (var p = 0; p < pages.length; p++) {
      if (pages[p] === activePage()) continue
      try {
        await pages[p].loadAsync()
        found = match(pages[p].findAllWithCriteria({ types: ["STAMP"] }))
        if (found) return found
      } catch (error) {
        // Page couldn't load; skip it.
      }
    }
    return undefined
  }

  tool("stamp",
    "Put a reaction/vote stamp on a node (thumbs up/+1, thumbs down, heart, star, question, check, eyes, fire, 100, party) — use to vote, react, or mark decisions. LIMITATION: the Plugin API can't create native FigJam stamps. If the board already has a stamp of that kind (any page), it is cloned; otherwise an emoji stand-in is made (a white circle with the emoji, or plain emoji text) and the result says so. Pin to a node's corner with targetId (like create_label), or place with x/y.",
    {
      kind: str("Stamp name, e.g. thumbs up, +1, heart, star, question, check, eyes, fire, 100, or a single emoji."),
      targetId: str("Pin onto this node's corner."),
      targetIds: arr(str(), "Stamp several nodes at once (e.g. votes)."),
      corner: str("TOP_RIGHT (default), TOP_LEFT, BOTTOM_LEFT or BOTTOM_RIGHT."),
      circle: bool("Emoji fallback: on a white circle (default true)."),
      size: num("Emoji fallback size (default 56)."),
      sectionId: SECTION_ID,
      x: X,
      y: Y,
    }, [],
    async function (input) {
      var kind = stampKind(input.kind)
      var source = await findStamp(kind)
      if (!source && !kind.emoji) throw new Error("No stamp \"" + input.kind + "\" on this board and no emoji for it. Use one of: " + STAMPS.map(function (s) { return s.key }).join(", ") + ", or pass an emoji.")
      var targets = Array.isArray(input.targetIds) && input.targetIds.length ? input.targetIds : input.targetId ? [input.targetId] : [null]
      if (targets.length > 50) throw new Error("At most 50 targets per call.")
      var size = clamp(input.size, 24, 400, 56)
      var made = []
      for (var i = 0; i < targets.length; i++) {
        var node
        if (source) {
          node = source.clone()
        } else if (input.circle === false) {
          node = figma.createText()
          await loadTextFont(node)
          node.characters = kind.emoji
          node.fontSize = Math.round(size * 0.8)
        } else {
          node = figma.createShapeWithText()
          node.shapeType = "ELLIPSE"
          await loadFontFor(node)
          node.text.characters = kind.emoji
          node.resize(size, size)
          node.text.fontSize = Math.round(size * 0.5)
          node.fills = [{ type: "SOLID", color: WHITE }]
          node.strokes = [{ type: "SOLID", color: h(0xb3, 0xb3, 0xb3) }]
        }
        if (!source) node.name = "Stamp: " + kind.key
        if (targets[i]) {
          var target = await getNode(targets[i])
          var parent = target.parent && (target.parent.type === "SECTION" || target.parent.type === "GROUP") ? target.parent : activePage()
          parent.appendChild(node)
          var b = bbox(target)
          var corner = String(input.corner || "TOP_RIGHT").toUpperCase()
          var w = node.width
          var hh = node.height
          var ax = corner.indexOf("LEFT") >= 0 ? b.x - w / 3 : b.x + b.width - (2 * w) / 3
          var ay = corner.indexOf("BOTTOM") >= 0 ? b.y + b.height - (2 * hh) / 3 : b.y - hh / 3
          moveAbs(node, ax, ay)
          if (source && "stuckTo" in node) {
            try { node.stuckTo = target } catch (error) { /* not a stickable host */ }
          }
        } else await place(node, input)
        made.push(node)
      }
      var out = { ids: made.map(function (n) { return n.id }), created: made.map(describe), native: !!source }
      if (!source) out.note = "No native \"" + kind.key + "\" stamp exists on this board and plugins can't create stamps, so an emoji stand-in was used. If the user stamps one by hand, later calls will clone it."
      return out
    })
})()
