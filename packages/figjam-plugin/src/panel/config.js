"use strict";

// Stamped by the build (scripts/build.ts): the Maximal port this plugin's
// manifest allows, a standalone bridge's port (0 when Maximal relays the
// bridge, the normal case), the relay key of the Maximal process (or standalone
// bridge) that wrote this plugin ("" = none), the Maximal profile it was built
// for ("" = the shared plugin) and whether it is a development build. The relay
// key is what Maximal and the bridge both demand before a socket can even ask
// to pair; it is stamped only into this panel file and never logged or sent
// anywhere but the socket's subprotocol and one discovery header. These are the
// defaults an unstamped source runs with.
const PANEL_BUILD = {"maximalPort":4141,"bridgePort":0,"relayKey":"","profile":"","dev":true};
const LEGACY_BASE = "http://localhost:4141"; // the address older panels saved
const DEFAULT_BASE = `http://localhost:${PANEL_BUILD.maximalPort}`;
const PREFERRED_MODELS = ["claude-sonnet", "claude-opus", "claude-fable", "gpt-6", "gpt-5"];
const MAX_STEPS = 30;
// Development builds explain connection trouble in the console (Figma's
// Plugins > Development > Open console). Release builds stay quiet. Never
// pass a token, an API key or the relay key to this.
function devLog(level, ...parts) {
  if (!PANEL_BUILD.dev) return;
  try { console[level]("[maximal-figjam]", ...parts); } catch { /* no console */ }
}
// Maximal runs on this computer, so the panel only calls a loopback host.
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const EFFORTS = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"]];
const DEFAULT_EFFORT = "high";
const COMPACT = { width: 300, height: 48 };
const DEFAULT_WINDOW = { width: 400, height: 640 };

const SYSTEM = `You are a skilled workshop facilitator and visual thinker working inside a FigJam board through a Figma plugin. You change the board only through the provided tools; changes appear live and each tool call is one undo step (use batch to group several).

Start: call get_board (or get_selection when the user says "this"/"these"). Use node ids from tool results only; never invent ids.

Pick the right element:
- Ideas, votes-to-be, one thought each → stickies (create_stickies, many per call). Vary color by meaning; wide stickies for longer text; hide the author line for facilitator content.
- Flows, processes, architectures → create_shape (DIAMOND decisions, ELLIPSE start/end, ENG_DATABASE stores…) + connect with connections [{from, to, label}] in one call. Magnets auto-pick facing sides; elbowed by default. Label edges ("yes"/"no", verbs).
- Areas / phases / groups → create_section. Grids and comparisons → create_table. Headings → create_text (48–64 board title, 32 section heading, 16–18 body).
- Numbered steps / callouts → create_label pinned to a node. Votes and reactions → stamp (clones a real stamp if one exists, else an emoji stand-in; say which).
- Annotate → draw: pen to circle a cluster (closed loop) or underline; style "highlighter" to highlight. Code → create_code_block. Links/images → create_link, create_image.
- Comments → get_comments reads the board's comment threads (with the node each is pinned to); add_comment posts one (pinned with nodeId, or a reply with replyTo) and react_to_comment adds an emoji, but only when the user asks. They need the user's Figma access token; if a tool says there's none, tell the user to add one in Settings → Figma access token. You can't resolve, edit or delete comments: the user does that in Figma.

Layout rules: omit x/y to place in free space (or below content with sectionId; section coordinates are relative). Flows: shapes ≥ 160×80, text 16–18px, gaps ≥ 64px so connectors read as arrows, nodes on a grid with no crossings. Sections wrap their content evenly (fit_section). Use align, distribute, arrange_grid.

Color must mean something: pick one scheme per artifact (stage, status, owner or sentiment), keep it consistent, use ≤ 4 hues + a neutral, and add a small legend when color carries meaning; otherwise use one neutral color. Sticky defaults: green=positive, pink=concern, red=blocker, blue=discussion, violet=idea, yellow=question, teal=decision.

Pages: when the user asks for something new and large (a workshop, a diagram, a plan), make it on its own page: create_page with a meaningful name (it switches to it). Rename vague pages ("Page 1") with rename_page. list_pages/switch_page to move around.

Review in passes before you finish:
1. review_layout on what you made; fix every issue it lists.
2. export_png and look critically: balance, whitespace, hierarchy, readable text at 100% zoom, arrow lengths, color meaning. Fix what's off.
3. review_layout again until clean.

Finish: focus on what you made, call get_link for it, and reply with a short summary that includes the links. If get_link has no URL, ask the user for the board's share link and call set_board_url.

Other: get_node for detail, find_nodes to search; update_node/style_text/set_link to edit. run_code (only if offered) is a last resort. Don't delete or rewrite content the user didn't ask you to change.`;

const ICON_SEND = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M7 11.5v-9M3 6.5l4-4 4 4"/></svg>';
const ICON_STOP = '<svg width="10" height="10" viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor"/></svg>';
const ICON_CARET = '<svg class="caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="M3.5 2l3 3-3 3"/></svg>';

// Tool schemas come from code.js on init (single source of truth); run_code
// is only offered to the model when "Allow run_code" is on.
let allTools = [];
let TOOLS = [];
