import { isUnsetAmount } from './frozen-amount.util';

describe('isUnsetAmount', () => {
  it('treats null and undefined as unset', () => {
    expect(isUnsetAmount(null)).toBe(true);
    expect(isUnsetAmount(undefined)).toBe(true);
  });

  it('treats 0 as unset (the rate was not configured at confirmation)', () => {
    expect(isUnsetAmount(0)).toBe(true);
  });

  it('treats any non-zero amount as frozen', () => {
    expect(isUnsetAmount(50)).toBe(false);
    expect(isUnsetAmount(1)).toBe(false);
  });
});
