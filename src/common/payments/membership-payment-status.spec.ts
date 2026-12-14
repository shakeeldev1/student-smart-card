import { confirmedPaymentOwnerIds, withMembershipPaymentStatus } from './membership-payment-status';

describe('withMembershipPaymentStatus', () => {
  it('marks a membership row with whether its fee is confirmed', () => {
    const rows = [
      { id: 'm1', planOptIn: false },
      { id: 'm2', planOptIn: false },
    ];
    const result = withMembershipPaymentStatus(rows, new Set(['m1']));
    expect(result.map((r) => [r.id, r.paymentConfirmed])).toEqual([
      ['m1', true],
      ['m2', false],
    ]);
  });

  it('leaves plan rows with no membership status', () => {
    const result = withMembershipPaymentStatus([{ id: 'p1', planOptIn: true }], new Set(['p1']));
    expect(result[0].paymentConfirmed).toBeNull();
  });
});

describe('confirmedPaymentOwnerIds', () => {
  it('does not query the database when there are no ids', async () => {
    const repo = { createQueryBuilder: jest.fn(() => {
      throw new Error('should not query');
    }) };
    const ids = await confirmedPaymentOwnerIds(repo as never, 'studentId', []);
    expect(ids.size).toBe(0);
    expect(repo.createQueryBuilder).not.toHaveBeenCalled();
  });
});
