;(function fontCalibrationDomain() {
  tool("calibrate_fonts",
    "Learn the real fonts/sizes behind FigJam's toolbar presets. Ask the user to set a sticky/text in each toolbar font (Simple, Bookish, Technical, Scribbled) or size, then pass those nodes with the preset they show: reports each node's font family/style/size; with save: true the mapping is stored for this user (figma.clientStorage) and fontFamily/fontSize presets use it from then on. No samples: reports the mapping in use (learned, candidates, which candidates are installed). reset: true forgets learned values.",
    {
      samples: arr(obj({ id: str(), fontFamily: str("The toolbar font this node shows: simple, bookish, technical or scribbled."), fontSize: str("The toolbar size it shows: small, medium, large, extra large, huge.") }), "Nodes set by hand in FigJam."),
      save: bool("Store what the samples show."),
      reset: bool("Forget learned fonts and sizes first."),
    }, [],
    async function (input) {
      var mem = await fontMemory()
      if (input.reset) {
        mem.families = {}
        mem.sizes = {}
      }
      var read = []
      var samples = Array.isArray(input.samples) ? input.samples : []
      for (var i = 0; i < samples.length; i++) {
        var sm = samples[i]
        var node = await getNode(sm.id)
        var t = textTarget(node)
        if (!t) throw toolError("bad_input", node.type + " " + node.id + " has no text.")
        var font = t.fontName === figma.mixed ? (t.characters.length ? t.getRangeFontName(0, 1) : undefined) : t.fontName
        var size = t.fontSize === figma.mixed ? (t.characters.length ? t.getRangeFontSize(0, 1) : undefined) : t.fontSize
        var o = { id: node.id, type: node.type, family: font && font.family, style: font && font.style, fontSize: size }
        if (sm.fontFamily) {
          var key = presetKey(sm.fontFamily)
          if (!key) throw toolError("bad_input", "fontFamily must be simple, bookish, technical or scribbled.")
          o.fontPreset = key
          if (input.save && font && font.family) mem.families[key] = { family: font.family, style: font.style }
        }
        if (sm.fontSize) {
          var sk = sizeKey(sm.fontSize)
          if (!sk) throw toolError("bad_input", "fontSize must be small, medium, large, extra large or huge.")
          o.sizePreset = sk
          if (input.save && typeof size === "number") {
            mem.sizes[node.type] = mem.sizes[node.type] || {}
            mem.sizes[node.type][sk] = size
          }
        }
        read.push(o)
      }
      if (input.save || input.reset) await figma.clientStorage.setAsync(FONT_STORE_KEY, { families: mem.families, sizes: mem.sizes })
      var available = await fontList()
      var families = {}
      Object.keys(FONT_PRESETS).forEach(function (k) {
        var f = pickFamily(k, available, mem.families)
        families[k] = { uses: f.family, style: f.style, source: f.source, candidates: FONT_PRESETS[k].map(function (c) { return c.family + " " + c.style }) }
      })
      return { samples: read, saved: Boolean(input.save), families: families, sizes: SIZE_PRESETS, learnedSizes: mem.sizes }
    }, { readOnly: true })
})()
