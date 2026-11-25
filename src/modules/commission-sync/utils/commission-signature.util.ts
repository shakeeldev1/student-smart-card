import { createHmac, timingSafeEqual } from 'crypto';

/** Maximum clock difference accepted for a signed request (design 16.2). */
export const COMMISSION_SIGNATURE_MAX_SKEW_SECONDS = 300;

/** Money in a signed string always has exactly two decimals, so both sides sign the same text. */
export const amount2dp = (value: number): string => Number(value).toFixed(2);

export interface CommissionEventSignatureInput {
  timestamp: string;
  eventId: string;
  eventType: string;
  beneficiaryType: string;
  beneficiaryId: string;
  sourceType: string;
  sourceRef: string;
  amount: number;
  occurredAt: string;
}

export interface CommissionPayoutSignatureInput {
  timestamp: string;
  eventId: string;
  beneficiaryType: string;
  beneficiaryId: string;
  amount: number;
  paidAt: string;
}

/** Canonical string for SSC to card-system commission events (design 16.2). */
export const commissionEventCanonical = (input: CommissionEventSignatureInput): string =>
  [
    input.timestamp,
    input.eventId,
    input.eventType,
    input.beneficiaryType,
    input.beneficiaryId,
    input.sourceType,
    input.sourceRef,
    amount2dp(input.amount),
    input.occurredAt,
  ].join('|');

/** Canonical string for card-system to SSC paid notices (design 16.3). */
export const commissionPayoutCanonical = (input: CommissionPayoutSignatureInput): string =>
  [
    input.timestamp,
    input.eventId,
    input.beneficiaryType,
    input.beneficiaryId,
    amount2dp(input.amount),
    input.paidAt,
  ].join('|');

/** Lowercase hex HMAC-SHA256 of the canonical string. */
export const signCanonical = (secret: string, canonical: string): string =>
  createHmac('sha256', secret).update(canonical).digest('hex');

export type SignatureCheck =
  | { ok: true }
  | { ok: false; reason: 'bad_timestamp' | 'stale' | 'bad_signature' };

/**
 * Checks the timestamp window and the signature. The comparison is timing-safe.
 * `nowSeconds` is injectable so tests can pin the clock.
 */
export const verifyCanonicalSignature = (args: {
  secret: string;
  canonical: string;
  timestamp: string;
  signature: string;
  nowSeconds: number;
}): SignatureCheck => {
  const timestampSeconds = Number(args.timestamp);
  if (!Number.isInteger(timestampSeconds)) {
    return { ok: false, reason: 'bad_timestamp' };
  }
  if (Math.abs(args.nowSeconds - timestampSeconds) > COMMISSION_SIGNATURE_MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'stale' };
  }

  const expected = Buffer.from(signCanonical(args.secret, args.canonical), 'utf8');
  const provided = Buffer.from(args.signature.toLowerCase(), 'utf8');
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { ok: false, reason: 'bad_signature' };
  }
  return { ok: true };
};
