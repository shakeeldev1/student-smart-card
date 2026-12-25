import {
  shareAmount,
  validateReferralProgram,
  DEFAULT_REFERRAL_PROGRAM,
  ReferralProgramConfig,
} from './referral-shares.util';

describe('referral-shares.util', () => {
  describe('shareAmount', () => {
    it('computes a percentage of the amount paid, rounded to whole rupees', () => {
      expect(shareAmount({ mode: 'percent', value: 20 }, 1000)).toBe(200);
      expect(shareAmount({ mode: 'percent', value: 10 }, 1000)).toBe(100);
      expect(shareAmount({ mode: 'percent', value: 20 }, 2000)).toBe(400);
    });

    it('returns a fixed amount regardless of base', () => {
      expect(shareAmount({ mode: 'fixed', value: 150 }, 1000)).toBe(150);
      expect(shareAmount({ mode: 'fixed', value: 150 }, 5000)).toBe(150);
    });

    it('rounds half to nearest rupee', () => {
      expect(shareAmount({ mode: 'percent', value: 15 }, 777)).toBe(117); // 116.55 -> 117
    });

    it('never returns a negative or non-finite amount', () => {
      expect(shareAmount({ mode: 'percent', value: 20 }, 0)).toBe(0);
      expect(shareAmount({ mode: 'percent', value: 20 }, -1000)).toBe(0);
      expect(shareAmount({ mode: 'fixed', value: -5 }, 1000)).toBe(0);
      expect(shareAmount({ mode: 'percent', value: 20 }, Number.NaN)).toBe(0);
    });
  });

  describe('validateReferralProgram', () => {
    it('accepts the default program', () => {
      expect(validateReferralProgram(DEFAULT_REFERRAL_PROGRAM)).toEqual([]);
    });

    it('rejects percentage shares that exceed the pool', () => {
      const config: ReferralProgramConfig = {
        ...DEFAULT_REFERRAL_PROGRAM,
        referrer: { mode: 'percent', value: 25 },
        root: { mode: 'percent', value: 10 },
        poolPercent: 30,
      };
      const problems = validateReferralProgram(config);
      expect(problems.length).toBe(1);
      expect(problems[0]).toContain('cannot exceed the commission pool');
    });

    it('allows fixed shares to bypass the pool check', () => {
      const config: ReferralProgramConfig = {
        ...DEFAULT_REFERRAL_PROGRAM,
        referrer: { mode: 'fixed', value: 500 },
        root: { mode: 'fixed', value: 300 },
        poolPercent: 30,
      };
      expect(validateReferralProgram(config)).toEqual([]);
    });

    it('rejects negative values, out-of-range percents, and bad pool', () => {
      const config: ReferralProgramConfig = {
        enabled: true,
        referrer: { mode: 'percent', value: 120 },
        root: { mode: 'percent', value: -5 },
        poolPercent: 150,
        minimumPayout: -10,
      };
      const problems = validateReferralProgram(config);
      expect(problems).toContain('Referrer share: percent cannot exceed 100');
      expect(problems).toContain('Root share: value must be zero or more');
      expect(problems).toContain('Commission pool must be between 0 and 100 percent');
      expect(problems).toContain('Minimum payout must be zero or more');
    });
  });
});
