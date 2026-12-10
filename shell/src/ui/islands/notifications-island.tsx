import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Notifications } from "../features/notifications/Notifications";

/** Mounts Settings → Appearance → Notifications into #notifications-root.
 *  No-op if the mount point is absent. */
export function mountNotifications(): void {
  const el = document.getElementById("notifications-root");
  if (!el) return;
  createRoot(el).render(
    <StrictMode>
      <Notifications />
    </StrictMode>,
  );
}
