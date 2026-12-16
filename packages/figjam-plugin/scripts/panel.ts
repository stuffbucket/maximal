// Shared by the Bun host and Vite (Storybook). No script or stylesheet URLs
// survive assembly: the Figma iframe must be entirely self-contained.
const order = [
  "config.js",
  "state.js",
  "sandbox.js",
  "chat-store.js",
  "chat-list.js",
  "chat-reveal.js",
  "popovers.js",
  "connection.js",
  "composer.js",
  "model-chip.js",
  "models.js",
  "transcript.js",
  "tool-labels.js",
  "disclosures.js",
  "markdown.js",
  "history.js",
  "selection.js",
  "queue.js",
  "agent.js",
  "bridge.js",
  "window-mode.js",
  "events.js",
] as const

type PanelFile = (typeof order)[number] | "index.html" | "styles.css"

export function assemblePanel(read: (name: PanelFile) => string): string {
  return read("index.html")
    .replace("/* styles */\n", () => read("styles.css"))
    .replace("/* scripts */\n", () =>
      order.map((name) => read(name)).join("\n"),
    )
}
