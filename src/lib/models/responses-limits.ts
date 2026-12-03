/** The fewest output tokens Maximal asks for when it translates a
 *  `/v1/messages` request to the Responses API: a lower `max_tokens` is
 *  raised to this, so reasoning has room. */
export const RESPONSES_MIN_OUTPUT_TOKENS = 12_800
