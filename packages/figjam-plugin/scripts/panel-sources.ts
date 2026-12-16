import agentSource from "../src/panel/agent.js" with { type: "text" }
import bridgeSource from "../src/panel/bridge.js" with { type: "text" }
import chatListSource from "../src/panel/chat-list.js" with { type: "text" }
import chatRevealSource from "../src/panel/chat-reveal.js" with { type: "text" }
import chatStoreSource from "../src/panel/chat-store.js" with { type: "text" }
import composerSource from "../src/panel/composer.js" with { type: "text" }
import configSource from "../src/panel/config.js" with { type: "text" }
import connectionSource from "../src/panel/connection.js" with { type: "text" }
import disclosuresSource from "../src/panel/disclosures.js" with { type: "text" }
import eventsSource from "../src/panel/events.js" with { type: "text" }
import historySource from "../src/panel/history.js" with { type: "text" }
import indexSource from "../src/panel/index.html" with { type: "text" }
import markdownSource from "../src/panel/markdown.js" with { type: "text" }
import modelChipSource from "../src/panel/model-chip.js" with { type: "text" }
import modelsSource from "../src/panel/models.js" with { type: "text" }
import popoversSource from "../src/panel/popovers.js" with { type: "text" }
import queueSource from "../src/panel/queue.js" with { type: "text" }
import sandboxSource from "../src/panel/sandbox.js" with { type: "text" }
import selectionSource from "../src/panel/selection.js" with { type: "text" }
import stateSource from "../src/panel/state.js" with { type: "text" }
import stylesSource from "../src/panel/styles.css" with { type: "text" }
import toolLabelsSource from "../src/panel/tool-labels.js" with { type: "text" }
import transcriptSource from "../src/panel/transcript.js" with { type: "text" }
import windowModeSource from "../src/panel/window-mode.js" with { type: "text" }
// Static text imports also work in a compiled Maximal without a source tree.
import { assemblePanel } from "./panel"

const files = {
  "config.js": configSource,
  "state.js": stateSource,
  "sandbox.js": sandboxSource,
  "chat-store.js": chatStoreSource,
  "chat-list.js": chatListSource,
  "chat-reveal.js": chatRevealSource,
  "popovers.js": popoversSource,
  "connection.js": connectionSource,
  "composer.js": composerSource,
  "model-chip.js": modelChipSource,
  "models.js": modelsSource,
  "transcript.js": transcriptSource,
  "tool-labels.js": toolLabelsSource,
  "disclosures.js": disclosuresSource,
  "markdown.js": markdownSource,
  "history.js": historySource,
  "selection.js": selectionSource,
  "queue.js": queueSource,
  "agent.js": agentSource,
  "bridge.js": bridgeSource,
  "window-mode.js": windowModeSource,
  "events.js": eventsSource,
  "index.html": indexSource,
  "styles.css": stylesSource,
}

export const uiSource = assemblePanel((name) => {
  const source: unknown = files[name]
  if (typeof source !== "string")
    throw new TypeError(`Expected panel source text: ${name}`)
  return source
})
