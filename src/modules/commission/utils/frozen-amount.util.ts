/**
 * A commission amount is "unset" when it has never been priced: null, or 0 because
 * the rate was not configured when the payment was confirmed.
 *
 * Only unset amounts may be re-priced later. Once a non-zero amount is frozen on a
 * payment, a rate change must never rewrite it (Phase 0 of the commission design).
 */
export const isUnsetAmount = (amount: number | null | undefined): boolean =>
  amount == null || amount === 0;
