import consola from "consola"
import { events } from "fetch-event-stream"

import { copilotBaseUrl } from "~/lib/config/api-config"
import { sendRequest } from "~/lib/http/send-request"
import { retryWithoutRefusedSampling } from "~/lib/models/modelfile-apply"
import { state } from "~/lib/runtime-state/state"

import type { CopilotCallOptions } from "./upstream-request"

import { chatCompletionsInitiator } from "./agent-initiator"
import {
  buildCopilotHeaders,
  finishUpstreamResponse,
  requireCopilotToken,
} from "./upstream-request"

export type ChatCompletionsStream = ReturnType<typeof events>
export type CreateChatCompletionsReturn =
  | ChatCompletionResponse
  | ChatCompletionsStream

export const createChatCompletions = async (
  payload: ChatCompletionsPayload,
  options: CopilotCallOptions,
): Promise<CreateChatCompletionsReturn> => {
  requireCopilotToken()

  const enableVision = payload.messages.some(
    (x) =>
      typeof x.content !== "string"
      && x.content?.some((x) => x.type === "image_url"),
  )

  const headers = buildCopilotHeaders(state, {
    ...options,
    vision: enableVision,
    initiator: chatCompletionsInitiator(payload),
  })

  consola.log(`<-- model: ${payload.model}`)

  const send = (body: object) =>
    sendRequest(`${copilotBaseUrl(state)}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  const response = await retryWithoutRefusedSampling(
    await send(payload),
    payload,
    send,
  )

  return finishUpstreamResponse<ChatCompletionResponse>(response, {
    stream: Boolean(payload.stream),
    errorMessage: "Failed to create chat completions",
    call: { endpoint: "/chat/completions", model: payload.model },
  })
}

// Streaming types

export interface ChatCompletionChunk {
  id: string
  object: "chat.completion.chunk"
  created: number
  model: string
  choices: Array<Choice>
  system_fingerprint?: string
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    prompt_tokens_details?: {
      cached_tokens: number
    }
    completion_tokens_details?: {
      accepted_prediction_tokens: number
      rejected_prediction_tokens: number
    }
  }
}

export interface Delta {
  content?: string | null
  role?: "user" | "assistant" | "system" | "tool"
  tool_calls?: Array<{
    index: number
    id?: string
    type?: "function"
    function?: {
      name?: string
      arguments?: string
    }
  }>
  reasoning_text?: string | null
  reasoning_opaque?: string | null
}

export interface Choice {
  index: number
  delta: Delta
  finish_reason: "stop" | "length" | "tool_calls" | "content_filter" | null
  logprobs: object | null
}

// Non-streaming types

export interface ChatCompletionResponse {
  id: string
  object: "chat.completion"
  created: number
  model: string
  choices: Array<ChoiceNonStreaming>
  system_fingerprint?: string
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    prompt_tokens_details?: {
      cached_tokens: number
    }
  }
  /** Copilot per-request billing (sibling of usage). */
  copilot_usage?: { total_nano_aiu?: number }
}

interface ResponseMessage {
  role: "assistant"
  content: string | null
  reasoning_text?: string | null
  reasoning_opaque?: string | null
  tool_calls?: Array<ToolCall>
}

interface ChoiceNonStreaming {
  index: number
  message: ResponseMessage
  logprobs: object | null
  finish_reason: "stop" | "length" | "tool_calls" | "content_filter"
}

// Payload types

export interface ChatCompletionsPayload {
  messages: Array<Message>
  model: string
  temperature?: number | null
  top_p?: number | null
  max_tokens?: number | null
  stop?: string | Array<string> | null
  n?: number | null
  stream?: boolean | null

  frequency_penalty?: number | null
  presence_penalty?: number | null
  logit_bias?: Record<string, number> | null
  logprobs?: boolean | null
  response_format?: { type: "json_object" } | null
  seed?: number | null
  tools?: Array<Tool> | null
  tool_choice?:
    | "none"
    | "auto"
    | "required"
    | { type: "function"; function: { name: string } }
    | null
  user?: string | null
  thinking_budget?: number
  reasoning_effort?:
    | "none"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh"
    | "max"
}

export interface Tool {
  type: "function"
  function: {
    name: string
    description?: string
    parameters: Record<string, unknown>
  }
}

export interface Message {
  role: "user" | "assistant" | "system" | "tool" | "developer"
  content: string | Array<ContentPart> | null

  name?: string
  tool_calls?: Array<ToolCall>
  tool_call_id?: string
  reasoning_text?: string | null
  reasoning_opaque?: string | null
}

export interface ToolCall {
  id: string
  type: "function"
  function: {
    name: string
    arguments: string
  }
}

export type ContentPart = TextPart | ImagePart

export interface TextPart {
  type: "text"
  text: string
}

export interface ImagePart {
  type: "image_url"
  image_url: {
    url: string
    detail?: "low" | "high" | "auto"
  }
}
