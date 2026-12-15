import { Hono } from "hono"

import { observeCopilotUsage } from "~/lib/budget/copilot-windows"
import { forwardError } from "~/lib/errors/error"
import { CopilotUnreachableError } from "~/lib/errors/http-errors"
import { transportFailure } from "~/lib/http/send-request"
import { getCopilotUsage } from "~/services/github/get-copilot-usage"

export const usageRoute = new Hono()

// Never held: the Dashboard shows "can't reach Copilot" from the typed 503
// and retries on its own schedule.
usageRoute.get("/", async (c) => {
  try {
    const usage = await getCopilotUsage()
    observeCopilotUsage(usage)
    return c.json(usage)
  } catch (error) {
    if (transportFailure(error) === "connect") {
      return new CopilotUnreachableError({ cause: error }).getResponse()
    }
    return forwardError(c, error)
  }
})
