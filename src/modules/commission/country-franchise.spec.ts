import { CommissionService } from './commission.service';
import { PaymentStatus } from '../payments/enums/payment-status.enum';

type Manager = {
  id: string;
  level: string;
  province?: string;
  region?: string;
  district?: string;
  createdAt: Date;
};

const REVIEWED = new Date('2026-06-01T00:00:00Z');
const BEFORE = new Date('2026-01-01T00:00:00Z');
const AFTER = new Date('2026-12-01T00:00:00Z');

/** A tiny in-memory stand-in for the repositories the commission gate and recording touch. */
function build(opts: {
  managers: Manager[];
  schools?: Record<string, { id: string; franchiseId: string | null; franchiseDecidedByAdmin: boolean }>;
  students?: Record<string, { id: string; institutionId: string; province: string; region: string; district: string }>;
  individuals?: Record<
    string,
    {
      id: string;
      referredByIndividualId: string | null;
      rootFranchiseId: string | null;
      franchiseId: string | null;
      province?: string | null;
      region?: string | null;
      district?: string | null;
    }
  >;
  personReferrals?: Array<{
    refereeType: string;
    refereeId: string;
    referrerType: string;
    referrerId: string;
    rootFranchiseId: string | null;
  }>;
}) {
  const matchManager = (where: Record<string, unknown>) =>
    opts.managers.find((m) => {
      if (where.id !== undefined && m.id !== where.id) return false;
      if (typeof where.level === 'string' && m.level !== where.level) return false;
      // TypeORM's In([...]) is an object whose value is the allowed list.
      const level = where.level as { value?: string[] } | undefined;
      if (level && Array.isArray(level.value) && !level.value.includes(m.level)) return false;
      if (where.province !== undefined && m.province !== where.province) return false;
      if (where.region !== undefined && m.region !== where.region) return false;
      if (where.district !== undefined && m.district !== where.district) return false;
      return true;
    }) ?? null;

  const repos = {
    paymentsRepository: { save: jest.fn(async (p: unknown) => p) },
    ratesRepository: { findOne: jest.fn().mockResolvedValue(null) },
    settingsRepository: {
      findOne: jest.fn().mockResolvedValue({
        commissionPerStudent: 300,
        commissionPerIndividual: 0,
        commissionPerEmployee: 0,
        areaCommissionPerStudent: 100,
        areaCommissionPerEmployee: 0,
        referralRewardPerIndividual: 50,
        referralRewardPerDistrict: 20,
      }),
    },
    studentsRepository: {
      findOne: jest.fn(async ({ where }: { where: { id: string } }) => opts.students?.[where.id] ?? null),
    },
    institutionsRepository: {
      findOne: jest.fn(async ({ where }: { where: { id: string } }) =>
        Object.values(opts.schools ?? {}).find((s) => s.id === where.id) ?? null,
      ),
    },
    companiesRepository: { findOne: jest.fn().mockResolvedValue(null) },
    employeesRepository: { findOne: jest.fn().mockResolvedValue(null) },
    individualsRepository: {
      findOne: jest.fn(async ({ where }: { where: { id: string } }) => opts.individuals?.[where.id] ?? null),
    },
    areaManagersRepository: { findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) => matchManager(where)) },
    paymentSettingsRepository: { findOne: jest.fn().mockResolvedValue(null) },
    referralSettingsRepository: { findOne: jest.fn().mockResolvedValue(null) },
    personReferralsRepository: {
      findOne: jest.fn(async ({ where }: { where: { refereeType: string; refereeId: string } }) =>
        (opts.personReferrals ?? []).find(
          (r) => r.refereeType === where.refereeType && r.refereeId === where.refereeId,
        ) ?? null,
      ),
    },
  };

  const service = Object.assign(Object.create(CommissionService.prototype), repos) as CommissionService;
  return { service, repos };
}

const district: Manager = { id: 'dist-1', level: 'district', province: 'Punjab', region: 'North', district: 'Lahore', createdAt: BEFORE };
const country: Manager = { id: 'country-1', level: 'country', createdAt: BEFORE };

const student = {
  id: 's1',
  institutionId: 'school-1',
  province: 'Punjab',
  region: 'North',
  district: 'Lahore',
};

function studentPayment(): never {
  return {
    status: PaymentStatus.CONFIRMED,
    studentId: 's1',
    productVariant: 3,
    reviewedAt: REVIEWED,
    commissionAmount: null,
    areaCommissionAmount: null,
  } as never;
}

function individualPayment(): never {
  return {
    status: PaymentStatus.CONFIRMED,
    individualId: 'ind-B',
    productVariant: 3,
    amount: 1000,
    reviewedAt: REVIEWED,
    commissionAmount: null,
    referralCommissionAmount: null,
    referralDistrictAmount: null,
  } as never;
}

