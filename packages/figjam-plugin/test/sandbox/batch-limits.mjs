// Stub checks for batch's limits: 200 calls at most, no nesting, no empty list.
import fs from "node:fs"
import vm from "node:vm"
import assert from "node:assert"
const src = fs.readFileSync(process.argv[2], "utf8")
const posted = []
function pd() { const d = {}; return { getPluginData: k => d[k] || "", setPluginData: (k, v) => { d[k] = v } } }
const page = Object.assign({ id: "0:1", type: "PAGE", name: "A", children: [], selection: [], on() {}, off() {}, loadAsync: async () => {} }, pd())
page.findAll = () => []
const root = Object.assign({ name: "Untitled", children: [page] }, pd())
page.parent = root
const figma = {
  mixed: Symbol("mixed"), root, currentPage: page, fileKey: "FK1",
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
  showUI() {}, on() {}, notify() {}, commitUndo() {}, viewport: { center: { x: 0, y: 0 }, bounds: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1 },
  ui: { postMessage: m => posted.push(m), resize() {}, reposition() {} },
  getNodeByIdAsync: async () => null, setCurrentPageAsync: async p => { figma.currentPage = p },
}
const ctx = vm.createContext({ figma, __html__: "<html></html>", console, setTimeout, clearTimeout, Promise, Date, Math, JSON })
vm.runInContext(src, ctx)
let ran = 0
ctx.count = () => { ran++ }
vm.runInContext(`tool("t_count", "test", {}, [], async function () { count(); return {} }, { readOnly: true })`, ctx)
let n = 0
async function call(input) {
  const id = "c" + n++
  await figma.ui.onmessage({ type: "tool", id, name: "batch", input, actor: "agent:test" })
  return posted.find(m => m.type === "tool-result" && m.id === id)
}
const step = { name: "t_count", input: {} }

;(async () => {
  const over = await call({ calls: Array.from({ length: 201 }, () => step) })
  assert.equal(over.ok, false)
  assert.match(over.error, /At most 200 calls/)
  assert.equal(ran, 0, "an oversized batch must not run any call")

  const exact = await call({ calls: Array.from({ length: 200 }, () => step) })
  assert.ok(exact.ok, exact.error)
  assert.equal(exact.result.completed, 200)
  assert.equal(ran, 200)

  assert.equal((await call({ calls: [] })).ok, false)
  const nested = await call({ calls: [{ name: "batch", input: { calls: [step] } }] })
  assert.equal(nested.result.results[0].ok, false)
  assert.match(nested.result.results[0].error, /can't be nested/)
  console.log("all batch limit checks passed")
})().catch(e => { console.error(e); process.exit(1) })
