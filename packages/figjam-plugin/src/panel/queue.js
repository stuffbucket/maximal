const { queueMessage, deliverQueued, restoreQueued } = (function queueDomain() {
  // ---------------------------------------------------------------- queue
  //
  // Messages sent while the agent runs show right away marked "Queued" and are
  // delivered at the next step boundary (as text after the tool results), or
  // as a new turn if the agent finishes first.

  function queueMessage(text) {
    const el = add("user", text);
    el.classList.add("queued");
    const tag = document.createElement("span");
    tag.className = "queued-tag";
    tag.textContent = "Queued";
    el.append(tag);
    queue.push({ text: text + selectionContext(), raw: text, el });
  }

  function deliverQueued() {
    const items = queue.splice(0);
    for (const q of items) {
      q.el.classList.remove("queued");
      const tag = q.el.querySelector(".queued-tag");
      if (tag) tag.remove();
    }
    return items.map((q) => ({ type: "text", text: q.text }));
  }

  // The run ended before delivery: take the bubbles back, return the text to the input.
  function restoreQueued() {
    const items = queue.splice(0);
    if (items.length === 0) return;
    for (const q of items) q.el.remove();
    const back = items.map((q) => q.raw).join("\n\n");
    els.prompt.value = els.prompt.value.trim() ? `${back}\n\n${els.prompt.value}` : back;
    autosize();
  }

  return { queueMessage, deliverQueued, restoreQueued };
})();
