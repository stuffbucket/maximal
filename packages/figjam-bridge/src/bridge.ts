#!/usr/bin/env bun
import {
  buildPlugin,
  defaultOutDir,
} from "@stuffbucket/maximal-figjam-plugin/build"
import path from "node:path"

import type { BridgeHandle } from "./server"

import { envVar } from "./env"
import { processIsAlive, startBridge } from "./server"

const IDLE_MS = 30 * 60 * 1000

// Only the foreground CLI owns this policy. An embedded bridge belongs to its app.
export function standaloneLifetime(bridge: BridgeHandle, owner: number) {
  let idleSince = performance.now()
  let detached = owner <= 1
  return {
    detach() {
      detached = true
    },
    check(now = performance.now()) {
      const { boards, pending } = bridge.status()
      if (boards.length > 0 || pending.length > 0) {
        idleSince = now
        return
      }
      if (detached || !processIsAlive(owner)) return "owner exited"
      if (now - idleSince >= IDLE_MS) return "idle for 30 minutes"
    },
  }
}

if (import.meta.main) {
  const owner = process.ppid
  const bridge = await startBridge()
  const lifetime = standaloneLifetime(bridge, owner)
  const timer = setInterval(() => {
    const reason = lifetime.check()
    if (reason) void stop(reason)
  }, 2000)
  async function stop(reason: string) {
    clearInterval(timer)
    console.log(`Stopping standalone FigJam bridge ${process.pid}: ${reason}`)
    await bridge.stop()
  }
  process.on("SIGHUP", () => lifetime.detach())
  process.once("SIGINT", () => void stop("Ctrl+C"))
  process.once("SIGTERM", () => void stop("SIGTERM"))
  console.log(
    `Standalone FigJam bridge PID ${process.pid}, owner PID ${owner}, port ${bridge.port}. Ctrl+C stops it, including active boards. Without boards or pairing requests it stops after owner exit or 30 minutes idle.`,
  )
  const output = envVar("MAXIMAL_FIGJAM_PLUGIN_OUT", "FIGJAM_PLUGIN_OUT")
  const outDir =
    output?.trim() ?
      path.resolve(output)
    : path.join(
        path.dirname(defaultOutDir()),
        "standalone",
        String(bridge.port),
      )
  try {
    await buildPlugin({
      outDir,
      bridgePort: bridge.port,
      relayKey: bridge.relayKey,
    })
    console.log(
      `Figma development plugin for this bridge: ${path.join(outDir, "manifest.json")} (after a bridge restart, run the plugin again)`,
    )
  } catch (error) {
    await stop("plugin build failed")
    process.exitCode = 1
    console.error(
      `Could not write the Figma development plugin to ${outDir}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
