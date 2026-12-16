// The bridge pairing token is a bridge-wide credential, so the layout tools only use it when the
// operator opts in: MAXIMAL_FIGJAM_TOKEN (the value) or MAXIMAL_FIGJAM_USE_PAIRING_TOKEN=1 (read
// the bridge's pairing-token file). Where that file lives is the bridge's business, not the client's.

import { pairingTokenPath } from "@stuffbucket/maximal-figjam-bridge/data-dir"
import { envVar } from "@stuffbucket/maximal-figjam-bridge/env"
import { existsSync, readFileSync } from "node:fs"

export function bridgeToken(): string | undefined {
  const token = envVar("MAXIMAL_FIGJAM_TOKEN", "FIGJAM_TOKEN")
  if (token) return token
  if (
    envVar("MAXIMAL_FIGJAM_USE_PAIRING_TOKEN", "FIGJAM_USE_PAIRING_TOKEN")
    !== "1"
  )
    return undefined
  const file = pairingTokenPath()
  return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined
}
