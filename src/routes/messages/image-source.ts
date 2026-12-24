/**
 * How an Anthropic image block's source reaches an upstream that isn't
 * Anthropic's: the one place the translators (`non-stream-translation.ts`,
 * `responses-translation.ts`) turn a source into a URL, so each covers every
 * source the block can carry.
 *
 * `base64` becomes a data URL and `url` passes through as it is (nothing is
 * fetched). A `file` source names an upload on Anthropic's Files API, which no
 * upstream behind a translated transport can read: the route refuses it
 * before translating (`findFileImageSource`), so the translators never send
 * one.
 */

import type {
  AnthropicImageBlock,
  AnthropicMessagesPayload,
} from "~/lib/models/anthropic-types"

export function anthropicImageUrl(block: AnthropicImageBlock): string {
  const { source } = block
  if (source.type === "base64") {
    return `data:${source.media_type};base64,${source.data}`
  }
  if (source.type === "url") return source.url
  // Reached only by token counting, which translates a request to count it and
  // sends nothing. Not image data, and not something to send.
  return `file:${source.file_id}`
}

/** The first `file` image source in `payload`, by its file id. */
export function findFileImageSource(
  payload: AnthropicMessagesPayload,
): string | undefined {
  for (const message of payload.messages) {
    if (typeof message.content === "string") continue
    for (const block of message.content) {
      const fileId = fileIdOf(block)
      if (fileId !== undefined) return fileId
      if (block.type !== "tool_result" || typeof block.content === "string") {
        continue
      }
      for (const inner of block.content) {
        const innerId = fileIdOf(inner)
        if (innerId !== undefined) return innerId
      }
    }
  }
  return undefined
}

function fileIdOf(block: { type: string }): string | undefined {
  if (block.type !== "image") return undefined
  const { source } = block as AnthropicImageBlock
  return source.type === "file" ? source.file_id : undefined
}

export const fileImageRefusal = (fileId: string): string =>
  `This image points at an uploaded file (${fileId}), which this model can't read. Send the image itself (base64 or a URL).`
