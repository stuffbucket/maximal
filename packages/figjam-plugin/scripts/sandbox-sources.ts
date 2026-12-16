import arrangeSource from "../src/sandbox/arrange.js" with { type: "text" }
import boardTreeSource from "../src/sandbox/board-tree.js" with { type: "text" }
import changesSource from "../src/sandbox/changes.js" with { type: "text" }
import chatsSource from "../src/sandbox/chats.js" with { type: "text" }
import codeAndLinksSource from "../src/sandbox/code-and-links.js" with { type: "text" }
import commentsSource from "../src/sandbox/comments.js" with { type: "text" }
import connectorsSource from "../src/sandbox/connectors.js" with { type: "text" }
import convertSource from "../src/sandbox/convert.js" with { type: "text" }
import copyStyleSource from "../src/sandbox/copy-style.js" with { type: "text" }
import createSource from "../src/sandbox/create.js" with { type: "text" }
import dispatchSource from "../src/sandbox/dispatch.js" with { type: "text" }
import executionSource from "../src/sandbox/execution.js" with { type: "text" }
import exportPngSource from "../src/sandbox/export-png.js" with { type: "text" }
import fontCalibrationSource from "../src/sandbox/font-calibration.js" with { type: "text" }
import geometrySource from "../src/sandbox/geometry.js" with { type: "text" }
import imagesSource from "../src/sandbox/images.js" with { type: "text" }
import layoutReviewSource from "../src/sandbox/layout-review.js" with { type: "text" }
import linksSource from "../src/sandbox/links.js" with { type: "text" }
import markupSource from "../src/sandbox/markup.js" with { type: "text" }
import messagesSource from "../src/sandbox/messages.js" with { type: "text" }
import mindMapsSource from "../src/sandbox/mind-maps.js" with { type: "text" }
import nodesSource from "../src/sandbox/nodes.js" with { type: "text" }
import pagesSource from "../src/sandbox/pages.js" with { type: "text" }
import paletteSource from "../src/sandbox/palette.js" with { type: "text" }
import penSource from "../src/sandbox/pen.js" with { type: "text" }
import readSource from "../src/sandbox/read.js" with { type: "text" }
import registrySource from "../src/sandbox/registry.js" with { type: "text" }
import sortStickiesSource from "../src/sandbox/sort-stickies.js" with { type: "text" }
import stampsSource from "../src/sandbox/stamps.js" with { type: "text" }
// Static text imports also work in a compiled Maximal without a source tree.
import startupSource from "../src/sandbox/startup.js" with { type: "text" }
import structureSource from "../src/sandbox/structure.js" with { type: "text" }
import tablesSource from "../src/sandbox/tables.js" with { type: "text" }
import textStylesSource from "../src/sandbox/text-styles.js" with { type: "text" }
import typographySource from "../src/sandbox/typography.js" with { type: "text" }
import updateSource from "../src/sandbox/update.js" with { type: "text" }
import versionSource from "../src/sandbox/version.js" with { type: "text" }
import viewSource from "../src/sandbox/view.js" with { type: "text" }

// Preserve registration order and classic-script scope for shared bindings.
export const codeSource = [
  startupSource,
  paletteSource,
  nodesSource,
  typographySource,
  geometrySource,
  registrySource,
  readSource,
  pagesSource,
  createSource,
  tablesSource,
  mindMapsSource,
  codeAndLinksSource,
  imagesSource,
  connectorsSource,
  penSource,
  stampsSource,
  linksSource,
  commentsSource,
  layoutReviewSource,
  updateSource,
  textStylesSource,
  structureSource,
  fontCalibrationSource,
  arrangeSource,
  viewSource,
  exportPngSource,
  convertSource,
  copyStyleSource,
  sortStickiesSource,
  executionSource,
  dispatchSource,
  markupSource,
  boardTreeSource,
  changesSource,
  versionSource,
  chatsSource,
  messagesSource,
]
  .map((source: unknown) => {
    if (typeof source !== "string")
      throw new TypeError("Expected sandbox source text")
    return source
  })
  .join("\n")
