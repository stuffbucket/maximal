const { toolLabel } = (function toolLabelsDomain() {
  // ---- tool labels: present while running, past when done, "Couldn't …" on error.
  const VERB_FORMS = Object.fromEntries(("create Creating Created|update Updating Updated|delete Deleting Deleted|set Setting Set|get Getting Got|find Finding Found|search Searching Searched|list Listing Listed|switch Switching Switched|rename Renaming Renamed|edit Editing Edited|connect Connecting Connected|draw Drawing Drew|stamp Stamping Stamped|review Reviewing Reviewed|fit Fitting Fitted|style Styling Styled|duplicate Duplicating Duplicated|group Grouping Grouped|ungroup Ungrouping Ungrouped|move Moving Moved|unlock Unlocking Unlocked|calibrate Calibrating Calibrated|reorder Reordering Reordered|align Aligning Aligned|distribute Distributing Distributed|arrange Arranging Arranged|focus Focusing Focused|select Selecting Selected|export Exporting Exported|convert Converting Converted|copy Copying Copied|sort Sorting Sorted|run Running Ran|read Reading Read")
    .split("|").map((s) => { const [v, ing, ed] = s.split(" "); return [v, [ing, ed]]; }));
  const TOOL_VERB = { get_board: "read", get_selection: "read", get_node: "read", find_nodes: "search", board_tree: "read", viewport: "set", batch: "run" };
  const TOOL_OBJECT = {
    get_board: "the board", get_selection: "the selection", get_node: "a node", find_nodes: "the board", list_pages: "pages",
    get_link: "a link", set_link: "a link", set_board_url: "the board link", export_png: "a PNG", review_layout: "the layout",
    connect: "shapes", draw: "", stamp: "", batch: "a batch", run_code: "code", read_markup: "markup", board_tree: "the board tree",
    viewport: "the viewport", focus: "the view", calibrate_fonts: "fonts", unlock_all: "everything", move_to: "nodes", fit_section: "a section",
  };

  function countOf(input) {
    for (const v of Object.values(input || {})) if (Array.isArray(v)) return v.length;
    return 0;
  }

  function toolLabel(name, input, phase) {
    const parts = String(name).split("_");
    const verb = TOOL_VERB[name] || parts[0];
    const forms = VERB_FORMS[verb];
    if (!forms) return phase === "fail" ? `${humanize(name)} failed` : humanize(name);
    let obj = name in TOOL_OBJECT ? TOOL_OBJECT[name] : parts.slice(1).join(" ");
    if (!(name in TOOL_OBJECT) && obj) {
      const n = countOf(input);
      if (n > 1) obj = `${n} ${obj}`;
      else if (!/s$/.test(obj)) obj = `${/^[aeiou]/.test(obj) ? "an" : "a"} ${obj}`;
    }
    const head = phase === "fail" ? `Couldn't ${verb}` : forms[phase === "ing" ? 0 : 1];
    return obj ? `${head} ${obj}` : head;
  }

  return { toolLabel };
})();
