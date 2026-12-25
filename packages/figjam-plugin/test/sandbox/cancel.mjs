// Stub checks for cancelling a call the bridge gave up on: the sandbox stops
// a batch before its next step, a call still waiting for the page lock never
// runs, and a cancel for an unknown or finished call does nothing.
import fs from "node:fs"
import vm from "node:vm"
import assert from "node:assert"
const src = fs.readFileSync(process.argv[2], "utf8")
const posted = []
const byId = {}
function pd() { const d = {}; return { getPluginData: k => d[k] || "", setPluginData: (k, v) => { d[k] = v } } }
const page = Object.assign({ id: "0:1", type: "PAGE", name: "A", children: [], selection: [], on() {}, off() {}, loadAsync: async () => {} }, pd())
page.findAll = () => []
const root = Object.assign({ name: "Untitled", children: [page] }, pd())
page.parent = root
byId["0:1"] = page
const figma = {
  mixed: Symbol("mixed"), root, currentPage: page, fileKey: "FK1",
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
  showUI() {}, on() {}, notify() {}, commitUndo() {}, viewport: { center: { x: 0, y: 0 }, bounds: { x: 0, y: 0, width: 1, height: 1 }, zoom: 1 },
  ui: { postMessage: m => posted.push(m), resize() {}, reposition() {} },
  getNodeByIdAsync: async id => byId[id] || null, setCurrentPageAsync: async p => { figma.currentPage = p },
}
const ctx = vm.createContext({ figma, __html__: "<html></html>", console, setTimeout, clearTimeout, Promise, Date, Math, JSON })
vm.runInContext(src, ctx)
const ran = []
const gates = []
ctx.ran = ran
ctx.gates = gates
vm.runInContext(`tool("t_step", "test", { tag: str() }, [], async function (input) {
  ran.push(input.tag)
  await new Promise(function (resolve) { gates.push(resolve) })
  return { tag: input.tag }
}, { readOnly: true })`, ctx)
const tick = () => new Promise(r => setImmediate(r))
const result = id => posted.find(m => m.type === "tool-result" && m.id === id)
const send = (id, name, input) => figma.ui.onmessage({ type: "tool", id, name, input, actor: "agent:test" })
const cancel = id => figma.ui.onmessage({ type: "cancel-tool", id })

;(async () => {
  // A batch stops before its next step, with stopOnError either way.
  for (const stopOnError of [true, false]) {
    ran.length = 0; gates.length = 0
    const id = "b" + stopOnError
    const run = send(id, "batch", { stopOnError, calls: [1, 2, 3].map(n => ({ name: "t_step", input: { tag: "s" + n } })) })
    await tick(); await tick()
    assert.deepEqual(ran, ["s1"])
    await cancel(id)
    gates.shift()()
    await run
    assert.deepEqual(ran, ["s1"], "no step may start after the cancel")
    const r = result(id)
    assert.equal(r.ok, false)
    assert.equal(r.code, "cancelled")
    assert.match(r.error, /1 of 3/)
  }

  // A call queued behind a page-lock holder never runs once cancelled.
  ran.length = 0; gates.length = 0
  let release
  const held = ctx.withPageLock(true, () => new Promise(resolve => { release = resolve }))
  await tick()
  const queued = send("q1", "t_step", { tag: "queued" })
  await tick()
  await cancel("q1")
  release()
  await held
  await queued
  assert.deepEqual(ran, [])
  assert.equal(result("q1").code, "cancelled")

  // Unknown and finished ids are ignored, and don't poison a later call.
  await cancel("nope")
  ran.length = 0; gates.length = 0
  const fin = send("f1", "t_step", { tag: "fin" })
  await tick()
  gates.shift()()
  await fin
  await cancel("f1")
  const again = send("f1", "t_step", { tag: "again" })
  await tick()
  gates.shift()()
  await again
  assert.ok(posted.filter(m => m.id === "f1").every(m => m.ok), "a stale cancel must not affect a later call")
  assert.deepEqual(ran, ["fin", "again"])
  console.log("all cancel checks passed")
})().catch(e => { console.error(e); process.exit(1) })
