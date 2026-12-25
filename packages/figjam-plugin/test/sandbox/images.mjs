// Stub checks for create_image: the natural size is only read when needed and
// a hung getSizeAsync can't hold the page lock; oversized images are refused
// before figma.createImage sees them.
import fs from "node:fs"
import vm from "node:vm"
import assert from "node:assert"
const src = fs.readFileSync(process.argv[2], "utf8")
const posted = []
const byId = {}
let seq = 100
function pd() { const d = {}; return { getPluginData: k => d[k] || "", setPluginData: (k, v) => { d[k] = v } } }
const page = Object.assign({ id: "0:1", type: "PAGE", name: "A", children: [], selection: [], on() {}, off() {}, loadAsync: async () => {} }, pd())
page.findAll = () => []
page.appendChild = n => { page.children.push(n); n.parent = page }
const root = Object.assign({ name: "Untitled", children: [page] }, pd())
page.parent = root
byId["0:1"] = page
function newNode(type) {
  const n = Object.assign({ id: "9:" + seq++, type, name: type, x: 0, y: 0, width: 100, height: 100, visible: true, locked: false, fills: [], strokes: [],
    resize(w, h) { this.width = w; this.height = h } }, pd())
  Object.defineProperty(n, "absoluteBoundingBox", { get() { return { x: n.x, y: n.y, width: n.width, height: n.height } } })
  Object.defineProperty(n, "absoluteTransform", { get() { return [[1, 0, n.x], [0, 1, n.y]] } })
  byId[n.id] = n
  page.appendChild(n)
  return n
}
let sizeCalls = 0
let sizeBehavior = () => Promise.resolve({ width: 1000, height: 500 })
let created = 0
const figma = {
  mixed: Symbol("mixed"), root, currentPage: page, fileKey: "FK1",
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
  base64Decode: b64 => new Uint8Array(Buffer.from(b64, "base64")),
  createImage: () => { created++; return { hash: "h" + created, getSizeAsync: () => { sizeCalls++; return sizeBehavior() } } },
  createRectangle: () => newNode("RECTANGLE"),
  showUI() {}, on() {}, notify() {}, commitUndo() {}, viewport: { center: { x: 0, y: 0 }, bounds: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1 },
  ui: { postMessage: m => posted.push(m), resize() {}, reposition() {} },
  getNodeByIdAsync: async id => byId[id] || null, setCurrentPageAsync: async p => { figma.currentPage = p },
}
const ctx = vm.createContext({ figma, __html__: "<html></html>", console, setTimeout, clearTimeout, Promise, Date, Math, JSON })
vm.runInContext(src, ctx)
let cid = 0
async function call(name, input) {
  const id = "c" + cid++
  await figma.ui.onmessage({ type: "tool", id, name, input, actor: "agent:test" })
  return posted.find(m => m.type === "tool-result" && m.id === id)
}
function png(width, height) {
  const b = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b)
  b.writeUInt32BE(13, 8); b.write("IHDR", 12); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20)
  return b.toString("base64")
}
function jpeg(width, height) {
  // SOI, an APP0 segment to skip, then SOF0 carrying the size.
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00, 0, 0, 0, 0])
  b.writeUInt16BE(height, 13); b.writeUInt16BE(width, 15)
  return b.toString("base64")
}
function gif(width, height) {
  const b = Buffer.alloc(30)
  b.write("GIF89a"); b.writeUInt16LE(width, 6); b.writeUInt16LE(height, 8)
  return b.toString("base64")
}

;(async () => {
  // width and height given: the natural size is never asked for.
  let r = await call("create_image", { base64: png(100, 50), width: 300, height: 200 })
  assert.ok(r.ok, r.error)
  assert.equal(sizeCalls, 0)
  assert.equal(r.result.width, 300); assert.equal(r.result.height, 200)

  // One side given: the other follows the natural aspect ratio.
  r = await call("create_image", { base64: png(100, 50), width: 300 })
  assert.ok(r.ok, r.error)
  assert.equal(sizeCalls, 1)
  assert.equal(r.result.height, 150)

  // A size that never settles falls back to the default after the deadline
  // and doesn't hold the page lock.
  sizeBehavior = () => new Promise(() => {})
  ctx.setTimeout = fn => setTimeout(fn, 10)
  const hung = await Promise.race([call("create_image", { base64: png(100, 50) }), new Promise(r => setTimeout(r, 500)).then(() => "stuck")])
  ctx.setTimeout = setTimeout
  assert.notEqual(hung, "stuck", "create_image waited on a hung getSizeAsync")
  assert.ok(hung.ok, hung.error)
  assert.deepEqual({ ...hung.result.naturalSize }, { width: 400, height: 300 })
  assert.equal((await call("list_pages", {})).ok, true, "page lock still held")
  sizeBehavior = () => Promise.resolve({ width: 1000, height: 500 })

  // Over 4096 px: refused with a clear code, before figma.createImage.
  const before = created
  for (const [label, b64] of [["png", png(5000, 100)], ["jpeg", jpeg(100, 4097)], ["gif", gif(4097, 10)]]) {
    r = await call("create_image", { base64: b64, width: 10, height: 10 })
    assert.equal(r.ok, false, label)
    assert.equal(r.code, "image_too_large", label)
    assert.match(r.error, /4096/, label)
  }
  assert.equal(created, before, "createImage must not see an oversized image")

  // Exactly 4096 is fine, and so are bytes whose header can't be read.
  for (const b64 of [png(4096, 4096), jpeg(4096, 10), Buffer.from("not an image at all, just bytes").toString("base64")]) {
    r = await call("create_image", { base64: b64, width: 10, height: 10 })
    assert.ok(r.ok, r.error)
  }
  console.log("all image checks passed")
})().catch(e => { console.error(e); process.exit(1) })
