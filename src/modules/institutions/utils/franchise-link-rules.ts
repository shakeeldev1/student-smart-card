/**
 * Rules for when a school's franchise link may be set automatically (Q17/Q18).
 *
 * An admin's decision is final: once an admin has set the franchise (to a franchise or to
 * null), approval must not re-link the school automatically. Only a school that has never had
 * an admin decision gets the district match on approval.
 */

export interface FranchiseLinkState {
  franchiseId: string | null;
  franchiseDecidedByAdmin: boolean;
}

/** True when approval may fill in the franchise from the district match. */
export const shouldAutoLinkFranchise = (state: FranchiseLinkState): boolean =>
  !state.franchiseId && !state.franchiseDecidedByAdmin;

/**
 * True when an update is an admin's franchise decision. The field must be present in the
 * request: a request that omits franchiseId leaves the earlier decision untouched.
 */
export const isAdminFranchiseDecision = (dto: { franchiseId?: string | null }): boolean =>
  dto.franchiseId !== undefined;
