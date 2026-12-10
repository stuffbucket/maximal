import { readProfileLibrary } from "~/apps/claude-desktop/profile-library"

const MAX_PROFILE_NAME = 64

/** A bounded, control-free name for UI display; profile files are user data. */
export function appliedProfileDisplayName(dir: string): string | null {
  try {
    const profile = readProfileLibrary(dir).profiles.find(
      (entry) => entry.applied,
    )
    if (!profile) return null
    const clean = profile.name.replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    const characters = Array.from(clean)
    return characters.length > MAX_PROFILE_NAME ?
        `${characters.slice(0, MAX_PROFILE_NAME - 1).join("")}…`
      : clean || null
  } catch {
    return null
  }
}
