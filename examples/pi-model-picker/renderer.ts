/** Table adapter for Pi's exported ModelSelectorComponent.
 * Disabled rows share the visual scroll window but never enter Pi's model array.
 * Chat selection, filtering, scopes, defaults and refresh stay native.
 */
import { inactiveTypeName, routeName, routeTag } from "./routes"

export interface Rates {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface PickerModel {
  id: string
  name?: string
  provider: string
  baseUrl?: string
  contextWindow?: number
  maxTokens?: number
  reasoning?: boolean
  input?: ReadonlyArray<string>
  cost?: Rates & {
    known?: boolean
    tiers?: ReadonlyArray<Partial<Rates> & { inputTokensAbove: number }>
  }
}

export type Token =
  | "text"
  | "accent"
  | "muted"
  | "dim"
  | "borderMuted"
  | "success"
  | "warning"
  | "error"

/** Host terminal primitives; the extension passes Pi's live theme and width helpers. */
export interface Style {
  fg: (token: Token, text: string) => string
  selected: (text: string) => string
  bold: (text: string) => string
  truncate: (text: string, width: number) => string
  measure: (text: string) => number
}

export interface InactiveModel {
  id: string
  name: string
  type: string
  contextWindow?: number
  maxTokens?: number
  maxInputs?: number
  cost?: PickerModel["cost"]
}

export interface PickerView {
  models: ReadonlyArray<PickerModel>
  inactiveModels?: ReadonlyArray<InactiveModel>
  query?: string
  inactiveIndex?: number
  detailTierCount?: number
  selectedIndex: number
  isCurrent: (model: PickerModel) => boolean
  isDefault: (model: PickerModel) => boolean
  errorMessage?: string
  refreshMessage?: string
  refreshSucceeded?: boolean
}

interface Selector {
  filteredModels: Array<{ model: PickerModel }>
  allModels?: Array<{ model: PickerModel }>
  searchInput?: { getValue?: () => unknown }
  selectedIndex: number
  currentModel?: PickerModel
  listContainer?: { children: Array<Component> }
  isDefaultModel: (model: PickerModel) => boolean
  errorMessage?: unknown
  refreshStatusMessage?: unknown
  refreshStatusSuccess?: unknown
}

interface Component {
  render: (width: number) => Array<string>
  invalidate: () => void
}

type Segment = [text: string, token: Token]
type Align = "left" | "right"

/** Pi's native window size: keep scrolling identical to the built-in picker. */
const MAX_VISIBLE = 10
const RATE_KEYS = ["input", "output", "cacheRead", "cacheWrite"] as const
type RateKey = (typeof RATE_KEYS)[number]
const MIN_NAME_WIDTH = 12
const modelName = (model: PickerModel) => model.name?.trim() || model.id

export function knownCost(model: PickerModel): boolean {
  const cost = model.cost
  if (!cost || cost.known === false) return false
  const rates = RATE_KEYS.map((key) => cost[key])
  return (
    rates.every((value) => Number.isFinite(value) && value >= 0)
    && (cost.known === true || rates.some((value) => value > 0))
  )
}

/** "$5.00", "$0.125", "$0.0015": at least cents, never rounds away a published rate. */
export function formatUsd(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return "—"
  const fixed = value.toFixed(4).replace(/0{1,2}$/u, "")
  return `$${fixed}`
}

export function price(model: PickerModel, key: RateKey): string {
  return knownCost(model) ? formatUsd(model.cost?.[key]) : "—"
}

export function formatTokens(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return "—"
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`
  return `${Math.round(value / 1000)}K`
}

function hasTiers(model: PickerModel): boolean {
  return knownCost(model) && (model.cost?.tiers?.length ?? 0) > 0
}

/** Align complete prices with their headings; the tier marker sits outside the price. */
class DecimalColumn implements Column {
  private readonly priceWidth: number
  private readonly marker: boolean
  private readonly title: string
  private readonly values: ReadonlyArray<{ text: string; tier: boolean }>
  constructor(
    title: string,
    values: ReadonlyArray<{ text: string; tier: boolean }>,
    fixedPrecision = false,
  ) {
    this.title = title
    this.values = values
    // Reserve room for $99 and, in the footer, four fractional digits.
    this.priceWidth = Math.max(
      fixedPrecision ? 8 : 6,
      title.length,
      ...values.map(({ text }) => text.length),
    )
    this.marker = values.some(({ tier }) => tier)
  }

  get width(): number {
    return this.priceWidth + (this.marker ? 1 : 0)
  }

  header(): string {
    return this.title.padStart(this.priceWidth).padEnd(this.width)
  }

  cell(_model: PickerModel, index: number): Array<Segment> {
    const value = this.values.at(index)
    if (!value) return [[" ".repeat(this.width), "dim"]]
    const marker = value.tier ? "*" : " "
    return [
      [
        value.text.padStart(this.priceWidth),
        value.text === "—" ? "dim" : "text",
      ],
      ...(this.marker ? [[marker, "warning"] satisfies Segment] : []),
    ]
  }
}

interface Column {
  readonly width: number
  header: () => string
  cell: (model: PickerModel, index: number) => Array<Segment>
}

class TextColumn implements Column {
  readonly width: number
  private readonly title: string
  private readonly spec: {
    width: number
    value: (model: PickerModel) => [string, Token]
    align?: Align
  }
  constructor(
    title: string,
    spec: {
      width: number
      value: (model: PickerModel) => [string, Token]
      align?: Align
    },
  ) {
    this.title = title
    this.spec = spec
    this.width = spec.width
  }

  header(): string {
    return justify(this.title, this.width, this.spec.align ?? "left")
  }

  cell(model: PickerModel): Array<Segment> {
    const [text, token] = this.spec.value(model)
    return [[justify(text, this.width, this.spec.align ?? "left"), token]]
  }
}

/** Plain-text justification for already width-checked ASCII-ish cells. */
function justify(text: string, width: number, align: Align): string {
  return align === "right" ? text.padStart(width) : text.padEnd(width)
}

const GAP = "  "
const NAME_GAP = "   "
// Current mark and a space: names start in column 2, under the search text
// after Pi's "> " prompt. The selection is shown by the row highlight alone.
const GUTTER = 2
const DEFAULT_TAG = "  default"

interface Layout {
  name: number
  columns: Array<Column>
}

const gapBefore = (index: number) => (index === 0 ? NAME_GAP : GAP)

function rowWidth(layout: Layout): number {
  return layout.columns.reduce(
    (sum, column, index) => sum + gapBefore(index).length + column.width,
    GUTTER + layout.name,
  )
}

function rateColumns(
  models: ReadonlyArray<PickerModel>,
  titles: Record<RateKey, string>,
): Record<RateKey, DecimalColumn> {
  const tier = models.map((model) => hasTiers(model))
  const make = (key: RateKey) =>
    new DecimalColumn(
      titles[key],
      models.map((model, index) => ({
        text: price(model, key),
        tier: tier[index] ?? false,
      })),
    )
  return {
    input: make("input"),
    output: make("output"),
    cacheRead: make("cacheRead"),
    cacheWrite: make("cacheWrite"),
  }
}

/** Width of the longest name (and the default model's tag), so no name is clipped
 * when there is room. Narrow terminals shorten it later in layoutFor; clipped
 * names end in "…" and appear in full in the details panel. */
export function nameWidth(
  models: ReadonlyArray<PickerModel>,
  style: Pick<Style, "measure">,
  isDefault: (model: PickerModel) => boolean = () => false,
): number {
  const widths = models.map((model) =>
    style.measure(
      modelName(model)
        + routeTag(model)
        + (isDefault(model) ? DEFAULT_TAG : ""),
    ),
  )
  return Math.min(44, Math.max("Model".length, ...widths))
}

/** Natural column widths: the model column ends just after the longest name, so
 * prices sit next to names on wide terminals instead of at the far edge. */
function layoutFor(view: PickerView, width: number, style: Style): Layout {
  const models = view.models
  const rates = rateColumns(models, {
    input: "Input",
    output: "Output",
    cacheRead: "Cache rd",
    cacheWrite: "Cache wr",
  })
  const context = new TextColumn("Context", {
    width: 7,
    value: (model) => [formatTokens(model.contextWindow), "muted"],
    align: "right",
  })
  const natural = nameWidth(models, style, view.isDefault)
  const layout: Layout = {
    name: natural,
    columns: [
      context,
      rates.input,
      rates.output,
      rates.cacheRead,
      rates.cacheWrite,
    ],
  }
  // Drop the least important columns first, then shrink names, then prices.
  for (const drop of [rates.cacheWrite, rates.cacheRead, context]) {
    if (rowWidth(layout) <= width) return layout
    layout.columns = layout.columns.filter((column) => column !== drop)
  }
  const overflow = rowWidth(layout) - width
  if (overflow > 0) layout.name = Math.max(MIN_NAME_WIDTH, natural - overflow)
  while (rowWidth(layout) > width && layout.columns.length > 0)
    layout.columns.pop()
  if (rowWidth(layout) > width) layout.name = Math.max(1, width - GUTTER)
  return layout
}

/** Width-aware painting for one render pass. */
class Painter {
  private readonly style: Style
  readonly width: number
  constructor(style: Style, width: number) {
    this.style = style
    this.width = width
  }

  measure(text: string): number {
    return this.style.measure(text)
  }

  /** Pad or shorten plain text to exactly `width` cells. Done here rather than
   * with the host's truncate, which appends a full SGR reset before its ellipsis
   * and would cut the selected row's background short. */
  clip(text: string, width: number): string {
    if (width <= 0) return ""
    if (this.measure(text) <= width)
      return text + " ".repeat(width - this.measure(text))
    let out = ""
    for (const char of text) {
      if (this.measure(out + char) > width - 1) break
      out += char
    }
    out += "…"
    return out + " ".repeat(Math.max(0, width - this.measure(out)))
  }

  text(text: string, token: Token): string {
    return this.style.fg(token, this.style.truncate(text, this.width))
  }

  rule(width: number): string {
    return this.style.fg("borderMuted", "─".repeat(Math.min(this.width, width)))
  }

  bold(text: string, token: Token): string {
    return this.style.bold(this.style.fg(token, text))
  }

  raw(text: string): string {
    return this.style.truncate(text, this.width)
  }

  line(segments: ReadonlyArray<Segment>, selected = false): string {
    const used = segments.reduce((sum, [text]) => sum + this.measure(text), 0)
    const fill = " ".repeat(Math.max(0, this.width - used))
    // Selected rows: dim text is lifted to muted for contrast on the highlight.
    const body = segments
      .map(([text, token]) =>
        this.style.fg(selected && token === "dim" ? "muted" : token, text),
      )
      .join("")
    // Foreground tokens reset only the foreground, so a full-width selection
    // background survives the inner colour changes.
    return this.style.truncate(
      selected ? this.style.selected(body + fill) : body + fill,
      this.width,
    )
  }
}

function headerRow(layout: Layout, paint: Painter): string {
  return paint.line([
    [" ".repeat(GUTTER) + paint.clip("Model", layout.name), "dim"],
    ...layout.columns.map(
      (column, index): Segment => [gapBefore(index) + column.header(), "dim"],
    ),
  ])
}

/** Name plus, for the default model, a quiet "default" tag right after it;
 * together exactly `width` cells. */
function nameCell(
  model: PickerModel,
  width: number,
  context: { view: PickerView; paint: Painter },
): [label: string, tag: string] {
  const { view, paint } = context
  const name = modelName(model)
  const route = routeTag(model)
  const fullTag = route + (view.isDefault(model) ? DEFAULT_TAG : "")
  const tag = width - fullTag.length >= MIN_NAME_WIDTH / 2 ? fullTag : route
  if (!tag || width - tag.length < MIN_NAME_WIDTH / 2)
    return [paint.clip(name, width), ""]
  const label = paint.clip(
    name,
    Math.min(width - tag.length, paint.measure(name)),
  )
  return [label, paint.clip(tag, width - paint.measure(label))]
}

function modelRow(
  model: PickerModel,
  index: number,
  context: { view: PickerView; layout: Layout; paint: Painter },
): string {
  const { view, layout, paint } = context
  const selected =
    view.inactiveIndex === undefined && index === view.selectedIndex
  const [label, tag] = nameCell(model, layout.name, { view, paint })
  const segments: Array<Segment> = [
    [view.isCurrent(model) ? "✓" : " ", "success"],
    [" ", "dim"],
    // Bold keeps the active row distinct even if the highlight is faint.
    selected ? [paint.bold(label, "accent"), "accent"] : [label, "text"],
    [tag, "dim"],
  ]
  for (const [i, column] of layout.columns.entries())
    segments.push([gapBefore(i), "dim"], ...column.cell(model, index))
  return paint.line(segments, selected)
}

function tableRows(
  view: PickerView,
  paint: Painter,
  style: Style,
): Array<string> {
  const layout = layoutFor(view, paint.width, style)
  const rows = [headerRow(layout, paint), paint.rule(rowWidth(layout))]
  const inactive = matchingInactive(view)
  const chatCount = view.models.length
  // The heading scrolls as a list row, rather than adding a line whenever
  // the window crosses into the disabled section.
  const total = chatCount + (inactive.length > 0 ? 1 + inactive.length : 0)
  const focus =
    view.inactiveIndex === undefined ?
      view.selectedIndex
    : chatCount + 1 + view.inactiveIndex
  const start = Math.max(
    0,
    Math.min(focus - Math.floor(MAX_VISIBLE / 2), total - MAX_VISIBLE),
  )
  const end = Math.min(start + MAX_VISIBLE, total)
  for (let index = start; index < end; index++) {
    const model = view.models.at(index)
    if (model) {
      rows.push(modelRow(model, index, { view, layout, paint }))
      continue
    }
    if (index === chatCount) {
      rows.push(
        paint.text("  Maximal non-chat models (not selectable)", "muted"),
      )
      continue
    }
    const item = inactive.at(index - chatCount - 1)
    if (!item) continue
    const marker =
      index === focus && view.inactiveIndex !== undefined ? "› " : "  "
    rows.push(paint.text(`${marker}${item.name} · ${item.type}`, "dim"))
  }
  if (total === 0) rows.push(paint.text("  No matching models", "muted"))
  const fixed = Boolean(view.inactiveModels?.length)
  if (fixed) padRows(rows, MAX_VISIBLE + 2)
  if (start > 0 || end < total) {
    const first = start + 1 - Number(start > chatCount)
    const last = end - Number(end > chatCount)
    rows.push(
      paint.text(`  ${first}–${last} of ${chatCount + inactive.length}`, "dim"),
    )
  } else if (fixed) rows.push("")
  return rows
}

type DetailModel = PickerModel
  & Partial<Pick<InactiveModel, "type" | "maxInputs">>

function statsLine(model: DetailModel, paint: Painter): string {
  const compact = paint.width < 48
  const metric = (label: string, value: string) =>
    `${paint.text(label + " ", "muted")}${paint.bold(value, "text")}`
  const limits = [
    model.contextWindow
      && metric(compact ? "Ctx" : "Context", formatTokens(model.contextWindow)),
    model.maxTokens
      && metric(compact ? "Out" : "Output", formatTokens(model.maxTokens)),
    model.maxInputs && metric("Max inputs", String(model.maxInputs)),
  ]
    .filter(Boolean)
    .join("   ")
  const features = [
    model.reasoning && "Reasoning",
    model.input?.includes("image") && "Images",
  ]
    .filter(Boolean)
    .join(", ")
  if (model.type) {
    const kind = paint.text(inactiveTypeName(model.type), "text")
    const status = paint.text(" (Not selectable)", "muted")
    const metrics = limits ? paint.text(" · ", "muted") + limits : ""
    return paint.raw(`  ${kind}${metrics}${status}`)
  }
  const groups = [
    limits,
    features && paint.text(`(${features})`, "muted"),
  ].filter(Boolean)
  return groups.length > 0 ? paint.raw(`  ${groups.join("  ")}`) : ""
}

function pricingRows(model: PickerModel, paint: Painter): Array<string> {
  const cost = model.cost
  if (!cost || !knownCost(model))
    return [paint.text("  Pricing unknown", "muted")]
  const first = cost.tiers?.[0]?.inputTokensAbove
  const bands: Array<{ label: string; rates: Partial<Rates> }> = [
    {
      label: first ? `≤${formatTokens(first)} input` : "All input",
      rates: cost,
    },
    ...(cost.tiers ?? []).map((tier) => ({
      label: `>${formatTokens(tier.inputTokensAbove)} input`,
      rates: tier,
    })),
  ]
  let title = "USD / 1M tokens"
  let labels = bands.map((band) => band.label)
  const labelWidth = () =>
    Math.max(title.length, ...labels.map((label) => label.length))
  const columns = (titles: ReadonlyArray<string>) =>
    RATE_KEYS.map(
      (key, index) =>
        new DecimalColumn(
          titles[index] ?? key,
          bands.map((band) => ({
            text: formatUsd(band.rates[key]),
            tier: false,
          })),
          true, // Right-align the complete rate, including sub-cent digits.
        ),
    )
  const widthOf = (columns: ReadonlyArray<DecimalColumn>) =>
    2
    + labelWidth()
    + columns.reduce((sum, column) => sum + GAP.length + column.width, 0)
  let shown = columns(["Input", "Output", "Cache read", "Cache write"])
  if (widthOf(shown) > paint.width) {
    title = "USD/1M tok"
    labels = labels.map((label) => label.replace(/ input$/u, ""))
    shown = columns(["In", "Out", "C.rd", "C.wr"])
  }
  while (shown.length > 2 && widthOf(shown) > paint.width)
    shown = shown.slice(0, -1)
  if (widthOf(shown) > paint.width)
    return [
      paint.text(
        `  Input ${price(model, "input")} · Output ${price(model, "output")} per 1M`,
        "muted",
      ),
    ]
  return [
    paint.line([
      [`  ${title.padEnd(labelWidth())}`, "dim"],
      ...shown.map((column): Segment => [GAP + column.header(), "dim"]),
    ]),
    ...labels.map((label, index) =>
      paint.line([
        [`  ${label.padEnd(labelWidth())}`, "muted"],
        ...shown.flatMap(
          (column): Array<Segment> => [
            [GAP, "dim"],
            ...column.cell(model, index),
          ],
        ),
      ]),
    ),
  ]
}

function detailRows(
  model: DetailModel,
  paint: Painter,
  rightEdge: number,
): Array<string> {
  const name = `  ${paint.bold(modelName(model), "text")}`
  const route = routeName(model)
  const routeWidth = paint.measure(route)
  const gap = rightEdge - paint.measure(name) - routeWidth
  const summary = statsLine(model, paint)
  const heading =
    gap >= 2 ?
      [`${name}${paint.text(" ".repeat(gap) + route, "dim")}`, summary, ""]
    : [
        paint.raw(name),
        paint.text(
          " ".repeat(Math.max(0, rightEdge - routeWidth))
            + paint.clip(route, rightEdge),
          "dim",
        ),
        summary,
      ]
  return [...heading, ...pricingRows(model, paint)]
}

function padRows(rows: Array<string>, height: number): void {
  while (rows.length < height) rows.push("")
}

function middleRows(
  view: PickerView,
  rule: string,
  paint: Painter,
): Array<string> {
  const disabledIndex =
    view.inactiveIndex ?? (view.models.length > 0 ? undefined : 0)
  const inactive =
    disabledIndex === undefined ? undefined : (
      matchingInactive(view).at(disabledIndex)
    )
  const selected =
    inactive ?
      { ...inactive, provider: "maximal" }
    : view.models.at(view.selectedIndex)
  let details: Array<string> = []
  if (view.errorMessage)
    details = view.errorMessage
      .split("\n")
      .map((message) => paint.text(`  ${message}`, "error"))
  else if (selected)
    details = detailRows(selected, paint, paint.measure(rule) - 1)
  if (details.length === 0 && !view.inactiveModels?.length) return []
  // Budget against the unfiltered catalog; changing focus or typing a search
  // must not move the list in terminals that anchor the picker to the bottom.
  const reserve =
    5
    + (view.detailTierCount
      ?? maxPricingTiers([...view.models, ...(view.inactiveModels ?? [])]))
  padRows(details, reserve)
  return [rule, ...details.slice(0, reserve)]
}

function maxPricingTiers(
  models: ReadonlyArray<Pick<PickerModel, "cost">>,
): number {
  return models.reduce(
    (max, model) => Math.max(max, model.cost?.tiers?.length ?? 0),
    0,
  )
}

function matchingInactive(view: PickerView): ReadonlyArray<InactiveModel> {
  const terms = view.query?.toLowerCase().trim().split(/\s+/u) ?? []
  return (
    view.inactiveModels?.filter(({ id, name, type }) => {
      const text = `${id} ${name} ${type} maximal`.toLowerCase()
      return terms.every((term) => text.includes(term))
    }) ?? []
  )
}

/** Pure renderer: the whole list area for one snapshot of native picker state. */
export function renderPicker(
  view: PickerView,
  width: number,
  style: Style,
): Array<string> {
  if (width <= 0) return []
  const paint = new Painter(style, width)
  const table = tableRows(view, paint, style)
  const details = middleRows(view, table[1] ?? "", paint)
  const status =
    view.refreshMessage
    && paint.text(
      `  ${view.refreshMessage}`,
      view.refreshSucceeded ? "success" : "muted",
    )
  const refresh =
    status || view.refreshSucceeded || view.inactiveModels?.length ?
      [status || ""]
    : []
  return [...table, ...details, ...refresh]
}

function viewOf(
  selector: Selector,
  inactiveModels: ReadonlyArray<InactiveModel>,
): PickerView | undefined {
  const {
    filteredModels,
    errorMessage,
    refreshStatusMessage,
    refreshStatusSuccess,
  } = selector
  if (
    !Array.isArray(filteredModels)
    || !Array.isArray(selector.listContainer?.children)
    || typeof selector.isDefaultModel !== "function"
    || typeof selector.selectedIndex !== "number"
    || (errorMessage !== undefined && typeof errorMessage !== "string")
    || (refreshStatusMessage !== undefined
      && typeof refreshStatusMessage !== "string")
  )
    return undefined
  const current = selector.currentModel
  const query = selector.searchInput?.getValue?.()
  return {
    models: filteredModels.map((item) => item.model),
    inactiveModels,
    detailTierCount: Math.max(
      maxPricingTiers(
        (selector.allModels ?? filteredModels).map(({ model }) => model),
      ),
      maxPricingTiers(inactiveModels),
    ),
    query: typeof query === "string" ? query : undefined,
    selectedIndex: selector.selectedIndex,
    isCurrent: (model) =>
      model.provider === current?.provider && model.id === current.id,
    isDefault: (model) => selector.isDefaultModel(model),
    errorMessage: errorMessage || undefined,
    refreshMessage: refreshStatusMessage || undefined,
    refreshSucceeded: refreshStatusSuccess === true,
  }
}

type PickerAction =
  | "tui.select.up"
  | "tui.select.down"
  | "tui.select.pageUp"
  | "tui.select.pageDown"
  | "tui.select.confirm"
  | "app.models.save"
  | "tui.input.tab"

type KeyMatches = (data: string, action: PickerAction) => boolean

interface InactiveFocus {
  index: number
  items: Selector["filteredModels"]
  query?: string
}

function navigateIndex(
  matches: (action: PickerAction) => boolean,
  index: number,
  total: number,
) {
  if (matches("tui.select.up")) return index <= 0 ? total - 1 : index - 1
  if (matches("tui.select.down")) return index >= total - 1 ? 0 : index + 1
  if (matches("tui.select.pageUp")) return Math.max(0, index - MAX_VISIBLE)
  if (matches("tui.select.pageDown"))
    return Math.min(total - 1, index + MAX_VISIBLE)
  return undefined
}

/** Returns an ownership-checked undo for /reload and session shutdown. */
export function installPickerRenderer(
  prototype: object,
  style: Style,
  {
    inactiveModels = [],
    keyMatches,
    prepare,
  }: {
    inactiveModels?: ReadonlyArray<InactiveModel>
    keyMatches?: KeyMatches
    prepare?: (selector: object) => void
  } = {},
): () => void {
  // The host exports this class, but updateList's data layout is not public API.
  // Any shape change keeps the native list instead of guessing.
  if (
    !("updateList" in prototype)
    || typeof prototype.updateList !== "function"
  ) {
    throw new Error(
      "This Pi version does not expose the expected model picker renderer",
    )
  }
  const original = prototype.updateList
  const focus = new WeakMap<Selector, InactiveFocus>()
  const pickerView = (selector: Selector) => {
    const view = viewOf(selector, inactiveModels)
    const saved = focus.get(selector)
    if (
      view
      && saved?.items === selector.filteredModels
      && saved.query === view.query
    ) {
      view.inactiveIndex = saved.index
    } else {
      focus.delete(selector)
    }
    return view
  }
  const replacement = function (this: Selector) {
    original.call(this)
    const view = pickerView(this)
    const children = this.listContainer?.children
    if (!view || !children) return
    prepare?.(this)
    children.splice(0, children.length, {
      render: (width) => renderPicker(view, width, style),
      invalidate() {},
    })
  }
  prototype.updateList = replacement
  const undoInput =
    keyMatches && inactiveModels.length > 0 ?
      installInactiveNavigation(prototype, {
        keyMatches,
        pickerView,
        focus,
        render: replacement,
      })
    : undefined
  return () => {
    undoInput?.()
    if (prototype.updateList === replacement) prototype.updateList = original
  }
}

function installInactiveNavigation(
  prototype: object,
  {
    keyMatches,
    pickerView,
    focus,
    render,
  }: {
    keyMatches: KeyMatches
    pickerView: (selector: Selector) => PickerView | undefined
    focus: WeakMap<Selector, InactiveFocus>
    render: (this: Selector) => void
  },
): (() => void) | undefined {
  if (
    !("handleInput" in prototype)
    || typeof prototype.handleInput !== "function"
  )
    return
  const nativeInput = prototype.handleInput
  const handleInput = function (this: Selector, data: string) {
    const view = pickerView(this)
    const matches = (action: PickerAction) => keyMatches(data, action)
    const disabledCount = view ? matchingInactive(view).length : 0
    if (!view || !disabledCount || matches("tui.input.tab")) {
      nativeInput.call(this, data)
      return
    }
    const chatCount = view.models.length
    const inactiveIndex = view.inactiveIndex
    const chatIndex = chatCount ? view.selectedIndex : -1
    const index =
      inactiveIndex === undefined ? chatIndex : chatCount + inactiveIndex
    const next = navigateIndex(matches, index, chatCount + disabledCount)
    if (next === undefined) {
      // Do not let Enter or save-default select the last chat row while focus
      // is on a disabled row. All other input (including search) stays native.
      if (
        inactiveIndex !== undefined
        && (matches("tui.select.confirm") || matches("app.models.save"))
      )
        return
      nativeInput.call(this, data)
      return
    }
    if (next < chatCount) {
      focus.delete(this)
      this.selectedIndex = next
    } else {
      focus.set(this, {
        index: next - chatCount,
        items: this.filteredModels,
        query: view.query,
      })
    }
    render.call(this)
  }
  prototype.handleInput = handleInput
  return () => {
    if (prototype.handleInput === handleInput)
      prototype.handleInput = nativeInput
  }
}