describe('country-level franchise: school and company overrides', () => {
  it('sends the district override of a country-linked school to the country franchise', async () => {
    const { service } = build({
      managers: [district, country],
      schools: { 'school-1': { id: 'school-1', franchiseId: 'country-1', franchiseDecidedByAdmin: true } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.commissionPartnerId).toBe('school-1'); // the school keeps its own rate
    expect(payment.commissionAmount).toBe(300);
    expect(payment.areaManagerId).toBe('country-1');
    expect(payment.areaCommissionAmount).toBe(100);
  });

  it('keeps the district override when the school is not linked to a country franchise', async () => {
    const { service } = build({
      managers: [district, country],
      schools: { 'school-1': { id: 'school-1', franchiseId: null, franchiseDecidedByAdmin: false } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.areaManagerId).toBe('dist-1');
  });

  it('falls back to the district manager when the country franchise was created after the payment', async () => {
    const lateCountry: Manager = { ...country, createdAt: AFTER };
    const { service } = build({
      managers: [district, lateCountry],
      schools: { 'school-1': { id: 'school-1', franchiseId: 'country-1', franchiseDecidedByAdmin: true } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.areaManagerId).toBe('dist-1');
  });
});

describe('percentage referral chains', () => {
  it('pays the direct referrer 20% and the country root 10% when the chain root is the country franchise', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-A': { id: 'ind-A', referredByIndividualId: null, rootFranchiseId: 'country-1', franchiseId: 'country-1' },
        'ind-B': { id: 'ind-B', referredByIndividualId: 'ind-A', rootFranchiseId: 'country-1', franchiseId: null },
      },
    });
    const payment = individualPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    // Direct referrer (ind-A) always earns the referrer share; the country keeps only the root share.
    expect(payment.referralPartnerId).toBe('ind-A');
    expect(payment.referralCommissionAmount).toBe(200); // 20% of 1000
    expect(payment.referralDistrictPartnerId).toBe('country-1');
    expect(payment.referralDistrictAmount).toBe(100); // 10% of 1000
  });

  it('pays the direct referrer 20% and the district root 10% for a chain rooted at a district franchise', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-A': { id: 'ind-A', referredByIndividualId: null, rootFranchiseId: 'dist-1', franchiseId: 'dist-1' },
        'ind-B': { id: 'ind-B', referredByIndividualId: 'ind-A', rootFranchiseId: 'dist-1', franchiseId: null },
      },
    });
    const payment = individualPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.referralPartnerId).toBe('ind-A');
    expect(payment.referralCommissionAmount).toBe(200);
    expect(payment.referralDistrictPartnerId).toBe('dist-1');
    expect(payment.referralDistrictAmount).toBe(100);
  });

  it('pays only the district root share (10%) for an organic individual who signed up with no code', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-B': {
          id: 'ind-B',
          referredByIndividualId: null,
          rootFranchiseId: null,
          franchiseId: null,
          province: 'Punjab',
          region: 'North',
          district: 'Lahore',
        },
      },
    });
    const payment = individualPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.referralCommissionAmount).toBeNull(); // no direct referrer
    expect(payment.referralDistrictPartnerId).toBe('dist-1'); // their own district
    expect(payment.referralDistrictAmount).toBe(100);
  });

  it('pays a student referrer when the referee is an individual they referred (person_referrals)', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-B': { id: 'ind-B', referredByIndividualId: null, rootFranchiseId: null, franchiseId: null },
      },
      personReferrals: [
        { refereeType: 'individual', refereeId: 'ind-B', referrerType: 'student', referrerId: 'stu-X', rootFranchiseId: 'dist-1' },
      ],
    });
    const payment = {
      status: PaymentStatus.CONFIRMED,
      individualId: 'ind-B',
      productVariant: 3,
      amount: 2000,
      reviewedAt: REVIEWED,
      commissionAmount: null,
      referralCommissionAmount: null,
      referralDistrictAmount: null,
    } as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.referralReferrerType).toBe('student');
    expect(payment.referralPartnerId).toBe('stu-X');
    expect(payment.referralCommissionAmount).toBe(400); // 20% of 2000
    expect(payment.referralDistrictPartnerId).toBe('dist-1');
    expect(payment.referralDistrictAmount).toBe(200); // 10% of 2000
  });
});

describe('district-level franchise: school and company overrides', () => {
  it('keeps the student district override for a school auto-linked on approval', async () => {
    const { service } = build({
      managers: [district, country],
      schools: { 'school-1': { id: 'school-1', franchiseId: 'country-1', franchiseDecidedByAdmin: false } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.areaManagerId).toBe('dist-1');
  });

  const otherDistrict: Manager = {
    id: 'dist-2',
    level: 'district',
    province: 'Punjab',
    region: 'South',
    district: 'Multan',
    createdAt: BEFORE,
  };

  it('sends the override of a school linked to a district franchise to that district, not to its location', async () => {
    const { service } = build({
      managers: [district, otherDistrict, country],
      schools: { 'school-1': { id: 'school-1', franchiseId: 'dist-2', franchiseDecidedByAdmin: true } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.areaManagerId).toBe('dist-2');
    expect(payment.areaCommissionAmount).toBe(100);
  });

  it('ignores a school linked to a province franchise, which earns no commission', async () => {
    const province: Manager = { id: 'prov-1', level: 'province', createdAt: BEFORE };
    const { service } = build({
      managers: [district, province],
      schools: { 'school-1': { id: 'school-1', franchiseId: 'prov-1', franchiseDecidedByAdmin: true } },
      students: { s1: student },
    });
    const payment = studentPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.areaManagerId).toBe('dist-1');
  });
});

describe('referred individual later assigned to a franchise', () => {
  it('pays no referral share once the person is linked to a franchise (franchise earns primary commission)', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-A': { id: 'ind-A', referredByIndividualId: null, rootFranchiseId: 'dist-1', franchiseId: 'dist-1' },
        'ind-B': { id: 'ind-B', referredByIndividualId: 'ind-A', rootFranchiseId: 'dist-1', franchiseId: 'dist-1' },
      },
    });
    const payment = individualPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.referralCommissionAmount).toBeNull();
    expect(payment.referralPartnerId).toBeUndefined();
    expect(payment.referralDistrictAmount).toBeNull(); // franchise-code signup gets no root share
  });
});

