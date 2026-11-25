import { isAdminFranchiseDecision, shouldAutoLinkFranchise } from './franchise-link-rules';

describe('shouldAutoLinkFranchise', () => {
  it('links a school that has no franchise and no admin decision', () => {
    expect(shouldAutoLinkFranchise({ franchiseId: null, franchiseDecidedByAdmin: false })).toBe(true);
  });

  it('keeps a franchise that is already set', () => {
    expect(shouldAutoLinkFranchise({ franchiseId: 'franchise-1', franchiseDecidedByAdmin: false })).toBe(false);
  });

  it('does not re-link a school an admin cleared to null', () => {
    expect(shouldAutoLinkFranchise({ franchiseId: null, franchiseDecidedByAdmin: true })).toBe(false);
  });
});

describe('isAdminFranchiseDecision', () => {
  it('treats setting a franchise as an admin decision', () => {
    expect(isAdminFranchiseDecision({ franchiseId: 'franchise-1' })).toBe(true);
  });

  it('treats clearing the franchise as an admin decision', () => {
    expect(isAdminFranchiseDecision({ franchiseId: null })).toBe(true);
  });

  it('is not a decision when the request leaves franchiseId out', () => {
    expect(isAdminFranchiseDecision({})).toBe(false);
  });
});
