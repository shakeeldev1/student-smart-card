import { MAX_PRODUCT_VARIANT, MIN_PRODUCT_VARIANT } from '../insurance/coverage.util';

/**
 * Registration fee derived from the chosen EFU product variant (Takaful plan):
 * variant 1 = 1,000, variant 2 = 2,000, … variant 10 = 10,000 (PKR). The fee is
 * always derived from the stored variant so the two can never drift.
 */
export const REGISTRATION_FEE_PER_VARIANT = 1_000;

/**
 * Fee for a membership-only registration (no takaful plan). The admin can change it in
 * payment settings; this is the value used until they do.
 */
export const DEFAULT_MEMBERSHIP_FEE = 500;

/** Fee (PKR) for a variant, or null when the variant is missing/out of range. */
export function registrationFeeForVariant(variant?: number | null): number | null {
  const n = Number(variant);
  if (!Number.isInteger(n) || n < MIN_PRODUCT_VARIANT || n > MAX_PRODUCT_VARIANT) {
    return null;
  }
  return n * REGISTRATION_FEE_PER_VARIANT;
}

/** The registration types that can be charged a membership fee. */
export type RegistrationKind = 'student' | 'individual' | 'employee';

/** The per-type membership fee and commission switch columns on payment settings. */
export interface MembershipSettings {
  membershipFeeStudent: number;
  membershipFeeIndividual: number;
  membershipFeeEmployee: number;
  membershipCommissionStudent: boolean;
  membershipCommissionIndividual: boolean;
  membershipCommissionEmployee: boolean;
}

/** The membership fee set by the admin for one registration type (default when no settings row). */
export function membershipFeeFor(
  settings: Partial<MembershipSettings> | null | undefined,
  kind: RegistrationKind,
): number {
  const fee = settings?.[MEMBERSHIP_FEE_FIELD[kind]];
  return typeof fee === 'number' ? fee : DEFAULT_MEMBERSHIP_FEE;
}

/** Whether commission is paid on the membership fees of one registration type. */
export function membershipCommissionOn(
  settings: Partial<MembershipSettings> | null | undefined,
  kind: RegistrationKind,
): boolean {
  return settings?.[MEMBERSHIP_COMMISSION_FIELD[kind]] === true;
}

const MEMBERSHIP_FEE_FIELD = {
  student: 'membershipFeeStudent',
  individual: 'membershipFeeIndividual',
  employee: 'membershipFeeEmployee',
} as const;

const MEMBERSHIP_COMMISSION_FIELD = {
  student: 'membershipCommissionStudent',
  individual: 'membershipCommissionIndividual',
  employee: 'membershipCommissionEmployee',
} as const;

/**
 * The fee a registration owes: the membership fee when it has no plan variant, otherwise the
 * plan's registration fee. Null only for a plan variant that is out of range.
 */
export function registrationOrMembershipFee(
  variant: number | null | undefined,
  membershipFee: number,
): number | null {
  if (variant === null || variant === undefined) return membershipFee;
  return registrationFeeForVariant(variant);
}
