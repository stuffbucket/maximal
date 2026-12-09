import type {
  ApplyConfigLibraryOptions,
  ConfigLibraryConflict,
} from "./config-types"

type Ownership = "ours" | "other-maximal" | null

interface ApplyState {
  appliedBlock: "foreign" | "unreadable" | null
  appliedId: string
  appliedOwner: Ownership
  markerOwner: Ownership
  metaUnreadable: boolean
  reclaimableId: string | null
  stateEntryOwner: Ownership
  stateOwner: Ownership
  stateUnreadable: boolean
  topUnreadable: boolean
}

export interface ApplyDecision {
  allowedOtherMaximal: true | string | null
  conflict: ConfigLibraryConflict | null
}

export function decideApply(
  state: ApplyState,
  options: ApplyConfigLibraryOptions,
): ApplyDecision {
  const allowedOtherMaximal: ApplyDecision["allowedOtherMaximal"] =
    options.overrideOtherMaximal === true ? true : state.reclaimableId
  const decision = (conflict: ConfigLibraryConflict | null) => ({
    allowedOtherMaximal,
    conflict,
  })
  if (state.metaUnreadable || state.topUnreadable || state.stateUnreadable) {
    return decision("cleanup-required")
  }
  if (
    state.stateOwner === "other-maximal"
    && state.stateEntryOwner !== state.stateOwner
  ) {
    return decision("cleanup-required")
  }
  if (options.overrideOtherMaximal !== true) {
    const markerBlocked =
      state.markerOwner === "other-maximal" && state.reclaimableId === null
    const appliedBlocked =
      state.appliedOwner === "other-maximal"
      && state.appliedId !== state.reclaimableId
    if (markerBlocked || appliedBlocked) {
      return decision("other-maximal-config")
    }
  }
  if (state.appliedBlock === "unreadable") {
    return decision("unreadable-profile")
  }
  if (
    state.appliedBlock === "foreign"
    && options.overrideForeignGateway !== true
  ) {
    return decision("foreign-gateway-profile")
  }
  return decision(null)
}
