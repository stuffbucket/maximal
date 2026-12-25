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
      checkImageSize(bytes)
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
      checkImageSize(fetched)
      return { image: figma.createImage(fetched), bytes: fetched }
    } catch (error) {
      errors.push("panel fetch: " + errorText(error))
    }
    throw new Error("Couldn't load " + url + " (" + errors.join("; ") + "). Pass base64 instead; the bridge does this for you when you call it with url.")
  }

  // figma.createImage rejects images larger than this on either side.
  var MAX_IMAGE_SIDE = 4096
  var IMAGE_SIZE_TIMEOUT_MS = 5000

  // Pixel size from the PNG, GIF or JPEG header, or null when it can't be read.
  function headerSize(bytes) {
    if (!bytes || bytes.length < 24) return null
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      var u32 = function (i) { return bytes[i] * 16777216 + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3] }
      return { width: u32(16), height: u32(20) }
    }
    if (isGif(bytes)) return { width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      var i = 2
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) { i++; continue }
        var marker = bytes[i + 1]
        if (marker === 0xff) { i++; continue }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: (bytes[i + 7] << 8) | bytes[i + 8], height: (bytes[i + 5] << 8) | bytes[i + 6] }
        }
        i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3])
      }
    }
    return null
  }

  function checkImageSize(bytes) {
    var size = headerSize(bytes)
    if (size && (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE)) {
      throw toolError("image_too_large", "The image is " + size.width + "x" + size.height + " px; Figma accepts at most " + MAX_IMAGE_SIDE + "x" + MAX_IMAGE_SIDE + ". Downscale it and retry.")
    }
  }

  // getSizeAsync can hang; give up after a deadline instead of holding the page lock.
  function sizeWithin(image) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("getSizeAsync timed out")) }, IMAGE_SIZE_TIMEOUT_MS)
      image.getSizeAsync().then(function (size) { clearTimeout(timer); resolve(size) }, function (error) { clearTimeout(timer); reject(error) })
    })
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
      var w = Number(input.width)
      var hh = Number(input.height)
      // With both dimensions given the natural size isn't needed.
      var size = null
      if (!(w > 0 && hh > 0)) {
        size = { width: 400, height: 300 }
        try {
          size = await sizeWithin(loaded.image)
        } catch (error) {
          // Keep the default size.
        }
      }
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
      if (size) d.naturalSize = size
      return d
    })

  return pendingFetches
})()
