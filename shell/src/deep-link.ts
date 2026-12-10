/**
 * Deep links into the main window: the location hash a notification's target
 * opens (`NoticeTarget`, src/lib/config/settings-types.ts; the hash format is
 * src/lib/notify/target.ts). `#<section>[/<sub>…][?focus=<item>&open=<what>]`:
 * the section picks the page, a sub-path picks a page inside it
 * (`#connectors/figjam`), `focus` names an item on it to scroll to and
 * highlight, and `open` opens that item's detail or the request waiting on it.
 *
 * `DEEP_LINK_ROUTES` is the table of what this window resolves; the sidecar's
 * notice codes are checked against it (tests/notice-codes.test.ts). A target
 * whose item is gone lands on the page that held it.
 */

import type {
  NoticeOpen,
  NoticeSurface,
  NoticeTarget,
} from "../../src/lib/config/settings-types";
import { parseTargetHash } from "../../src/lib/notify/target";

import { canonicalSection } from "./section-alias";

/** Every section id the window routes on (`#<id>`): the top tabs and the
 *  sections inside them. */
export const SECTIONS = [
  "account",
  "integrations",
  "models-keys",
  "appearance",
  "system",
  "dashboard",
  "sessions",
  "rules",
  "apps",
  "connectors",
  "endpoint",
  "api-clients",
  "models",
  "diagnostics",
] as const;

export type SectionId = (typeof SECTIONS)[number];

export function isSectionId(value: string): value is SectionId {
  return (SECTIONS as ReadonlyArray<string>).includes(value);
}

/** One page a deep link can reach. `path` is a pattern: `:name` matches one
 *  segment. `focus` says what a focus names there (items carry it as
 *  `data-focus-key`); `open` lists what the page can open. */
export interface DeepLinkRoute {
  surface: NoticeSurface;
  path: string;
  focus?: "rule" | "modelfile" | "api-key" | "app" | "card";
  open?: ReadonlyArray<NoticeOpen>;
}

export const DEEP_LINK_ROUTES: ReadonlyArray<DeepLinkRoute> = [
  // The Copilot refusal banner (`upstream-rejection`).
  { surface: "settings", path: "account", focus: "card" },
  { surface: "settings", path: "integrations" },
  // An app's row in Apps (HarnessRow).
  { surface: "settings", path: "apps", focus: "app" },
  { surface: "settings", path: "connectors" },
  // The connector's page (ConnectorsPanel); `request` opens the question it
  // is waiting on (ConnectorStatusBlock).
  { surface: "settings", path: "connectors/:id", open: ["detail", "request"] },
  { surface: "settings", path: "endpoint" },
  // An API key's card (ConnectionCard).
  { surface: "settings", path: "api-clients", focus: "api-key" },
  { surface: "settings", path: "models-keys" },
  // A Modelfile's row; `detail` opens its dialog (Modelfiles).
  { surface: "settings", path: "models", focus: "modelfile", open: ["detail"] },
  // A card on Appearance (`notifications`).
  { surface: "settings", path: "appearance", focus: "card" },
  { surface: "settings", path: "system" },
  // System's Open Config button (`config`).
  { surface: "settings", path: "diagnostics", focus: "card" },
  // A rule's row in the Rules window (Limits).
  { surface: "rules", path: "rules", focus: "rule" },
  { surface: "rules", path: "rules/model/:id" },
  { surface: "dashboard", path: "dashboard" },
  { surface: "sessions", path: "sessions" },
];

function matches(pattern: string, path: string): boolean {
  const want = pattern.split("/");
  const have = path.split("/");
  return want.length === have.length && want.every((part, i) => part.startsWith(":") || part === have[i]);
}

/** The route `target` reaches, or null when this window can't resolve it
 *  (an unknown page, a focus the page has no items for, or something it
 *  can't open). */
export function resolveDeepLink(target: NoticeTarget): DeepLinkRoute | null {
  const route = DEEP_LINK_ROUTES.find(
    (candidate) => candidate.surface === target.surface && matches(candidate.path, target.path),
  );
  if (!route) return null;
  if (target.focus !== undefined && route.focus === undefined) return null;
  if (target.open !== undefined && !(route.open ?? []).includes(target.open)) return null;
  return route;
}

/** What the current hash asks for: its section (canonical), the rest of its
 *  path, the item to focus and what to open. */
export interface DeepLink {
  section: string;
  rest: ReadonlyArray<string>;
  focus: string | null;
  open: NoticeOpen | null;
}

export function readDeepLink(hash: string): DeepLink {
  const { segments, focus, open } = parseTargetHash(hash);
  const [section = "", ...rest] = segments;
  return { section: canonicalSection(section), rest, focus, open };
}

/** The hash's path alone, without the focus and open query
 *  (`#connectors/figjam?open=request` → `#connectors/figjam`). */
export function hashWithoutQuery(hash: string): string {
  const queryAt = hash.indexOf("?");
  return queryAt === -1 ? hash : hash.slice(0, queryAt);
}
