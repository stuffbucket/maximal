// ---------------------------------------------------------------- state

const $ = (id) => document.getElementById(id);
const els = {
  chatTitle: $("chatTitle"), baseUrl: $("baseUrl"), apiKey: $("apiKey"),
  log: $("log"), ctx: $("ctx"), ctxRow: $("ctxRow"), ctxX: $("ctxX"), netLive: $("netLive"), prompt: $("prompt"), go: $("go"), cgo: $("cgo"), cprompt: $("cprompt"), cactivity: $("cactivity"),
  newChat: $("newChat"), saveSettings: $("saveSettings"), remote: $("remote"),
  allowRunCode: $("allowRunCode"), version: $("version"), versionSep: $("versionSep"), search: $("search"), chatList: $("chatList"), navLabel: $("navLabel"),
  modelBtn: $("modelBtn"), modelLabel: $("modelLabel"), modelMenu: $("modelMenu"), settingsPop: $("settingsPop"),
  menuBtn: $("menuBtn"), mainMenu: $("mainMenu"), menuChats: $("menuChats"), menuSettings: $("menuSettings"),
  bridgeStatus: $("bridgeStatus"), bridgeAct: $("bridgeAct"), rowMenu: $("rowMenu"),
  stage: $("stage"), stack: $("stack"), composer: $("composer"), chats: $("chats"), chatsHandle: $("chatsHandle"),
  collapse: $("collapse"), expand: $("expand"), grip: $("grip"),
  figmaToken: $("figmaToken"), figmaTokenSave: $("figmaTokenSave"), figmaTokenClear: $("figmaTokenClear"),
  figmaTokenStatus: $("figmaTokenStatus"), figmaTokenLink: $("figmaTokenLink"),
};

let settings = { baseUrl: DEFAULT_BASE, apiKey: "", model: "", effort: DEFAULT_EFFORT, remote: false, allowRunCode: false, bridgeToken: "", bridgeClientId: "" };
let pluginInfo = {};
let messages = [];
let selection = [];
let fileInfo = {};
let boardId = "";
let running = false;
let abort = null;
const pendingTools = new Map();
let toolSeq = 0;
let models = []; // [{id, name}]
let modelId = "";
let effort = DEFAULT_EFFORT;
let connState = { text: "Starting the plugin…", state: "", short: "Starting the plugin…" };
// Messages typed while the agent runs: [{ text (sent to the model), raw (typed), el (bubble) }].
let queue = [];
// The user excluded the current selection from the next message (reset when the selection changes).
let ctxExcluded = false;
let selKey = "";

let chat = null; // current chat meta {id, title, createdAt}
let chats = []; // index for this board
let searchResults = null; // null when not searching
let storeOnline = false; // paired bridge socket answering chat requests
