/**
 * Whether Settings' Models tab is on screen. main.ts sets it on every
 * navigation (`showSection`); the Modelfiles section keeps its live event
 * stream open only while it is, and closes it when the person leaves the
 * tab. Shown until told otherwise: Storybook and the UI harness's component
 * pages render the section on its own, with no tabs around it.
 */
let shown = true;
const listeners = new Set<() => void>();

export function modelsShown(): boolean {
  return shown;
}

export function setModelsShown(next: boolean): void {
  if (next === shown) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** For `useSyncExternalStore`: `listener` runs on each change. */
export function subscribeModelsShown(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
