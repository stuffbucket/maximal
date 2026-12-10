/**
 * Act as if the menu-bar shell started this sidecar, so `notifyUser` queues
 * notices for it (without a shell it only logs them), and start each test
 * with an empty queue and no dedupe memory.
 */

import { afterEach, beforeEach } from "bun:test"

import { __resetNotifyUserForTests } from "~/lib/notify/notify-user"
import { takePluginNotices } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"

export function useShellTakingNotices(): void {
  const original = state.shellApiKey
  beforeEach(() => {
    state.shellApiKey = "test-shell-key"
    __resetNotifyUserForTests()
    takePluginNotices()
  })
  afterEach(() => {
    state.shellApiKey = original
    __resetNotifyUserForTests()
  })
}
