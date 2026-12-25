import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dir, "..")
const SCRIPT = `
  import { awaitContainment } from "./src/lib/start/containment"
  console.log("waiting")
  awaitContainment()
  console.log("started", process.env.MAXIMAL_SIDECAR_AWAIT_CONTAINMENT ?? "unset")
`

function start(env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, "-e", SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let output = ""
  return {
    child,
    readUntil: async (text: string): Promise<string> => {
      while (!output.includes(text)) {
        const { done, value } = await reader.read()
        if (done) break
        output += decoder.decode(value)
      }
      return output
    },
  }
}

describe("awaitContainment", () => {
  test("is the first thing runServer does", () => {
    const source = fs.readFileSync(
      path.join(ROOT, "src/lib/start/run-server.ts"),
      "utf8",
    )
    const body = source
      .slice(source.indexOf("export async function runServer("))
      .split("\n")
      .slice(1)
      .find((line) => !line.trim().startsWith("//"))
    expect(body?.trim()).toBe("awaitContainment()")
  })

  test("blocks until the app writes to stdin, then drops the variable", async () => {
    const { child, readUntil } = start({
      MAXIMAL_SIDECAR_AWAIT_CONTAINMENT: "1",
    })
    await readUntil("waiting")
    const early = await Promise.race([
      readUntil("started"),
      Bun.sleep(300).then(() => "still waiting"),
    ])
    expect(early).toBe("still waiting")

    void child.stdin.write("\n")
    await child.stdin.flush()
    expect(await child.exited).toBe(0)
    expect(await readUntil("started")).toContain("started unset")
  })

  test("exits when stdin closes without a go-ahead", async () => {
    const { child, readUntil } = start({
      MAXIMAL_SIDECAR_AWAIT_CONTAINMENT: "1",
    })
    await readUntil("waiting")
    await child.stdin.end()
    expect(await child.exited).toBe(1)
    expect(await readUntil("started")).not.toContain("started")
  })

  test("does not wait outside the Windows app", async () => {
    const { child, readUntil } = start({
      MAXIMAL_SIDECAR_AWAIT_CONTAINMENT: "",
    })
    expect(await child.exited).toBe(0)
    expect(await readUntil("started")).toContain("started")
  })
})
