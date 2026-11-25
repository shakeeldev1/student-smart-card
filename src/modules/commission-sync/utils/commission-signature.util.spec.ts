import {
  amount2dp,
  commissionEventCanonical,
  commissionPayoutCanonical,
  signCanonical,
  verifyCanonicalSignature,
} from './commission-signature.util';

const SECRET = 'a-shared-secret-of-sixteen-plus';
const NOW = 1_800_000_000;

const eventInput = {
  timestamp: String(NOW),
  eventId: '6f1c2a3e-1111-4222-8333-444455556666',
  eventType: 'commission.accrued',
  beneficiaryType: 'school',
  beneficiaryId: 'school-1',
  sourceType: 'partner_transaction',
  sourceRef: 'tx-9',
  amount: 60,
  occurredAt: '2026-11-24T10:00:00.000Z',
};

describe('commission signatures', () => {
  it('formats money with exactly two decimals', () => {
    expect(amount2dp(60)).toBe('60.00');
    expect(amount2dp(-30)).toBe('-30.00');
    expect(amount2dp(12.5)).toBe('12.50');
  });

  it('builds the exact canonical event string from design 16.2', () => {
    expect(commissionEventCanonical(eventInput)).toBe(
      `${NOW}|6f1c2a3e-1111-4222-8333-444455556666|commission.accrued|school|school-1|partner_transaction|tx-9|60.00|2026-11-24T10:00:00.000Z`,
    );
  });

  it('builds the exact canonical payout string from design 16.3', () => {
    expect(
      commissionPayoutCanonical({
        timestamp: String(NOW),
        eventId: 'payout-1',
        beneficiaryType: 'franchise',
        beneficiaryId: 'area-7',
        amount: 1250.5,
        paidAt: '2026-11-24T12:00:00.000Z',
      }),
    ).toBe(`${NOW}|payout-1|franchise|area-7|1250.50|2026-11-24T12:00:00.000Z`);
  });

  it('accepts a correct signature within the 5 minute window', () => {
    const canonical = commissionEventCanonical(eventInput);
    const signature = signCanonical(SECRET, canonical);
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical, timestamp: String(NOW), signature, nowSeconds: NOW + 299 }),
    ).toEqual({ ok: true });
  });

  it('rejects a timestamp more than 5 minutes away', () => {
    const canonical = commissionEventCanonical(eventInput);
    const signature = signCanonical(SECRET, canonical);
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical, timestamp: String(NOW), signature, nowSeconds: NOW + 301 }),
    ).toEqual({ ok: false, reason: 'stale' });
  });

  it('rejects a timestamp that is not a whole number of seconds', () => {
    const canonical = commissionEventCanonical(eventInput);
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical, timestamp: 'soon', signature: 'x', nowSeconds: NOW }),
    ).toEqual({ ok: false, reason: 'bad_timestamp' });
  });

  it('rejects a signature made with the wrong secret', () => {
    const canonical = commissionEventCanonical(eventInput);
    const signature = signCanonical('another-secret-of-sixteen', canonical);
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical, timestamp: String(NOW), signature, nowSeconds: NOW }),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects a body that was changed after signing (tampered amount)', () => {
    const signature = signCanonical(SECRET, commissionEventCanonical(eventInput));
    const tampered = commissionEventCanonical({ ...eventInput, amount: 600 });
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical: tampered, timestamp: String(NOW), signature, nowSeconds: NOW }),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects a signature of the wrong length without throwing', () => {
    const canonical = commissionEventCanonical(eventInput);
    expect(
      verifyCanonicalSignature({ secret: SECRET, canonical, timestamp: String(NOW), signature: 'abc', nowSeconds: NOW }),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });
});
