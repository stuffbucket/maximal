async function setCode(block, code, language) {
  if (language) block.codeLanguage = oneOf(LANGUAGES, language, "language")
  if (typeof code === "string") {
    // FigJam renders code in Source Code Pro Medium and won't take text until it's loaded.
    try {
      await figma.loadFontAsync(CODE_FONT)
    } catch (error) {
      // Try anyway; the error below is clearer if it still fails.
    }
    block.code = code
  }
}

tool("create_code_block", "Create a code block with syntax highlighting.",
  {
    code: str(),
    language: str(LANGUAGES.join(", ") + " (default PLAINTEXT)."),
    sectionId: SECTION_ID,
    x: X,
    y: Y,
  }, ["code"],
  async function (input) {
    var block = figma.createCodeBlock()
    await setCode(block, String(input.code || ""), input.language || "PLAINTEXT")
    await place(block, input)
    return describe(block)
  })

tool("create_link",
  "Create a link preview (unfurled card, or an embed for supported providers like YouTube/Figma) from a URL.",
  { url: str(), sectionId: SECTION_ID, x: X, y: Y }, ["url"],
  async function (input) {
    if (typeof figma.createLinkPreviewAsync !== "function") throw new Error("This Figma version has no createLinkPreviewAsync.")
    var node = await figma.createLinkPreviewAsync(String(input.url))
    await place(node, input)
    return describe(node)
  })
