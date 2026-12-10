/**
 * The queue of notices for the menu-bar shell: the shell takes it
 * (POST /settings/api/notices/plugins) every 5 s and shows each notice as an
 * OS notification. Raise a notice with `notifyUser` (~/lib/notify/notify-user),
 * which dedupes it and logs it instead when no shell is running; this module
 * only holds what is waiting.
 */

import consola from "consola"

import type { ShellNotice } from "~/lib/config/settings-types"

/** A notice as the shell receives it. */
export type PluginNoticeView = ShellNotice

/** Older notices are dropped beyond this many (nothing is taking them). */
export const MAX_QUEUED_NOTICES = 20

const queue: Array<ShellNotice> = []

/** Queue one notice for the shell. Callers use `notifyUser`; this is its
 *  last step (and the test notification's). */
export function queueNotice(notice: ShellNotice): void {
  queue.push(notice)
  if (queue.length > MAX_QUEUED_NOTICES) {
    const dropped = queue.splice(0, queue.length - MAX_QUEUED_NOTICES)
    for (const old of dropped) {
      consola.warn(`Notice dropped, nothing took it in time: ${old.message}`)
    }
  }
}

/** Hand over every queued notice, oldest first, and clear the queue. */
export function takePluginNotices(): Array<ShellNotice> {
  return queue.splice(0)
}

/** Drop queued notices that match, before anything takes them. */
export function withdrawNotices(
  matches: (notice: ShellNotice) => boolean,
): void {
  for (let i = queue.length - 1; i >= 0; i--) {
    if (matches(queue[i])) queue.splice(i, 1)
  }
}
