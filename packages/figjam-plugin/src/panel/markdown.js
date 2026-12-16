const { setMarkdown } = (function markdownDomain() {
  // ---------- markdown (assistant prose): escape first, then a small safe subset.
  const MD_ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const mdEsc = (s) => String(s).replace(/[&<>"']/g, (c) => MD_ESC[c]);
  const mdSafeUrl = (u) => /^(https?:\/\/|mailto:)/i.test(u) && !/[\s<>"]/.test(u);
  const mdLink = (url, label) => `<a class="md-link" href="${mdEsc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;

  function mdInline(src, noAuto) {
    const held = [];
    const hold = (html) => `\u0001${held.push(html) - 1}\u0002`;
    let s = String(src).replace(/[\u0001\u0002]/g, "");
    // Code spans, then links, then bare URLs are held out so emphasis can't touch them.
    s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, __, code) => hold(`<code>${mdEsc(code.trim() || code)}</code>`));
    s = s.replace(/\[([^\]\n]+)\]\(\s*<?([^\s)<>]+)>?(?:\s+"[^"]*")?\s*\)/g, (m, label, url) =>
      mdSafeUrl(url) ? hold(mdLink(url, mdInline(label, true))) : m);
    s = s.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_, url) => hold(mdLink(url, mdEsc(url))));
    if (!noAuto) s = s.replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, (url) => {
      const trail = url.match(/[.,;:!?)\]]+$/);
      let cut = trail ? trail[0] : "";
      // Keep a closing paren that balances one inside the URL (e.g. wikipedia links).
      if (cut.startsWith(")") && (url.split("(").length > url.split(")").length - 1)) cut = cut.slice(1);
      const u = cut ? url.slice(0, -cut.length) : url;
      return hold(mdLink(u, mdEsc(u))) + cut;
    });
    s = mdEsc(s)
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>")
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
      .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, "<em>$1</em>")
      .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>");
    return s.replace(/\u0001(\d+)\u0002/g, (_, i) => held[i]);
  }

  const MD_FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
  const MD_HEAD = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
  const MD_HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
  const MD_QUOTE = /^ {0,3}>/;
  const MD_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const MD_TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const mdIsTable = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && MD_TSEP.test(lines[i + 1]) && lines[i + 1].includes("-");
  const mdStarts = (lines, i) => MD_FENCE.test(lines[i]) || MD_HEAD.test(lines[i]) || MD_HR.test(lines[i]) || MD_QUOTE.test(lines[i]) || MD_ITEM.test(lines[i]) || mdIsTable(lines, i);
  const mdCells = (row) => row.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1").split(/(?<!\\)\|/).map((c) => mdInline(c.trim().replace(/\\\|/g, "|")));
  const mdIndent = (ws) => ws.replace(/\t/g, "    ").length;

  function mdList(lines, i) {
    let html = "";
    const stack = []; // { indent, tag }
    const close = () => { html += `</li></${stack.pop().tag}>`; };
    let blank = false;
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) { blank = true; continue; }
      const m = line.match(MD_ITEM);
      if (m && !MD_HR.test(line)) {
        const indent = mdIndent(m[1]);
        const ordered = /\d/.test(m[2]);
        const tag = ordered ? "ol" : "ul";
        while (stack.length && indent < stack[stack.length - 1].indent) close();
        const top = stack[stack.length - 1];
        if (!top || indent > top.indent + 1) {
          html += `<${tag}${ordered && parseInt(m[2], 10) !== 1 ? ` start="${parseInt(m[2], 10)}"` : ""}><li>`;
          stack.push({ indent, tag });
        } else if (top.tag !== tag) {
          close();
          html += `<${tag}><li>`;
          stack.push({ indent, tag });
        } else html += "</li><li>";
        html += mdInline(m[3]);
        blank = false;
        continue;
      }
      // Continuation text: indented, or a lazy line straight after an item.
      const indented = /^\s{2,}/.test(line);
      if ((!indented && (blank || mdStarts(lines, i))) || MD_FENCE.test(line)) break;
      html += `${blank ? "<br><br>" : "<br>"}${mdInline(line.trim())}`;
      blank = false;
    }
    while (stack.length) close();
    return { html, next: i };
  }

  function renderMarkdown(src) {
    const lines = String(src ?? "").replace(/\r\n?/g, "\n").split("\n");
    let out = "";
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = line.match(MD_FENCE))) {
        const fence = m[1];
        const body = [];
        for (i++; i < lines.length && !new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(lines[i]); i++) body.push(lines[i]);
        i++;
        const lang = m[2] ? ` data-lang="${mdEsc(m[2])}"` : "";
        out += `<div class="md-code"${lang}><pre tabindex="0"><code>${mdEsc(body.join("\n"))}</code></pre><button type="button" class="md-copy" title="Copy code" aria-label="Copy code">${ICON_COPY}</button></div>`;
      } else if ((m = line.match(MD_HEAD))) {
        out += `<${m[1].length <= 2 ? "h3" : "h4"}>${mdInline(m[2])}</${m[1].length <= 2 ? "h3" : "h4"}>`;
        i++;
      } else if (MD_HR.test(line)) {
        out += "<hr>";
        i++;
      } else if (MD_QUOTE.test(line)) {
        const body = [];
        for (; i < lines.length && MD_QUOTE.test(lines[i]); i++) body.push(lines[i].replace(/^ {0,3}> ?/, ""));
        out += `<blockquote>${renderMarkdown(body.join("\n"))}</blockquote>`;
      } else if (mdIsTable(lines, i)) {
        const head = mdCells(line);
        let rows = "";
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) {
          rows += `<tr>${mdCells(lines[i]).map((c) => `<td>${c}</td>`).join("")}</tr>`;
        }
        out += `<div class="md-table" tabindex="0"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
      } else if (MD_ITEM.test(line)) {
        const r = mdList(lines, i);
        out += r.html;
        i = r.next;
      } else {
        const para = [line.trim()];
        for (i++; i < lines.length && lines[i].trim() && !mdStarts(lines, i); i++) para.push(lines[i].trim());
        out += `<p>${para.map(mdInline).join("<br>")}</p>`;
      }
    }
    return out;
  }

  // Render into an element; links open via the sandbox (figma.openExternal), code blocks copy.
  function setMarkdown(el, text) {
    el.classList.add("md");
    el.innerHTML = renderMarkdown(text);
  }
  document.addEventListener("click", async (e) => {
    const a = e.target.closest && e.target.closest(".md a.md-link");
    if (a) {
      e.preventDefault();
      const url = a.getAttribute("href");
      if (mdSafeUrl(url)) post({ type: "open-external", url });
      return;
    }
    const b = e.target.closest && e.target.closest(".md-copy");
    if (!b) return;
    if (!(await copyText(b.parentNode.querySelector("code").textContent))) return;
    b.innerHTML = ICON_CHECK;
    setTimeout(() => { b.innerHTML = ICON_COPY; }, 1200);
  });

  return { setMarkdown };
})();
