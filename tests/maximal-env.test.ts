import { describe, expect, spyOn, test } from "bun:test"

import { adoptMaximalEnv, readMaximalEnv } from "~/lib/platform/maximal-env"

function collector(): {
  warn: (message: string) => void
  messages: Array<string>
} {
  const messages: Array<string> = []
  return { warn: (message) => messages.push(message), messages }
}

describe("readMaximalEnv", () => {
  test("the new name wins and does not warn", () => {
    const { warn, messages } = collector()
    expect(
      readMaximalEnv(
        "MAXIMAL_CONFIG_DIR",
        { MAXIMAL_CONFIG_DIR: "/new" },
        warn,
      ),
    ).toBe("/new")
    expect(messages).toEqual([])
  })

  test("the deprecated name is used when the new one is unset, with a warning", () => {
    const { warn, messages } = collector()
    expect(
      readMaximalEnv("MAXIMAL_CONFIG_DIR", { COPILOT_API_HOME: "/old" }, warn),
    ).toBe("/old")
    expect(messages).toEqual([
      "maximal: COPILOT_API_HOME is deprecated; set MAXIMAL_CONFIG_DIR instead.",
    ])
  })

  test("a blank new name falls back to the deprecated one", () => {
    const { warn, messages } = collector()
    expect(
      readMaximalEnv(
        "MAXIMAL_GITHUB_OAUTH_APP",
        { MAXIMAL_GITHUB_OAUTH_APP: "  ", COPILOT_API_OAUTH_APP: " opencode " },
        warn,
      ),
    ).toBe("opencode")
    expect(messages).toHaveLength(1)
  })

  test("both set and different: the new name wins, with a warning", () => {
    const { warn, messages } = collector()
    expect(
      readMaximalEnv(
        "MAXIMAL_GITHUB_ENTERPRISE_URL",
        {
          MAXIMAL_GITHUB_ENTERPRISE_URL: "ghe.new.example",
          COPILOT_API_ENTERPRISE_URL: "ghe.old.example",
        },
        warn,
      ),
    ).toBe("ghe.new.example")
    expect(messages).toEqual([
      "maximal: MAXIMAL_GITHUB_ENTERPRISE_URL and COPILOT_API_ENTERPRISE_URL"
        + " are both set and differ; using MAXIMAL_GITHUB_ENTERPRISE_URL."
        + " COPILOT_API_ENTERPRISE_URL is deprecated; unset it.",
    ])
  })

  test("both set to the same value does not warn", () => {
    const { warn, messages } = collector()
    expect(
      readMaximalEnv(
        "MAXIMAL_CONFIG_DIR",
        { MAXIMAL_CONFIG_DIR: "/same", COPILOT_API_HOME: "/same" },
        warn,
      ),
    ).toBe("/same")
    expect(messages).toEqual([])
  })

  test("empty or blank everywhere is unset, without a warning", () => {
    const { warn, messages } = collector()
    expect(readMaximalEnv("MAXIMAL_CONFIG_DIR", {}, warn)).toBeUndefined()
    expect(
      readMaximalEnv(
        "MAXIMAL_CONFIG_DIR",
        { MAXIMAL_CONFIG_DIR: "", COPILOT_API_HOME: " " },
        warn,
      ),
    ).toBeUndefined()
    expect(messages).toEqual([])
  })
})

describe("adoptMaximalEnv", () => {
  test("moves deprecated values to the new names and removes the old ones", () => {
    const { warn, messages } = collector()
    const env: Record<string, string | undefined> = {
      COPILOT_API_HOME: "/old-home",
      COPILOT_API_OAUTH_APP: "opencode",
      MAXIMAL_GITHUB_ENTERPRISE_URL: "ghe.new.example",
      COPILOT_API_ENTERPRISE_URL: "ghe.old.example",
      HOST: "0.0.0.0",
      PATH: "/bin",
    }
    adoptMaximalEnv(env, warn)
    // HOST is not one of Maximal's names, so it is left alone.
    expect(env).toEqual({
      MAXIMAL_CONFIG_DIR: "/old-home",
      MAXIMAL_GITHUB_OAUTH_APP: "opencode",
      MAXIMAL_GITHUB_ENTERPRISE_URL: "ghe.new.example",
      HOST: "0.0.0.0",
      PATH: "/bin",
    })
    expect(messages).toHaveLength(3)
    // Adopted names resolve without another warning.
    adoptMaximalEnv(env, warn)
    expect(messages).toHaveLength(3)
  })
})

describe("warnOncePerProcess", () => {
  // The preload's afterEach restores spies, so the test installs its own.
  test("prints each message to stderr once", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {})
    const env = { COPILOT_API_OAUTH_APP: "once" }
    expect(readMaximalEnv("MAXIMAL_GITHUB_OAUTH_APP", env)).toBe("once")
    expect(readMaximalEnv("MAXIMAL_GITHUB_OAUTH_APP", env)).toBe("once")
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0]?.[0]).toBe(
      "maximal: COPILOT_API_OAUTH_APP is deprecated; set MAXIMAL_GITHUB_OAUTH_APP instead.",
    )
  })
})
