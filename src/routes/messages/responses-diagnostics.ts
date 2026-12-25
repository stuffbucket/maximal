import type { ConsolaInstance } from "consola"

import type {
  AnthropicResponse,
  AnthropicStreamEventData,
} from "~/lib/models/anthropic-types"
import type { ResponsesPayload } from "~/services/copilot/create-responses"

import { asRecord } from "~/lib/http/untrusted-frame"

function bytes(value: unknown): number {
  return typeof value === "string" ? Buffer.byteLength(value) : 0
}

function category(value: unknown, allowed: Array<string>) {
  if (value === null || value === undefined) return null
  return typeof value === "string" && allowed.includes(value) ? value : "other"
}

/** One fixed-size observation per translated Responses request. Never retain
 * frames or item identifiers, even for deduplication. */
export class ResponsesDiagnostics {
  private readonly start = performance.now()
  private readonly effort
  private replayBytes = 0
  private requestBytes: number | null = null
  private firstReasoningMs: number | null = null
  private firstTextMs: number | null = null
  private reasoningItems = 0
  private encryptedBytes = 0
  private summaryBytes = 0
  private signatures = 0
  private signatureBytes = 0
  private termination: string | null = null
  private incompleteReason: string | null = null
  private finished = false

  private readonly compact: boolean
  private readonly logger: Pick<ConsolaInstance, "debug">

  constructor(
    payload: ResponsesPayload,
    compact: boolean,
    logger: Pick<ConsolaInstance, "debug">,
  ) {
    this.logger = logger
    this.compact = compact
    this.effort = category(payload.reasoning?.effort, [
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ])
    if (Array.isArray(payload.input)) {
      for (const item of payload.input) {
        if (item.type === "reasoning" || item.type === "compaction") {
          this.replayBytes += bytes(item.encrypted_content)
        }
      }
    }
  }

  readonly serialized = (size: number) => {
    this.requestBytes = size
  }

  private elapsed() {
    return Math.round(performance.now() - this.start)
  }

  private countItem(value: unknown) {
    const item = asRecord(value)
    if (item?.type !== "reasoning") return
    this.reasoningItems++
    this.encryptedBytes += bytes(item.encrypted_content)
    if (Array.isArray(item.summary)) {
      for (const part of item.summary)
        this.summaryBytes += bytes(asRecord(part)?.text)
    }
  }

  private terminal(value: unknown, status?: string) {
    const result = asRecord(value)
    this.termination =
      status
      ?? category(result?.status, [
        "completed",
        "incomplete",
        "failed",
        "cancelled",
      ])
    this.incompleteReason = category(
      asRecord(result?.incomplete_details)?.reason,
      ["max_output_tokens", "content_filter"],
    )
    // Terminal snapshots commonly repeat every output_item.done.
    if (!this.reasoningItems && Array.isArray(result?.output)) {
      for (const item of result.output) this.countItem(item)
    }
  }

  upstream(value: unknown) {
    const frame = asRecord(value)
    if (!frame) return
    const type = frame.type
    if (typeof type !== "string") return
    if (
      type.startsWith("response.reasoning")
      || asRecord(frame.item)?.type === "reasoning"
    ) {
      this.firstReasoningMs ??= this.elapsed()
    }
    if (type === "response.output_item.done") this.countItem(frame.item)
    if (
      type === "response.completed"
      || type === "response.incomplete"
      || type === "response.failed"
      || type === "response.cancelled"
    ) {
      this.terminal(frame.response, type.slice(9))
      if (this.reasoningItems) this.firstReasoningMs ??= this.elapsed()
    }
    if (type === "error") this.termination = "failed"
  }

  translated(event: AnthropicStreamEventData) {
    if (event.type !== "content_block_delta") return
    if (event.delta.type === "signature_delta") {
      this.signatures++
      this.signatureBytes += bytes(event.delta.signature)
    } else if (event.delta.type === "text_delta" && event.delta.text) {
      this.firstTextMs ??= this.elapsed()
    }
  }

  ordinary(result: unknown, message: AnthropicResponse) {
    this.terminal(result)
    for (const block of message.content) {
      if (block.type === "thinking" && block.signature) {
        this.signatures++
        this.signatureBytes += bytes(block.signature)
      }
    }
    this.finish("json")
  }

  finish(transport: "json" | "sse", failure?: "cancelled" | "error") {
    if (this.finished) return
    this.finished = true
    const measured =
      !failure
      && (this.termination === "completed"
        || this.termination === "incomplete"
        || (transport === "json" && !this.termination))
    this.logger.debug("Responses diagnostics", {
      transport,
      effort: this.effort,
      compact: this.compact,
      termination:
        failure
        ?? this.termination
        ?? (transport === "sse" ? "truncated" : null),
      incompleteReason: this.incompleteReason,
      requestBytes: this.requestBytes,
      replayBytes: this.replayBytes,
      firstReasoningMs: this.firstReasoningMs,
      firstTextMs: this.firstTextMs,
      reasoningItems: measured ? this.reasoningItems : null,
      encryptedBytes: measured ? this.encryptedBytes : null,
      summaryBytes: measured ? this.summaryBytes : null,
      signatures: measured ? this.signatures : null,
      signatureBytes: measured ? this.signatureBytes : null,
    })
  }
}
