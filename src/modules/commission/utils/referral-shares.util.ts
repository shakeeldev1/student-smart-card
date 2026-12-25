/**
 * Referral share math. Each share is either a percentage of the amount the
 * referee paid, or a fixed PKR amount, chosen by the admin per share.
 */

export type ShareMode = 'percent' | 'fixed';

export interface ShareConfig {
  mode: ShareMode;
  /** Percent (0-100) when mode is 'percent', otherwise PKR. */
  value: number;
}

export interface ReferralProgramConfig {
  enabled: boolean;
  referrer: ShareConfig;
  root: ShareConfig;
  /** Total commission pool as a percent of the card price (e.g. 30). */
  poolPercent: number;
  /** Minimum balance (PKR) a partner needs before requesting a payout. */
  minimumPayout: number;
}

export const DEFAULT_REFERRAL_PROGRAM: ReferralProgramConfig = {
  enabled: true,
  referrer: { mode: 'percent', value: 20 },
  root: { mode: 'percent', value: 10 },
  poolPercent: 30,
  minimumPayout: 0,
};

/** PKR amount of one share, rounded to a whole rupee and never negative. */
export function shareAmount(config: ShareConfig, basePkr: number): number {
  if (!Number.isFinite(basePkr) || basePkr <= 0) return 0;
  const raw = config.mode === 'percent' ? (basePkr * config.value) / 100 : config.value;
  return Math.max(0, Math.round(raw));
}

/**
 * Validate an admin update. Returns a list of problems (empty when valid).
 * The referral shares must fit inside the commission pool when both are percents.
 */
export function validateReferralProgram(config: ReferralProgramConfig): string[] {
  const problems: string[] = [];
  const shares: Array<[string, ShareConfig]> = [
    ['Referrer share', config.referrer],
    ['Root share', config.root],
  ];
  for (const [label, share] of shares) {
    if (share.mode !== 'percent' && share.mode !== 'fixed') {
      problems.push(`${label}: mode must be percent or fixed`);
    }
    if (!Number.isFinite(share.value) || share.value < 0) {
      problems.push(`${label}: value must be zero or more`);
    }
    if (share.mode === 'percent' && share.value > 100) {
      problems.push(`${label}: percent cannot exceed 100`);
    }
  }
  if (!Number.isFinite(config.poolPercent) || config.poolPercent < 0 || config.poolPercent > 100) {
    problems.push('Commission pool must be between 0 and 100 percent');
  }
  if (!Number.isFinite(config.minimumPayout) || config.minimumPayout < 0) {
    problems.push('Minimum payout must be zero or more');
  }
  if (config.referrer.mode === 'percent' && config.root.mode === 'percent') {
    const total = config.referrer.value + config.root.value;
    if (total > config.poolPercent) {
      problems.push(
        `Referrer and root shares (${total}%) cannot exceed the commission pool (${config.poolPercent}%)`,
      );
    }
  }
  return problems;
}
