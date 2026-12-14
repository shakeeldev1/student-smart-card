import {
  membershipCommissionOn,
  membershipFeeFor,
  registrationOrMembershipFee,
  registrationFeeForVariant,
} from './registration-fee.util';

describe('registrationOrMembershipFee', () => {
  it('charges the membership fee when there is no plan variant', () => {
    expect(registrationOrMembershipFee(null, 500)).toBe(500);
    expect(registrationOrMembershipFee(undefined, 750)).toBe(750);
  });

  it('charges the plan fee when a plan variant is chosen, whatever the membership fee is', () => {
    expect(registrationOrMembershipFee(3, 500)).toBe(3_000);
    expect(registrationFeeForVariant(3)).toBe(3_000);
  });

  it('returns null for an out-of-range plan variant', () => {
    expect(registrationOrMembershipFee(11, 500)).toBeNull();
    expect(registrationOrMembershipFee(0, 500)).toBeNull();
  });
});

describe('membershipFeeFor', () => {
  const settings = {
    membershipFeeStudent: 500,
    membershipFeeIndividual: 800,
    membershipFeeEmployee: 650,
  };

  it('returns the fee set for each registration type separately', () => {
    expect(membershipFeeFor(settings, 'student')).toBe(500);
    expect(membershipFeeFor(settings, 'individual')).toBe(800);
    expect(membershipFeeFor(settings, 'employee')).toBe(650);
  });

  it('falls back to the default when there is no settings row', () => {
    expect(membershipFeeFor(null, 'employee')).toBe(500);
  });
});

describe('membershipCommissionOn', () => {
  it('is off unless the admin switched it on for that type', () => {
    const settings = {
      membershipCommissionStudent: true,
      membershipCommissionIndividual: false,
      membershipCommissionEmployee: false,
    };
    expect(membershipCommissionOn(settings, 'student')).toBe(true);
    expect(membershipCommissionOn(settings, 'individual')).toBe(false);
    expect(membershipCommissionOn(null, 'employee')).toBe(false);
  });
});
