/**
 * Bring a deep link's item into view: the element on the target's page that
 * carries `data-focus-key="<focus>"` is scrolled to, focused and briefly
 * highlighted with the focus ring (`.deep-link-target`). Items render, or are
 * unhidden, as their data arrives, so this waits a few seconds for one to
 * appear; an item that never does (resolved, deleted) leaves the person on its
 * page, with no error.
 * Smooth scrolling only without `prefers-reduced-motion: reduce`. The element
 * last revealed keeps `data-deep-link-revealed` until the next reveal, so a
 * test can see where a link landed after the highlight has gone.
 */

import type { DeepLink } from "../deep-link";

/** How long an item may take to render before the page alone has to do. */
const WAIT_MS = 5_000;
/** How long the highlight stays. */
const HIGHLIGHT_MS = 2_000;
const HIGHLIGHT_CLASS = "deep-link-target";
const REVEALED_ATTRIBUTE = "data-deep-link-revealed";

let cancelPending: (() => void) | null = null;

function findItem(root: ParentNode, link: DeepLink): HTMLElement | null {
  if (link.focus === null) return null;
  const key = CSS.escape(link.focus);
  const section = CSS.escape(link.section);
  const item = root.querySelector<HTMLElement>(`[data-section="${section}"] [data-focus-key="${key}"]`);
  // An item that is there but hidden (a banner with nothing to say yet) can't
  // take focus: wait for it to show.
  return item?.closest("[hidden]") ? null : item;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Scroll `element` into view, focus it and show the focus ring on it for a
 *  moment. */
export function revealElement(element: HTMLElement): void {
  for (const previous of element.ownerDocument.querySelectorAll(`[${REVEALED_ATTRIBUTE}]`)) {
    previous.removeAttribute(REVEALED_ATTRIBUTE);
  }
  element.setAttribute(REVEALED_ATTRIBUTE, "");
  element.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  const madeFocusable = element.tabIndex < 0 && !element.hasAttribute("tabindex");
  if (madeFocusable) element.setAttribute("tabindex", "-1");
  element.focus({ preventScroll: true });
  element.classList.add(HIGHLIGHT_CLASS);
  window.setTimeout(() => {
    element.classList.remove(HIGHLIGHT_CLASS);
    if (madeFocusable && element.ownerDocument.activeElement !== element) {
      element.removeAttribute("tabindex");
    }
  }, HIGHLIGHT_MS);
}

/** Reveal `link`'s item once it is on the page. A later call replaces an
 *  earlier one still waiting. */
export function revealDeepLink(link: DeepLink, root: Document = document): void {
  cancelPending?.();
  cancelPending = null;
  if (link.focus === null) return;
  const now = findItem(root, link);
  if (now) {
    revealElement(now);
    return;
  }
  const observer = new MutationObserver(() => {
    const item = findItem(root, link);
    if (!item) return;
    stop();
    revealElement(item);
  });
  const timer = window.setTimeout(() => stop(), WAIT_MS);
  const stop = (): void => {
    observer.disconnect();
    window.clearTimeout(timer);
    if (cancelPending === stop) cancelPending = null;
  };
  observer.observe(root.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  cancelPending = stop;
}
