import { useEffect, useState } from "react";

import { type DeepLink, readDeepLink } from "../deep-link";

/** The deep link in the window's hash (./deep-link.ts), following it as it
 *  changes. A page opens what it names (`open`) when it is on that page. */
export function useDeepLink(): DeepLink {
  const [link, setLink] = useState<DeepLink>(() => readDeepLink(window.location.hash));
  useEffect(() => {
    const onChange = (): void => setLink(readDeepLink(window.location.hash));
    window.addEventListener("hashchange", onChange);
    // Mounted after the link was followed: read what is there now.
    onChange();
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return link;
}
