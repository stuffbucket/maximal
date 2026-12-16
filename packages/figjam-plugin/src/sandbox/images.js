var pendingFetches = (function imagesDomain() {
  // Ask the panel (iframe) to fetch bytes. Only works for hosts the manifest's
  // networkAccess allows, so the bridge normally fetches URLs itself.
  var pendingFetches = {}
  var fetchSeq = 0

  function uiFetch(url) {
    return new Promise(function (resolve, reject) {
      var id = "f" + (++fetchSeq)
      var timer = setTimeout(function () {
        delete pendingFetches[id]
        reject(new Error("The panel didn't fetch " + url + " within 20s."))
      }, 20000)
      pendingFetches[id] = { resolve: resolve, reject: reject, timer: timer }
      figma.ui.postMessage({ type: "fetch", id: id, url: url })
    })
  }

  async function imageFromInput(input) {
    if (input.base64) {
      var bytes = base64ToBytes(input.base64)
      return { image: figma.createImage(bytes), bytes: bytes }
    }
    if (!input.url) throw new Error("Pass base64 (image bytes) or url.")
    var url = String(input.url)
    var errors = []
    if (typeof figma.createImageAsync === "function") {
      try {
        return { image: await figma.createImageAsync(url) }
      } catch (error) {
        errors.push("createImageAsync: " + errorText(error))
      }
    }
    try {
      var fetched = await uiFetch(url)
      return { image: figma.createImage(fetched), bytes: fetched }
    } catch (error) {
      errors.push("panel fetch: " + errorText(error))
    }
    throw new Error("Couldn't load " + url + " (" + errors.join("; ") + "). Pass base64 instead; the bridge does this for you when you call it with url.")
  }

  function isGif(bytes) {
    return bytes && bytes.length > 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  }

  tool("create_image",
    "Place an image (PNG/JPG/GIF) on the board as a rectangle with an image fill (animated GIFs become media). Pass base64 bytes, or url (the bridge fetches it; in the panel only allowed hosts work).",
    {
      base64: str("Image bytes, base64 (a data: URL prefix is fine)."),
      url: str(),
      name: str(),
      width: num("Default: natural size, scaled to fit maxSize."),
      height: num(),
      maxSize: num("Longest side when width/height are omitted (default 800)."),
      scaleMode: str("FILL (default), FIT, CROP or TILE."),
      cornerRadius: num(),
      sectionId: SECTION_ID,
      x: X,
      y: Y,
    }, [],
    async function (input) {
      var loaded = await imageFromInput(input)
      var size = { width: 400, height: 300 }
      try {
        size = await loaded.image.getSizeAsync()
      } catch (error) {
        // Keep the default size.
      }
      var w = Number(input.width)
      var hh = Number(input.height)
      if (!w && !hh) {
        var max = Number(input.maxSize) || 800
        var k = Math.min(1, max / Math.max(size.width, size.height))
        w = size.width * k
        hh = size.height * k
      } else if (!w) w = hh * size.width / size.height
      else if (!hh) hh = w * size.height / size.width
      var node
      if (isGif(loaded.bytes) && typeof figma.createGif === "function") {
        node = figma.createGif(loaded.image.hash)
        node.resize(w, hh)
      } else {
        node = figma.createRectangle()
        node.resize(w, hh)
        node.fills = [{ type: "IMAGE", imageHash: loaded.image.hash, scaleMode: String(input.scaleMode || "FILL").toUpperCase() }]
        if (typeof input.cornerRadius === "number") node.cornerRadius = input.cornerRadius
      }
      node.name = String(input.name || "Image")
      await place(node, input)
      var d = describe(node)
      d.imageHash = loaded.image.hash
      d.naturalSize = size
      return d
    })

  return pendingFetches
})()
