const { runAgent } = (function agentDomain() {
  // ---------------------------------------------------------------- agent loop

  async function runAgent(userText) {
    if (!modelId) {
      add("error", "No model — check that Maximal is running, then Save and reconnect in Settings.");
      return;
    }
    ensureChat(userText);
    const context = selectionContext();
    messages.push({ role: "user", content: [{ type: "text", text: userText + context }] });
    add("user", userText);
    chipSetIdle(true);
    setRunning(true);
    abort = new AbortController();
    let current = null;
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        setActivity("Thinking");
        const reply = await callModel(abort.signal);
        const content = Array.isArray(reply.content) ? reply.content : [];
        messages.push({ role: "assistant", content });
        const text = content.filter((b) => b.type === "text" && b.text.trim()).map((b) => b.text.trim()).join("\n\n");
        const calls = content.filter((b) => b.type === "tool_use");
        if (calls.length === 0 || reply.stop_reason !== "tool_use") {
          if (text) { addAssistant(text, Date.now()); compactNotify(text); }
          if (queue.length === 0) return;
          // Finished with messages waiting: they start the next turn.
          repairHistory();
          messages.push({ role: "user", content: deliverQueued() });
          saveChat();
          continue;
        }
        const results = [];
        current = addStep({ text, calls, key: calls[0].id });
        for (const [i, call] of calls.entries()) {
          if (abort.signal.aborted) throw new DOMException("Stopped", "AbortError");
          const row = current.rows[i];
          row.start();
          setActivity(row.present);
          const out = await runTool(call.name, call.input || {});
          row.done(out.ok, out.ok ? out.result : out.error);
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            content: toolResultContent(out),
            is_error: !out.ok,
          });
        }
        current = null;
        messages.push({ role: "user", content: results.concat(deliverQueued()) });
        saveChat();
      }
      add("note", `Stopped after ${MAX_STEPS} steps.`);
    } catch (error) {
      if (error.name === "AbortError") add("note", "Stopped.");
      else add("error", error.message);
      repairHistory();
    } finally {
      if (current) current.cancel();
      abort = null;
      restoreQueued();
      setRunning(false);
      saveChat();
      if (document.body.classList.contains("compact")) els.cprompt.focus();
      else els.prompt.focus();
    }
  }

  // After a stop or error, make sure every tool_use has a tool_result so the
  // next request is valid.
  function repairHistory() {
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    const calls = (last.content || []).filter((b) => b.type === "tool_use");
    if (calls.length === 0) return;
    messages.push({
      role: "user",
      content: calls.map((c) => ({ type: "tool_result", tool_use_id: c.id, content: "Not run: the user stopped the agent.", is_error: true })),
    });
  }

  return { runAgent };
})();
