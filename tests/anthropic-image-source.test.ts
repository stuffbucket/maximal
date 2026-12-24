import { describe, expect, it } from "bun:test"

import type {
  AnthropicImageBlock,
  AnthropicMessagesPayload,
} from "~/lib/models/anthropic-types"
import type { ContentPart } from "~/services/copilot/create-chat-completions"
import type { ResponseInputMessage } from "~/services/copilot/create-responses"

import {
  anthropicImageUrl,
  fileImageRefusal,
  findFileImageSource,
} from "~/routes/messages/image-source"
import { translateToOpenAI } from "~/routes/messages/non-stream-translation"
import { translateAnthropicMessagesToResponsesPayload } from "~/routes/messages/responses-translation"

// An Anthropic image block carries one of three sources. The translators send
// a `base64` source as a data URL and a `url` source as the URL itself; a
// `file` source (Anthropic's Files API) has no upstream counterpart, so the
// route refuses it before translating (`findFileImageSource`).

const SHOT_URL = "https://example.com/shot.png"
const PNG_B64 = { type: "base64", media_type: "image/png", data: "aGk=" }
const PNG_DATA_URL = "data:image/png;base64,aGk="
const URL_SOURCE = { type: "url", url: SHOT_URL }
const FILE_SOURCE = { type: "file", file_id: "file_abc" }

const block = (source: unknown): AnthropicImageBlock =>
  ({ type: "image", source }) as AnthropicImageBlock

const payload = (messages: Array<unknown>): AnthropicMessagesPayload =>
  ({
    model: "gpt-4.1",
    max_tokens: 1024,
    messages,
  }) as unknown as AnthropicMessagesPayload

const userImage = (source: unknown) =>
  payload([
    {
      role: "user",
      content: [
        { type: "text", text: "what is this?" },
        { type: "image", source },
      ],
    },
  ])

const toolResultImage = (source: unknown) =>
  payload([
    {
      role: "assistant",
      content: [
        { type: "tool_use", id: "call_1", name: "screenshot", input: {} },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_1",
          content: [{ type: "image", source }],
        },
      ],
    },
  ])

describe("anthropicImageUrl", () => {
  it("turns a base64 source into a data URL", () => {
    expect(anthropicImageUrl(block(PNG_B64))).toBe(PNG_DATA_URL)
  })

  it("passes a url source through as it is", () => {
    expect(anthropicImageUrl(block(URL_SOURCE))).toBe(SHOT_URL)
  })

  it("never builds a data URL out of a file source", () => {
    // Only token counting can reach this: the sending routes refuse a file
    // source first. Whatever it returns must not look like image data.
    const url = anthropicImageUrl(block(FILE_SOURCE))
    expect(url).not.toContain("data:")
    expect(url).not.toContain("undefined")
  })
})

describe("findFileImageSource", () => {
  it("finds a file source on a user image", () => {
    expect(findFileImageSource(userImage(FILE_SOURCE))).toBe("file_abc")
  })

  it("finds a file source inside a tool result", () => {
    expect(findFileImageSource(toolResultImage(FILE_SOURCE))).toBe("file_abc")
  })

  it("answers the first of several", () => {
    const both = payload([
      {
        role: "user",
        content: [
          block({ type: "file", file_id: "file_1" }),
          block({ type: "file", file_id: "file_2" }),
        ],
      },
    ])
    expect(findFileImageSource(both)).toBe("file_1")
  })

  it("leaves base64 and url sources alone", () => {
    expect(findFileImageSource(userImage(PNG_B64))).toBeUndefined()
    expect(findFileImageSource(userImage(URL_SOURCE))).toBeUndefined()
    expect(findFileImageSource(toolResultImage(URL_SOURCE))).toBeUndefined()
  })

  it("handles plain-string content and a tool result with string content", () => {
    expect(
      findFileImageSource(
        payload([
          { role: "user", content: "hello" },
          {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: "call_1", content: "done" },
            ],
          },
        ]),
      ),
    ).toBeUndefined()
  })

  it("names the file in the refusal", () => {
    expect(fileImageRefusal("file_abc")).toContain("file_abc")
  })
})

describe("a url image source through the translators", () => {
  it("Chat: reaches upstream as the URL, not a broken data URL", () => {
    const [message] = translateToOpenAI(userImage(URL_SOURCE)).messages
    const parts = message.content as Array<ContentPart>
    expect(parts).toEqual([
      { type: "text", text: "what is this?" },
      { type: "image_url", image_url: { url: SHOT_URL } },
    ])
  })

  it("Chat: a base64 source is still a data URL", () => {
    const [message] = translateToOpenAI(userImage(PNG_B64)).messages
    const parts = message.content as Array<ContentPart>
    expect(parts[1]).toEqual({
      type: "image_url",
      image_url: { url: PNG_DATA_URL },
    })
  })

  it("Responses: a user image reaches upstream as the URL", () => {
    const result = translateAnthropicMessagesToResponsesPayload(
      userImage(URL_SOURCE),
    )
    const [message] = result.input as Array<ResponseInputMessage>
    expect(message.content).toEqual([
      { type: "input_text", text: "what is this?" },
      { type: "input_image", image_url: SHOT_URL, detail: "auto" },
    ])
  })

  it("Responses: a tool-result image reaches upstream as the URL", () => {
    const result = translateAnthropicMessagesToResponsesPayload(
      toolResultImage(URL_SOURCE),
    )
    const output = (result.input as Array<Record<string, unknown>>).find(
      (item) => item.type === "function_call_output",
    )
    expect(output?.output).toEqual([
      { type: "input_image", image_url: SHOT_URL, detail: "auto" },
    ])
  })
})
