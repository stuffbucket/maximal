import { describe, expect, test } from "bun:test"

import { listenHostname } from "~/lib/start/listen-host"

const ignoredHostWarning =
  "maximal: HOST=0.0.0.0 is no longer read; listening on 127.0.0.1."
  + " To listen on 0.0.0.0, set MAXIMAL_HOST=0.0.0.0 instead."

function collector(): {
  warn: (message: string) => void
  messages: Array<string>
} {
  const messages: Array<string> = []
  return { warn: (message) => messages.push(message), messages }
}

describe("listenHostname", () => {
  test("MAXIMAL_HOST sets the listen address", () => {
    const { warn, messages } = collector()
    expect(listenHostname({ MAXIMAL_HOST: " :: " }, warn)).toBe("::")
    expect(listenHostname({ MAXIMAL_HOST: "" }, warn)).toBe("127.0.0.1")
    expect(listenHostname({}, warn)).toBe("127.0.0.1")
    expect(messages).toEqual([])
  })

  test("HOST alone is not read: loopback, with a warning naming MAXIMAL_HOST", () => {
    const { warn, messages } = collector()
    expect(listenHostname({ HOST: "0.0.0.0" }, warn)).toBe("127.0.0.1")
    expect(messages).toEqual([ignoredHostWarning])
  })

  test("MAXIMAL_HOST wins over HOST without a warning", () => {
    const { warn, messages } = collector()
    expect(listenHostname({ MAXIMAL_HOST: "::", HOST: "0.0.0.0" }, warn)).toBe(
      "::",
    )
    expect(messages).toEqual([])
  })

  test("a loopback or blank HOST changes nothing and does not warn", () => {
    const { warn, messages } = collector()
    expect(listenHostname({ HOST: "127.0.0.1" }, warn)).toBe("127.0.0.1")
    expect(listenHostname({ HOST: " " }, warn)).toBe("127.0.0.1")
    expect(messages).toEqual([])
  })
})

describe("listenHostname default warning", () => {
  test("an ignored HOST warns once per process", () => {
    // Server startup tests may already have consumed this process's warning.
    const probe = `
      import { listenHostname } from "../src/lib/start/listen-host.ts"
      const env = { HOST: "0.0.0.0" }
      console.log(listenHostname(env))
      console.log(listenHostname(env))
    `
    const result = Bun.spawnSync([process.execPath, "-e", probe], {
      cwd: import.meta.dir,
      stderr: "pipe",
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString().trim().split(/\r?\n/)).toEqual([
      "127.0.0.1",
      "127.0.0.1",
    ])
    expect(result.stderr.toString().trim()).toBe(ignoredHostWarning)
  })
})
