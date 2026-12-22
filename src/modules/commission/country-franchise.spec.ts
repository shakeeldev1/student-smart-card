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
  individuals?: Record<string, { id: string; referredByIndividualId: string | null; rootFranchiseId: string | null; franchiseId: string | null }>;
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

describe('country-level franchise: individual referral chains', () => {
  it('sends the whole referral reward of a chain that starts at the country franchise to the country', async () => {
    const { service } = build({
      managers: [district, country],
      individuals: {
        'ind-A': { id: 'ind-A', referredByIndividualId: null, rootFranchiseId: 'country-1', franchiseId: 'country-1' },
        'ind-B': { id: 'ind-B', referredByIndividualId: 'ind-A', rootFranchiseId: 'country-1', franchiseId: null },
      },
    });
    const payment = individualPayment() as unknown as Record<string, unknown>;
    await service.recordForPayment(payment as never);
    expect(payment.referralPartnerId).toBe('country-1');
    expect(payment.referralCommissionAmount).toBe(50);
    expect(payment.referralDistrictPartnerId).toBe('country-1');
    expect(payment.referralDistrictAmount).toBe(20);
  });

  it('keeps the direct referrer reward for a chain that starts at a district franchise', async () => {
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
    expect(payment.referralDistrictPartnerId).toBe('dist-1');
    expect(payment.referralDistrictAmount).toBe(20);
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
  it('pays the franchise instead of the referrer reward once the person has a franchise', async () => {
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
  });
});

