import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import { isUnsetAmount } from './utils/frozen-amount.util';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { FranchiseSettings } from '../area/entities/franchise-settings.entity';
import { CommissionRate } from './entities/commission-rate.entity';
import { CommissionPayout } from './entities/commission-payout.entity';
import { ReferralProgramSettings } from './entities/referral-program-settings.entity';
import { PersonReferral } from './entities/person-referral.entity';
import {
  ReferralProgramConfig,
  DEFAULT_REFERRAL_PROGRAM,
  shareAmount,
  validateReferralProgram,
} from './utils/referral-shares.util';
import {
  CommissionPayoutRequest,
  CommissionPayoutRequestStatus,
} from './entities/commission-payout-request.entity';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { AreaManager } from '../area/entities/area-manager.entity';
import { PaymentSettings } from '../payments/entities/payment-settings.entity';
import {
  membershipCommissionOn,
  RegistrationKind,
} from '../../common/payments/registration-fee.util';
import { AreaLevel } from '../area/enums/area-level.enum';
import { Institution } from '../institutions/entities/institution.entity';
import { Company } from '../corporate/entities/company.entity';
import {
  CommissionChannel,
  COMMISSION_CHANNELS,
  RATE_KEYS,
  type RateKey,
} from './enums/commission-channel.enum';

export interface PartnerCommissionSummary {
  earned: number;
  paid: number;
  outstanding: number;
  confirmedCount: number;
}

export type ManagerEarningSource =
  | 'franchise'
  | 'district_override'
  | 'referral_reward'
  | 'referral_district_override';

export interface ManagerEarning {
  paymentId: string;
  name: string;
  registrationType: string;
  plan: number | null;
  date: Date;
  source: ManagerEarningSource;
  amount: number;
}

export interface ManagerCommissionSummary {
  franchiseEarned: number;
  areaEarned: number;
  referralEarned: number;
  earned: number;
  paid: number;
  outstanding: number;
  franchiseCount: number;
  areaCount: number;
  referralCount: number;
  confirmedRegistrations: number;
}

const EMPTY_SUMMARY: PartnerCommissionSummary = {
  earned: 0,
  paid: 0,
  outstanding: 0,
  confirmedCount: 0,
};

@Injectable()
export class CommissionService {
  constructor(
    @InjectRepository(Payment)
    private readonly paymentsRepository: Repository<Payment>,
    @InjectRepository(CommissionRate)
    private readonly ratesRepository: Repository<CommissionRate>,
    @InjectRepository(CommissionPayout)
    private readonly payoutsRepository: Repository<CommissionPayout>,
    @InjectRepository(CommissionPayoutRequest)
    private readonly payoutRequestsRepository: Repository<CommissionPayoutRequest>,
    private readonly cloudinaryService: CloudinaryService,
    @InjectRepository(FranchiseSettings)
    private readonly settingsRepository: Repository<FranchiseSettings>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
    @InjectRepository(AreaManager)
    private readonly areaManagersRepository: Repository<AreaManager>,
    @InjectRepository(PaymentSettings)
    private readonly paymentSettingsRepository: Repository<PaymentSettings>,
    @InjectRepository(Institution)
    private readonly institutionsRepository: Repository<Institution>,
    @InjectRepository(Company)
    private readonly companiesRepository: Repository<Company>,
    @InjectRepository(ReferralProgramSettings)
    private readonly referralSettingsRepository: Repository<ReferralProgramSettings>,
    @InjectRepository(PersonReferral)
    private readonly personReferralsRepository: Repository<PersonReferral>,
  ) {}

  // ---------------------------------------------------------------------------
  // Referral programme configuration (percentage / fixed shares)
  // ---------------------------------------------------------------------------

  /** Current referral programme config, falling back to the agreed defaults. */
  async getReferralProgram(): Promise<ReferralProgramConfig> {
    const row = await this.referralSettingsRepository.findOne({
      where: {},
      order: { createdAt: 'ASC' },
    });
    if (!row) return { ...DEFAULT_REFERRAL_PROGRAM };
    return {
      enabled: row.enabled,
      referrer: { mode: row.referrerMode, value: Number(row.referrerValue) },
      root: { mode: row.rootMode, value: Number(row.rootValue) },
      poolPercent: Number(row.poolPercent),
      minimumPayout: row.minimumPayout,
    };
  }

  /** Save the referral programme config (validated). Returns the stored config. */
  async updateReferralProgram(
    config: ReferralProgramConfig,
    updatedByUserId: string | null,
  ): Promise<ReferralProgramConfig> {
    const problems = validateReferralProgram(config);
    if (problems.length) {
      throw new BadRequestException(problems.join('; '));
    }
    let row = await this.referralSettingsRepository.findOne({
      where: {},
      order: { createdAt: 'ASC' },
    });
    if (!row) row = this.referralSettingsRepository.create();
    row.enabled = config.enabled;
    row.referrerMode = config.referrer.mode;
    row.referrerValue = config.referrer.value;
    row.rootMode = config.root.mode;
    row.rootValue = config.root.value;
    row.poolPercent = config.poolPercent;
    row.minimumPayout = config.minimumPayout;
    row.updatedByUserId = updatedByUserId;
    await this.referralSettingsRepository.save(row);
    return this.getReferralProgram();
  }

  /**
   * Resolve a student's or employee's referral code to the referrer and the
   * franchise that governs them (their school/company franchise if an admin
   * linked one, else their own district franchise). Returns null when the code
   * matches no student or employee. Used when an individual signs up with the
   * code of a student/employee who referred them.
   */
  async findReferrerByMemberCode(
    code: string,
  ): Promise<{ type: 'student' | 'employee'; id: string; rootFranchiseId: string | null } | null> {
    const trimmed = code?.trim();
    if (!trimmed) return null;

    const student = await this.studentsRepository.findOne({
      where: { referralCode: trimmed },
      select: { id: true, institutionId: true, province: true, region: true, district: true },
    });
    if (student) {
      let rootFranchiseId: string | null = null;
      if (student.institutionId) {
        const school = await this.institutionsRepository.findOne({
          where: { id: student.institutionId },
          select: { id: true, franchiseId: true, franchiseDecidedByAdmin: true },
        });
        if (school?.franchiseDecidedByAdmin) rootFranchiseId = school.franchiseId;
      }
      if (!rootFranchiseId) {
        rootFranchiseId = await this.districtFranchiseIdFor(student.province, student.region, student.district);
      }
      return { type: 'student', id: student.id, rootFranchiseId };
    }

    const employee = await this.employeesRepository.findOne({
      where: { referralCode: trimmed },
      select: { id: true, companyId: true, province: true, region: true, district: true },
    });
    if (employee) {
      let rootFranchiseId: string | null = null;
      if (employee.companyId) {
        const company = await this.companiesRepository.findOne({
          where: { id: employee.companyId },
          select: { id: true, franchiseId: true, franchiseDecidedByAdmin: true },
        });
        if (company?.franchiseDecidedByAdmin) rootFranchiseId = company.franchiseId;
      }
      if (!rootFranchiseId) {
        rootFranchiseId = await this.districtFranchiseIdFor(employee.province, employee.region, employee.district);
      }
      return { type: 'employee', id: employee.id, rootFranchiseId };
    }

    return null;
  }

  /** The district franchise id for a geographic area, or null when one is missing. */
  private async districtFranchiseIdFor(
    province: string | null,
    region: string | null,
    district: string | null,
  ): Promise<string | null> {
    if (!province || !region || !district) return null;
    const manager = await this.areaManagersRepository.findOne({
      where: { level: AreaLevel.DISTRICT, province, region, district },
      select: { id: true },
    });
    return manager?.id ?? null;
  }

  /** Record who referred a referee (idempotent on the referee). No-op if already linked. */
  async recordPersonReferral(
    refereeType: 'individual' | 'student',
    refereeId: string,
    referrerType: 'individual' | 'student' | 'employee',
    referrerId: string,
    rootFranchiseId: string | null,
  ): Promise<void> {
    const existing = await this.personReferralsRepository.findOne({
      where: { refereeType, refereeId },
    });
    if (existing) return;
    await this.personReferralsRepository.save(
      this.personReferralsRepository.create({
        refereeType,
        refereeId,
        referrerType,
        referrerId,
        rootFranchiseId,
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // Rate resolution (per-variant override → flat channel default)
  // ---------------------------------------------------------------------------

  private flatDefault(
    settings: FranchiseSettings | null,
    rateKey: string,
  ): number {
    switch (rateKey) {
      case 'franchise':
        return settings?.commissionPerIndividual ?? 0;
      case 'school':
        return settings?.commissionPerStudent ?? 0;
      case 'corporate':
        return settings?.commissionPerEmployee ?? 0;
      case 'area_student':
        return settings?.areaCommissionPerStudent ?? 0;
      case 'area_employee':
        return settings?.areaCommissionPerEmployee ?? 0;
      case 'referral_individual':
        return settings?.referralRewardPerIndividual ?? 0;
      case 'referral_district':
        return settings?.referralRewardPerDistrict ?? 0;
      default:
        return 0;
    }
  }

  /**
   * Effective rate (PKR) for a rate key + variant at this moment. The rate key
   * is the channel for franchise/school/corporate, or 'area_student' /
   * 'area_employee' for the district area-manager override.
   */
  async getRate(
    rateKey: string,
    variant: number | null | undefined,
  ): Promise<number> {
    if (variant != null) {
      const override = await this.ratesRepository.findOne({
        where: { channel: rateKey, productVariant: variant },
      });
      if (override) return Math.max(0, override.amount);
    }
    const settings = await this.settingsRepository.findOne({
      where: {},
      order: { createdAt: 'ASC' },
    });
    return Math.max(0, this.flatDefault(settings, rateKey));
  }

  // ---------------------------------------------------------------------------
  // Recording commission at payment confirmation (the snapshot)
  // ---------------------------------------------------------------------------

  /**
   * A district manager earns the override only on registrations confirmed on or
   * after the manager was created. A missing confirmation date never qualifies.
   */
  private isActiveAt(managerCreatedAt: Date, confirmedAt: Date | null | undefined): boolean {
    return Boolean(confirmedAt) && managerCreatedAt.getTime() <= new Date(confirmedAt as Date).getTime();
  }

  /**
   * The franchise that started an individual's referral chain: the stored root,
   * or — for legacy rows — the franchise found by walking up the chain. Null when
   * the chain never reaches a franchise.
   */
  async resolveRootFranchiseId(individualId: string | null | undefined): Promise<string | null> {
    const visited = new Set<string>();
    let currentId = individualId ?? null;
    while (currentId && !visited.has(currentId) && visited.size < 25) {
      visited.add(currentId);
      const row = await this.individualsRepository.findOne({
        where: { id: currentId },
        select: { id: true, franchiseId: true, referredByIndividualId: true, rootFranchiseId: true },
      });
      if (!row) return null;
      if (row.rootFranchiseId) return row.rootFranchiseId;
      if (row.franchiseId) return row.franchiseId;
      currentId = row.referredByIndividualId;
    }
    return null;
  }

  /**
   * The franchise with this id when it is district or country level, otherwise null. Only these two
   * levels earn commission from referrals and linked partners; province, region and tehsil do not.
   */
  private async referringFranchiseOf(franchiseId: string | null): Promise<AreaManager | null> {
    if (!franchiseId) return null;
    return this.areaManagersRepository.findOne({
      where: { id: franchiseId, level: In([AreaLevel.DISTRICT, AreaLevel.COUNTRY]) },
      select: { id: true, createdAt: true },
    });
  }

  /**
   * How this payment's referee should be treated for referral commission. Only
   * an individual can be a referee (the only self-registering type; students and
   * employees are enrolled by their school/company). The referrer may be an
   * individual, a student or an employee.
   *  - 'referred': a person used their referral code → that person earns the
   *    referrer share and the chain's root franchise earns the root share.
   *  - 'organic': an individual who signed up with no code and no franchise →
   *    their own district franchise earns the root share (their right).
   *  - 'none': joined via a franchise code (primary commission covers it).
   */
  private async resolveReferralParties(
    payment: Payment,
  ): Promise<
    | { kind: 'referred'; referrerType: string; referrerId: string; rootFranchiseId: string | null }
    | { kind: 'organic' }
    | { kind: 'none' }
  > {
    if (!payment.individualId) return { kind: 'none' };
    const referee = await this.individualsRepository.findOne({
      where: { id: payment.individualId },
      select: { id: true, referredByIndividualId: true, franchiseId: true },
    });
    if (!referee) return { kind: 'none' };
    // Joined via a franchise code → the franchise earns primary commission, not a chain referral.
    if (referee.franchiseId) return { kind: 'none' };
    // Referred by another individual (the established chain).
    if (referee.referredByIndividualId) {
      return {
        kind: 'referred',
        referrerType: 'individual',
        referrerId: referee.referredByIndividualId,
        rootFranchiseId: await this.resolveRootFranchiseId(referee.referredByIndividualId),
      };
    }
    // Referred by a student or employee (recorded in person_referrals at signup).
    const link = await this.personReferralsRepository.findOne({
      where: { refereeType: 'individual', refereeId: payment.individualId },
    });
    if (link) {
      return {
        kind: 'referred',
        referrerType: link.referrerType,
        referrerId: link.referrerId,
        rootFranchiseId: link.rootFranchiseId,
      };
    }
    return { kind: 'organic' };
  }

  /**
   * The franchise that should earn the root share: the chain root when there is
   * one, otherwise the referee individual's own district franchise (matched by
   * province, region and district). Returns a district/country manager, or null.
   */
  private async resolveRootFranchise(
    payment: Payment,
    rootFranchiseId: string | null,
  ): Promise<AreaManager | null> {
    if (rootFranchiseId) {
      const root = await this.referringFranchiseOf(rootFranchiseId);
      if (root) return root;
    }
    // Fallback: the referee individual's own district franchise.
    let geo: { province: string | null; region: string | null; district: string | null } | null = null;
    if (payment.individualId) {
      const i = await this.individualsRepository.findOne({
        where: { id: payment.individualId },
        select: { id: true, province: true, region: true, district: true },
      });
      if (i) geo = { province: i.province, region: i.region, district: i.district };
    }
    if (geo?.province && geo?.region && geo?.district) {
      return this.areaManagersRepository.findOne({
        where: {
          level: AreaLevel.DISTRICT,
          province: geo.province,
          region: geo.region,
          district: geo.district,
        },
        select: { id: true, createdAt: true },
      });
    }
    return null;
  }

  /**
   * Freeze the commission on a just-confirmed payment. Idempotent: does nothing
   * if the payment isn't confirmed, is already recorded, or isn't attributed to
   * a partner. Safe to call after every confirm path (single / batch / cash).
   */
  async recordForPayment(payment: Payment): Promise<void> {
    if (payment.status !== PaymentStatus.CONFIRMED) return;
    const variant = payment.productVariant;

    // A membership fee (no plan) earns commission only when the admin has switched it on for that type.
    if (variant == null) {
      const kind: RegistrationKind | null = payment.studentId
        ? 'student'
        : payment.employeeId
          ? 'employee'
          : payment.individualId
            ? 'individual'
            : null;
      if (!kind) return;
      const settings = await this.paymentSettingsRepository.findOne({ where: {} });
      if (!membershipCommissionOn(settings, kind)) return;
    }

    // Resolve the source once: its primary partner and (for students/employees)
    // its geographic area for the district override.
    let primaryChannel: CommissionChannel | null = null;
    let primaryPartnerId: string | null = null;
    let areaRateKey: 'area_student' | 'area_employee' | null = null;
    let geo: { province: string | null; region: string | null; district: string | null } | null = null;
    // The franchise the school or company is linked to (set by a signup code or an admin).
    let linkedFranchiseId: string | null = null;

    if (payment.studentId) {
      primaryChannel = CommissionChannel.SCHOOL;
      areaRateKey = 'area_student';
      const s = await this.studentsRepository.findOne({
        where: { id: payment.studentId },
        select: { id: true, institutionId: true, province: true, region: true, district: true },
      });
      primaryPartnerId = s?.institutionId ?? null;
      if (s) geo = { province: s.province, region: s.region, district: s.district };
      if (primaryPartnerId) {
        const school = await this.institutionsRepository.findOne({
          where: { id: primaryPartnerId },
          select: { id: true, franchiseId: true, franchiseDecidedByAdmin: true },
        });
        // Only a link set by an admin or a signup code redirects the override. An auto-linked school keeps
        // paying each student's own district.
        linkedFranchiseId = school?.franchiseDecidedByAdmin ? school.franchiseId : null;
      }
    } else if (payment.employeeId) {
      primaryChannel = CommissionChannel.CORPORATE;
      areaRateKey = 'area_employee';
      const e = await this.employeesRepository.findOne({
        where: { id: payment.employeeId },
        select: { id: true, companyId: true, province: true, region: true, district: true },
      });
      primaryPartnerId = e?.companyId ?? null;
      if (e) geo = { province: e.province, region: e.region, district: e.district };
      if (primaryPartnerId) {
        const company = await this.companiesRepository.findOne({
          where: { id: primaryPartnerId },
          select: { id: true, franchiseId: true, franchiseDecidedByAdmin: true },
        });
        linkedFranchiseId = company?.franchiseDecidedByAdmin ? company.franchiseId : null;
      }
    } else if (payment.individualId) {
      primaryChannel = CommissionChannel.FRANCHISE;
      const i = await this.individualsRepository.findOne({
        where: { id: payment.individualId },
        select: { id: true, franchiseId: true },
      });
      primaryPartnerId = i?.franchiseId ?? null;
      // Individuals get no area override (per product decision).
    } else {
      return;
    }

    let dirty = false;

    // Primary commission (school / corporate / franchise).
    if (payment.commissionAmount == null && primaryChannel && primaryPartnerId) {
      payment.commissionChannel = primaryChannel;
      payment.commissionPartnerId = primaryPartnerId;
      payment.commissionAmount = await this.getRate(primaryChannel, variant);
      dirty = true;
    }

    // Area override (students + employees only). A school or company that joined through a
    // A school or company linked to a district or country franchise sends its override to that franchise,
    // even when another district manager matches its location (Q2). Otherwise the district manager matched
    // by province, region and district earns it, and all three must be present on the registration.
    if (payment.areaCommissionAmount == null && areaRateKey) {
      const linked = await this.referringFranchiseOf(linkedFranchiseId);
      if (linked && this.isActiveAt(linked.createdAt, payment.reviewedAt)) {
        payment.areaManagerId = linked.id;
        payment.areaCommissionAmount = await this.getRate(areaRateKey, variant);
        dirty = true;
      } else if (geo?.province && geo?.region && geo?.district) {
        const manager = await this.areaManagersRepository.findOne({
          where: {
            level: AreaLevel.DISTRICT,
            province: geo.province,
            region: geo.region,
            district: geo.district,
          },
          select: { id: true, createdAt: true },
        });
        if (manager && this.isActiveAt(manager.createdAt, payment.reviewedAt)) {
          payment.areaManagerId = manager.id;
          payment.areaCommissionAmount = await this.getRate(areaRateKey, variant);
          dirty = true;
        }
      }
    }

    // Chain referral (percentage / fixed model). Fires when a student or
    // individual referee was referred by a person. The direct referrer (the
    // person whose code was used) earns the referrer share; the franchise that
    // started that referrer's chain — or, when there is no chain root, the
    // referee's own district franchise — earns the root share. Both are a
    // percentage of the amount paid, or a fixed PKR amount, per admin config.
    // Amounts are computed from the amount paid and never overwrite a frozen value.
    if (payment.referralCommissionAmount == null && payment.individualId) {
      const program = await this.getReferralProgram();
      if (program.enabled) {
        const parties = await this.resolveReferralParties(payment);
        // Referrer share: the person who referred the payer.
        if (parties.kind === 'referred') {
          payment.referralChannel = CommissionChannel.REFERRAL_INDIVIDUAL;
          payment.referralReferrerType = parties.referrerType;
          payment.referralPartnerId = parties.referrerId;
          payment.referralBaseAmount = payment.amount;
          payment.referralCommissionAmount = shareAmount(program.referrer, payment.amount);
          dirty = true;
        }
        // Root share: the chain's franchise for a referred payer, or the payer's
        // own district for an organic individual signup. A franchise-code signup
        // or an organic student ('none') gets no root share here.
        if (payment.referralDistrictAmount == null && parties.kind !== 'none') {
          const chainRootId = parties.kind === 'referred' ? parties.rootFranchiseId : null;
          const rootFranchise = await this.resolveRootFranchise(payment, chainRootId);
          if (rootFranchise && this.isActiveAt(rootFranchise.createdAt, payment.reviewedAt)) {
            payment.referralDistrictPartnerId = rootFranchise.id;
            payment.referralBaseAmount = payment.amount;
            payment.referralDistrictAmount = shareAmount(program.root, payment.amount);
            dirty = true;
          }
        }
      }
    }

    if (dirty) await this.paymentsRepository.save(payment);
  }

  // ---------------------------------------------------------------------------
  // Summaries (earned / paid / outstanding) per partner
  // ---------------------------------------------------------------------------

  async getSummaries(
    channel: CommissionChannel,
    partnerIds: string[],
  ): Promise<Map<string, PartnerCommissionSummary>> {
    const map = new Map<string, PartnerCommissionSummary>();
    const ids = [...new Set(partnerIds.filter(Boolean))];
    if (ids.length === 0) return map;

    const earnedRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.commissionPartnerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.commissionAmount), 0)', 'earned')
      .where('p.commissionChannel = :channel', { channel })
      .andWhere('p.commissionPartnerId IN (:...ids)', { ids })
      .andWhere('p.commissionAmount IS NOT NULL')
      .groupBy('p.commissionPartnerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    const paidRows = await this.payoutsRepository
      .createQueryBuilder('po')
      .select('po.partnerId', 'pid')
      .addSelect('COALESCE(SUM(po.amount), 0)', 'paid')
      .where('po.channel = :channel', { channel })
      .andWhere('po.partnerId IN (:...ids)', { ids })
      .groupBy('po.partnerId')
      .getRawMany<{ pid: string; paid: string }>();

    const paidByPartner = new Map(
      paidRows.map((r) => [r.pid, Number(r.paid)]),
    );

    for (const id of ids) {
      const e = earnedRows.find((r) => r.pid === id);
      const earned = e ? Number(e.earned) : 0;
      const paid = paidByPartner.get(id) ?? 0;
      map.set(id, {
        earned,
        paid,
        outstanding: earned - paid,
        confirmedCount: e ? Number(e.count) : 0,
      });
    }
    return map;
  }

  async getSummary(
    channel: CommissionChannel,
    partnerId: string,
  ): Promise<PartnerCommissionSummary> {
    const map = await this.getSummaries(channel, [partnerId]);
    return map.get(partnerId) ?? { ...EMPTY_SUMMARY };
  }

  /**
   * Combined earnings for area managers: their franchise referral commission
   * (individuals who used their code) PLUS their district area override
   * (students/employees in their district). Payouts settle the combined balance.
   */
  async getManagerSummaries(
    managerIds: string[],
  ): Promise<Map<string, ManagerCommissionSummary>> {
    const map = new Map<string, ManagerCommissionSummary>();
    const ids = [...new Set(managerIds.filter(Boolean))];
    if (ids.length === 0) return map;

    const frRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.commissionPartnerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.commissionAmount), 0)', 'earned')
      .where('p.commissionChannel = :ch', { ch: CommissionChannel.FRANCHISE })
      .andWhere('p.commissionPartnerId IN (:...ids)', { ids })
      .andWhere('p.commissionAmount IS NOT NULL')
      .groupBy('p.commissionPartnerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    const arRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.areaManagerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.areaCommissionAmount), 0)', 'earned')
      .where('p.areaManagerId IN (:...ids)', { ids })
      .andWhere('p.areaCommissionAmount IS NOT NULL')
      .groupBy('p.areaManagerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    const refRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.referralPartnerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.referralCommissionAmount), 0)', 'earned')
      // A franchise is the referral partner on REFERRAL_DISTRICT, and on REFERRAL_INDIVIDUAL when a country
      // franchise takes a whole chain (Q3). Both count toward its balance.
      .where('p.referralChannel IN (:...refChannels)', {
        refChannels: [CommissionChannel.REFERRAL_DISTRICT, CommissionChannel.REFERRAL_INDIVIDUAL],
      })
      .andWhere('p.referralPartnerId IN (:...ids)', { ids })
      .andWhere('p.referralCommissionAmount IS NOT NULL')
      // Only confirmed referee payments count, matching franchise/area earnings.
      .andWhere('p.status = :confirmed', { confirmed: PaymentStatus.CONFIRMED })
      .groupBy('p.referralPartnerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    // District geographic override earned on INDIVIDUAL referrals (a separate
    // payment slot so it never collides with the primary referral above).
    const refDistrictRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.referralDistrictPartnerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.referralDistrictAmount), 0)', 'earned')
      .where('p.referralDistrictPartnerId IN (:...ids)', { ids })
      .andWhere('p.referralDistrictAmount IS NOT NULL')
      .andWhere('p.status = :confirmed', { confirmed: PaymentStatus.CONFIRMED })
      .groupBy('p.referralDistrictPartnerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    // Distinct confirmed registrations per manager: one registration that pays
    // both the franchise commission and a referral reward counts once.
    const regRows: Array<{ pid: string; count: string }> = await this.paymentsRepository.query(
      `SELECT pid, COUNT(DISTINCT pay_id) AS count FROM (
         SELECT "commissionPartnerId" AS pid, id AS pay_id FROM payments
           WHERE status = 'confirmed' AND "commissionChannel" = 'franchise' AND "commissionPartnerId" = ANY($1::uuid[])
         UNION
         SELECT "referralPartnerId", id FROM payments
           WHERE status = 'confirmed' AND "referralChannel" IN ('referral_district', 'referral_individual') AND "referralPartnerId" = ANY($1::uuid[])
         UNION
         SELECT "referralDistrictPartnerId", id FROM payments
           WHERE status = 'confirmed' AND "referralDistrictPartnerId" = ANY($1::uuid[])
       ) t GROUP BY pid`,
      [ids],
    );

    const paidRows = await this.payoutsRepository
      .createQueryBuilder('po')
      .select('po.partnerId', 'pid')
      .addSelect('COALESCE(SUM(po.amount), 0)', 'paid')
      .where('po.partnerId IN (:...ids)', { ids })
      .groupBy('po.partnerId')
      .getRawMany<{ pid: string; paid: string }>();

    const registrations = new Map(regRows.map((r) => [r.pid, Number(r.count)]));
    const fr = new Map(frRows.map((r) => [r.pid, r]));
    const ar = new Map(arRows.map((r) => [r.pid, r]));
    const ref = new Map(refRows.map((r) => [r.pid, r]));
    const refDist = new Map(refDistrictRows.map((r) => [r.pid, r]));
    const paidBy = new Map(paidRows.map((r) => [r.pid, Number(r.paid)]));

    for (const id of ids) {
      const franchiseEarned = Number(fr.get(id)?.earned ?? 0);
      const areaEarned = Number(ar.get(id)?.earned ?? 0);
      // A district's referral earnings = direct district referrals PLUS the
      // geographic override on their individuals' referrals.
      const referralEarned =
        Number(ref.get(id)?.earned ?? 0) + Number(refDist.get(id)?.earned ?? 0);
      const referralCount =
        Number(ref.get(id)?.count ?? 0) + Number(refDist.get(id)?.count ?? 0);
      const earned = franchiseEarned + areaEarned + referralEarned;
      const paid = paidBy.get(id) ?? 0;
      map.set(id, {
        franchiseEarned,
        areaEarned,
        referralEarned,
        earned,
        paid,
        outstanding: earned - paid,
        franchiseCount: Number(fr.get(id)?.count ?? 0),
        areaCount: Number(ar.get(id)?.count ?? 0),
        referralCount,
        confirmedRegistrations: registrations.get(id) ?? 0,
      });
    }
    return map;
  }

  /**
   * Referral earnings for one or more INDIVIDUAL referrers (people who referred
   * others with their own code). Mirrors the manager summary but for the
   * referral_individual channel, and settles against individual-channel payouts.
   */
  async getIndividualReferralSummaries(
    individualIds: string[],
  ): Promise<Map<string, PartnerCommissionSummary>> {
    const map = new Map<string, PartnerCommissionSummary>();
    const ids = [...new Set(individualIds.filter(Boolean))];
    if (ids.length === 0) return map;

    const earnedRows = await this.paymentsRepository
      .createQueryBuilder('p')
      .select('p.referralPartnerId', 'pid')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(p.referralCommissionAmount), 0)', 'earned')
      .where('p.referralChannel = :ch', {
        ch: CommissionChannel.REFERRAL_INDIVIDUAL,
      })
      .andWhere('p.referralPartnerId IN (:...ids)', { ids })
      .andWhere('p.referralCommissionAmount IS NOT NULL')
      .andWhere('p.status = :confirmed', { confirmed: PaymentStatus.CONFIRMED })
      .groupBy('p.referralPartnerId')
      .getRawMany<{ pid: string; count: string; earned: string }>();

    const paidRows = await this.payoutsRepository
      .createQueryBuilder('po')
      .select('po.partnerId', 'pid')
      .addSelect('COALESCE(SUM(po.amount), 0)', 'paid')
      .where('po.channel = :ch', { ch: CommissionChannel.REFERRAL_INDIVIDUAL })
      .andWhere('po.partnerId IN (:...ids)', { ids })
      .groupBy('po.partnerId')
      .getRawMany<{ pid: string; paid: string }>();

    const paidBy = new Map(paidRows.map((r) => [r.pid, Number(r.paid)]));
    for (const id of ids) {
      const e = earnedRows.find((r) => r.pid === id);
      const earned = e ? Number(e.earned) : 0;
      const paid = paidBy.get(id) ?? 0;
      map.set(id, {
        earned,
        paid,
        outstanding: earned - paid,
        confirmedCount: e ? Number(e.count) : 0,
      });
    }
    return map;
  }

  /** How many people a student/employee/individual has referred (via person_referrals). */
  async countPersonReferralsBy(
    referrerType: 'individual' | 'student' | 'employee',
    referrerId: string,
  ): Promise<number> {
    if (!referrerId) return 0;
    return this.personReferralsRepository.count({
      where: { referrerType, referrerId },
    });
  }

  async getIndividualReferralSummary(
    individualId: string,
  ): Promise<PartnerCommissionSummary> {
    const map = await this.getIndividualReferralSummaries([individualId]);
    return map.get(individualId) ?? { ...EMPTY_SUMMARY };
  }

  /**
   * The individual student/employee registrations that earned this area
   * manager their district override, newest first. Lets the manager see which
   * registrations their override came from (name · type · plan · amount · date),
   * not just the total.
   */
  async listAreaRegistrations(managerId: string): Promise<
    Array<{
      id: string;
      name: string;
      type: 'student' | 'employee';
      productVariant: number | null;
      amount: number;
      date: Date;
    }>
  > {
    if (!managerId) return [];
    const rows = await this.paymentsRepository.find({
      where: { areaManagerId: managerId },
      order: { reviewedAt: 'DESC' },
    });
    const withOverride = rows.filter((p) => p.areaCommissionAmount != null);
    if (withOverride.length === 0) return [];

    const studentIds = withOverride
      .map((p) => p.studentId)
      .filter((id): id is string => Boolean(id));
    const employeeIds = withOverride
      .map((p) => p.employeeId)
      .filter((id): id is string => Boolean(id));

    const [students, employees] = await Promise.all([
      studentIds.length
        ? this.studentsRepository.find({
            where: { id: In(studentIds) },
            select: { id: true, fullName: true },
          })
        : Promise.resolve([]),
      employeeIds.length
        ? this.employeesRepository.find({
            where: { id: In(employeeIds) },
            select: { id: true, fullName: true },
          })
        : Promise.resolve([]),
    ]);
    const studentName = new Map(students.map((s) => [s.id, s.fullName]));
    const employeeName = new Map(employees.map((e) => [e.id, e.fullName]));

    return withOverride.map((p) => ({
      id: p.id,
      name: p.studentId
        ? (studentName.get(p.studentId) ?? '—')
        : (employeeName.get(p.employeeId as string) ?? '—'),
      type: p.studentId ? 'student' : 'employee',
      productVariant: p.productVariant,
      amount: p.areaCommissionAmount ?? 0,
      date: p.reviewedAt ?? p.createdAt,
    }));
  }

  /**
   * Every confirmed earning a district manager holds, one row per earning, so the
   * manager can see exactly where each amount comes from.
   */
  async listManagerEarnings(managerId: string): Promise<ManagerEarning[]> {
    if (!managerId) return [];
    const rows = await this.paymentsRepository
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.student', 'student')
      .leftJoinAndSelect('p.individual', 'individual')
      .leftJoinAndSelect('p.employee', 'employee')
      .where('p.status = :confirmed', { confirmed: PaymentStatus.CONFIRMED })
      .andWhere(
        new Brackets((qb) =>
          qb
            .where('(p.commissionChannel = :franchise AND p.commissionPartnerId = :managerId)', {
              franchise: CommissionChannel.FRANCHISE,
              managerId,
            })
            .orWhere('p.areaManagerId = :managerId', { managerId })
            .orWhere('(p.referralChannel IN (:...refChannels) AND p.referralPartnerId = :managerId)', {
              refChannels: [CommissionChannel.REFERRAL_DISTRICT, CommissionChannel.REFERRAL_INDIVIDUAL],
              managerId,
            })
            .orWhere('p.referralDistrictPartnerId = :managerId', { managerId }),
        ),
      )
      .orderBy('p.reviewedAt', 'DESC')
      .getMany();

    const earnings: ManagerEarning[] = [];
    for (const p of rows) {
      const person = p.student ?? p.individual ?? p.employee;
      const base = {
        paymentId: p.id,
        name: person?.fullName ?? '—',
        registrationType: p.studentId ? 'Student' : p.employeeId ? 'Employee' : 'Individual',
        plan: p.productVariant,
        date: p.reviewedAt ?? p.createdAt,
      };
      if (
        p.commissionChannel === CommissionChannel.FRANCHISE &&
        p.commissionPartnerId === managerId &&
        p.commissionAmount != null
      ) {
        earnings.push({ ...base, source: 'franchise', amount: p.commissionAmount });
      }
      if (p.areaManagerId === managerId && p.areaCommissionAmount != null) {
        earnings.push({ ...base, source: 'district_override', amount: p.areaCommissionAmount });
      }
      if (
        (p.referralChannel === CommissionChannel.REFERRAL_DISTRICT ||
          p.referralChannel === CommissionChannel.REFERRAL_INDIVIDUAL) &&
        p.referralPartnerId === managerId &&
        p.referralCommissionAmount != null
      ) {
        earnings.push({ ...base, source: 'referral_reward', amount: p.referralCommissionAmount });
      }
      if (p.referralDistrictPartnerId === managerId && p.referralDistrictAmount != null) {
        earnings.push({ ...base, source: 'referral_district_override', amount: p.referralDistrictAmount });
      }
    }
    return earnings.filter((e) => e.amount > 0);
  }

  // ---------------------------------------------------------------------------
  // Payouts
  // ---------------------------------------------------------------------------

  /**
   * Outstanding balance (earned − already paid out) for one partner on a channel.
   * Area-manager franchise balances combine franchise + area + referral; individual
   * referral balances use the referral summary; every other channel is per-channel.
   */
  private async outstandingFor(channel: CommissionChannel, partnerId: string): Promise<number> {
    if (channel === CommissionChannel.FRANCHISE) {
      return (await this.getManagerSummaries([partnerId])).get(partnerId)?.outstanding ?? 0;
    }
    if (channel === CommissionChannel.REFERRAL_INDIVIDUAL) {
      return (await this.getIndividualReferralSummary(partnerId)).outstanding;
    }
    return (await this.getSummary(channel, partnerId)).outstanding;
  }

  /** Total PKR locked in still-pending payout requests for a partner/channel (optionally excluding one). */
  private async pendingRequestTotal(
    channel: CommissionChannel,
    partnerId: string,
    excludeRequestId?: string,
  ): Promise<number> {
    const qb = this.payoutRequestsRepository
      .createQueryBuilder('r')
      .select('COALESCE(SUM(r.amount), 0)', 'total')
      .where('r.channel = :channel', { channel })
      .andWhere('r.partnerId = :partnerId', { partnerId })
      .andWhere('r.status = :status', { status: CommissionPayoutRequestStatus.PENDING });
    if (excludeRequestId) qb.andWhere('r.id != :excludeRequestId', { excludeRequestId });
    const row = await qb.getRawOne<{ total: string }>();
    return Number(row?.total ?? 0);
  }

  async recordPayout(
    channel: CommissionChannel,
    partnerId: string,
    amount: number,
    reference: string | undefined,
    adminId: string,
  ): Promise<CommissionPayout> {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) {
      throw new BadRequestException('Enter a payout amount greater than zero.');
    }
    if (!COMMISSION_CHANNELS.includes(channel)) {
      throw new BadRequestException('Invalid commission channel.');
    }
    // A manual payout cannot exceed what is still available after reserving
    // money already locked in pending payout requests — otherwise the same
    // balance could be paid twice (manual payout + an approved request).
    const outstanding = await this.outstandingFor(channel, partnerId);
    const reserved = await this.pendingRequestTotal(channel, partnerId);
    const available = outstanding - reserved;
    if (value > available) {
      throw new BadRequestException(
        reserved > 0
          ? `Only PKR ${Math.max(0, available)} is available to pay now (PKR ${reserved} is locked in pending requests).`
          : `Only PKR ${Math.max(0, available)} is available to pay out.`,
      );
    }
    const payout = this.payoutsRepository.create({
      channel,
      partnerId,
      amount: value,
      reference: reference?.trim() || null,
      paidByUserId: adminId,
      paidAt: new Date(),
    });
    return this.payoutsRepository.save(payout);
  }

  listPayouts(
    channel: CommissionChannel,
    partnerId: string,
  ): Promise<CommissionPayout[]> {
    return this.payoutsRepository.find({
      where: { channel, partnerId },
      order: { paidAt: 'DESC' },
    });
  }

  async requestPayout(
    channel: CommissionChannel,
    partnerId: string,
    amount: number,
    details: {
      bankName: string;
      accountNumber: string;
      accountHolderName: string;
    },
  ): Promise<CommissionPayoutRequest> {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) {
      throw new BadRequestException('Enter a payout amount greater than zero.');
    }
    // Area managers withdraw a single combined balance (franchise referrals +
    // district area overrides + referral rewards), all booked under the
    // FRANCHISE channel. For every other channel the per-channel balance is the
    // right gate.
    const outstanding = await this.outstandingFor(channel, partnerId);
    const pending = await this.payoutRequestsRepository.findOne({
      where: { channel, partnerId, status: CommissionPayoutRequestStatus.PENDING },
    });
    if (pending) throw new BadRequestException('You already have a pending payout request.');
    // Available = outstanding minus anything already locked in a pending request
    // (there is none here, since one pending request is blocked above — kept for safety).
    const reserved = await this.pendingRequestTotal(channel, partnerId);
    const available = outstanding - reserved;
    if (value > available) {
      throw new BadRequestException('Requested amount exceeds your available balance.');
    }
    const { minimumPayout } = await this.getReferralProgram();
    if (minimumPayout > 0 && value < minimumPayout) {
      throw new BadRequestException(
        `The minimum payout request is PKR ${minimumPayout}.`,
      );
    }
    const bankName = details.bankName?.trim();
    const accountNumber = details.accountNumber?.trim();
    const accountHolderName = details.accountHolderName?.trim();
    if (!bankName || !accountNumber || !accountHolderName) {
      throw new BadRequestException('Complete all payment details before requesting payment.');
    }
    return this.payoutRequestsRepository.save(
      this.payoutRequestsRepository.create({
        channel,
        partnerId,
        amount: value,
        bankName,
        accountNumber,
        accountHolderName,
      }),
    );
  }

  listPayoutRequests(channel?: CommissionChannel, partnerId?: string) {
    return this.payoutRequestsRepository.find({
      where: { ...(channel ? { channel } : {}), ...(partnerId ? { partnerId } : {}) },
      order: { createdAt: 'DESC' },
    });
  }

  async reviewPayoutRequest(
    id: string,
    adminId: string,
    status: CommissionPayoutRequestStatus.APPROVED | CommissionPayoutRequestStatus.REJECTED,
    note?: string,
    paymentReference?: string,
  ) {
    const request = await this.payoutRequestsRepository.findOne({ where: { id } });
    if (!request || request.status !== CommissionPayoutRequestStatus.PENDING) {
      throw new BadRequestException('Payout request is not pending.');
    }
    request.status = status;
    request.adminNote = note?.trim() || null;
    request.paymentReference = paymentReference?.trim() || null;
    request.reviewedByUserId = adminId;
    request.reviewedAt = new Date();
    return this.payoutRequestsRepository.save(request);
  }

  async approvePayoutRequestWithProof(
    id: string,
    adminId: string,
    paymentReference: string,
    file: { buffer: Buffer; originalname: string },
  ) {
    const request = await this.payoutRequestsRepository.findOne({ where: { id } });
    if (!request || request.status !== CommissionPayoutRequestStatus.PENDING) {
      throw new BadRequestException('Payout request is not pending.');
    }
    const channel = request.channel as CommissionChannel;
    // Re-check the balance is still there (a manual payout may have consumed it
    // since the request was made), reserving every OTHER pending request.
    const outstanding = await this.outstandingFor(channel, request.partnerId);
    const reservedByOthers = await this.pendingRequestTotal(channel, request.partnerId, request.id);
    if (request.amount > outstanding - reservedByOthers) {
      throw new BadRequestException(
        'This balance is no longer available (it may have been paid out already). Reject this request instead.',
      );
    }
    const proof = await this.cloudinaryService.uploadBuffer(
      file.buffer,
      'student-smart-card/payout-proofs',
      file.originalname,
    );
    // Record the payout and flip the request status atomically, so a retry can
    // never create two payout rows for one request. Re-read the request inside
    // the transaction with a write lock and bail if it is no longer pending.
    return this.payoutsRepository.manager.transaction(async (em) => {
      const locked = await em.findOne(CommissionPayoutRequest, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked || locked.status !== CommissionPayoutRequestStatus.PENDING) {
        throw new BadRequestException('Payout request is not pending.');
      }
      await em.save(
        em.create(CommissionPayout, {
          channel,
          partnerId: locked.partnerId,
          amount: locked.amount,
          reference: paymentReference.trim() || null,
          paidByUserId: adminId,
          paidAt: new Date(),
        }),
      );
      locked.status = CommissionPayoutRequestStatus.APPROVED;
      locked.paymentReference = paymentReference.trim();
      locked.paymentProofUrl = proof.url;
      locked.paymentProofPublicId = proof.publicId;
      locked.reviewedByUserId = adminId;
      locked.reviewedAt = new Date();
      return em.save(locked);
    });
  }

  async confirmPayoutRequest(id: string, partnerId: string) {
    const request = await this.payoutRequestsRepository.findOne({ where: { id, partnerId } });
    if (!request || request.status !== CommissionPayoutRequestStatus.APPROVED) {
      throw new BadRequestException('This payout is not awaiting confirmation.');
    }
    request.status = CommissionPayoutRequestStatus.CONFIRMED;
    return this.payoutRequestsRepository.save(request);
  }

  /**
   * Admin closes a payout the partner never confirmed. Allowed only once the
   * request has been awaiting confirmation (APPROVED) for at least 7 days, so a
   * paid-out balance never stays stuck when the partner does not respond.
   */
  async adminClosePayoutRequest(id: string, adminId: string, note?: string) {
    const request = await this.payoutRequestsRepository.findOne({ where: { id } });
    if (!request || request.status !== CommissionPayoutRequestStatus.APPROVED) {
      throw new BadRequestException('Only a payout awaiting confirmation can be closed.');
    }
    const since = request.reviewedAt ? new Date(request.reviewedAt).getTime() : Date.now();
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    if (Date.now() - since < sevenDays) {
      throw new BadRequestException(
        'A payout can be closed only after 7 days awaiting confirmation.',
      );
    }
    request.status = CommissionPayoutRequestStatus.CONFIRMED;
    if (note?.trim()) {
      request.paymentReference = `${request.paymentReference ?? ''} [admin-closed: ${note.trim()}]`.trim();
    }
    request.reviewedByUserId = adminId;
    return this.payoutRequestsRepository.save(request);
  }

  // ---------------------------------------------------------------------------
  // Per-variant rate overrides (admin)
  // ---------------------------------------------------------------------------

  async getRateConfig(): Promise<{
    flat: {
      franchise: number;
      school: number;
      corporate: number;
      area_student: number;
      area_employee: number;
      referral_individual: number;
      referral_district: number;
    };
    overrides: Array<{ channel: string; productVariant: number; amount: number }>;
  }> {
    const settings = await this.settingsRepository.findOne({
      where: {},
      order: { createdAt: 'ASC' },
    });
    const overrides = await this.ratesRepository.find({
      order: { channel: 'ASC', productVariant: 'ASC' },
    });
    return {
      flat: {
        franchise: this.flatDefault(settings, 'franchise'),
        school: this.flatDefault(settings, 'school'),
        corporate: this.flatDefault(settings, 'corporate'),
        area_student: this.flatDefault(settings, 'area_student'),
        area_employee: this.flatDefault(settings, 'area_employee'),
        referral_individual: this.flatDefault(settings, 'referral_individual'),
        referral_district: this.flatDefault(settings, 'referral_district'),
      },
      overrides: overrides.map((o) => ({
        channel: o.channel,
        productVariant: o.productVariant,
        amount: o.amount,
      })),
    };
  }

  /**
   * Replace the full set of per-variant overrides with the supplied list.
   * Rows with a non-positive/blank amount are treated as "no override" and
   * removed, so clearing a cell falls back to the flat default.
   */
  async setOverrides(
    adminId: string,
    list: Array<{ channel: string; productVariant: number; amount: number | null }>,
  ): Promise<{ count: number }> {
    const valid = (list ?? []).filter(
      (r) =>
        RATE_KEYS.includes(r.channel as RateKey) &&
        Number.isInteger(Number(r.productVariant)),
    );
    await this.ratesRepository.manager.transaction(async (manager) => {
      await manager.clear(CommissionRate);
      const rows = valid
        .filter((r) => r.amount != null && Number(r.amount) > 0)
        .map((r) =>
          manager.create(CommissionRate, {
            channel: r.channel,
            productVariant: Number(r.productVariant),
            amount: Math.round(Number(r.amount)),
            updatedByUserId: adminId,
          }),
        );
      if (rows.length) await manager.save(rows);
    });
    const count = await this.ratesRepository.count();
    // Re-apply the new rates to confirmed-but-unpaid registrations.
    await this.recomputeUnpaid();
    return { count };
  }

  // ---------------------------------------------------------------------------
  // One-time backfill (also run by the migration; exposed for safety)
  // ---------------------------------------------------------------------------

  /** Snapshot commission on already-confirmed, attributed payments that have none. */
  async backfill(): Promise<{ recorded: number }> {
    const rows = await this.paymentsRepository
      .createQueryBuilder('p')
      .where('p.status = :s', { s: PaymentStatus.CONFIRMED })
      .andWhere('p.commissionAmount IS NULL')
      .getMany();
    let recorded = 0;
    for (const payment of rows) {
      await this.recordForPayment(payment);
      if (payment.commissionAmount != null) recorded += 1;
    }
    return { recorded };
  }
  /**
   * Fills in commission that was never priced: confirmed registrations whose amount is
   * null or 0 because the rate was not set at confirmation. Such an amount takes the
   * current rate once. Amounts that are already non-zero are frozen and are never
   * re-priced, so a rate change only affects payments confirmed after it (Phase 0).
   * Partners and managers that already received a payout are left untouched.
   */
  async recomputeUnpaid(): Promise<{ updated: number }> {
    // Partners that already received a payout — their numbers stay frozen.
    const paidRows = await this.payoutsRepository
      .createQueryBuilder('po')
      .select('po.partnerId', 'pid')
      .distinct(true)
      .getRawMany<{ pid: string }>();
    const settled = new Set(paidRows.map((r) => r.pid));

    const rows = await this.paymentsRepository
      .createQueryBuilder('p')
      .where('p.status = :s', { s: PaymentStatus.CONFIRMED })
      .getMany();

    let updated = 0;
    for (const payment of rows) {
      // Fill in any missing primary and/or area commission at the current rate.
      if (payment.commissionAmount == null || payment.areaCommissionAmount == null) {
        const beforePrimary = payment.commissionAmount;
        const beforeArea = payment.areaCommissionAmount;
        await this.recordForPayment(payment);
        if (
          payment.commissionAmount !== beforePrimary ||
          payment.areaCommissionAmount !== beforeArea
        ) {
          updated += 1;
        }
      }

      let dirty = false;

      // Price the primary commission only while it is unset (unless that partner was paid).
      if (
        payment.commissionChannel &&
        payment.commissionPartnerId &&
        isUnsetAmount(payment.commissionAmount) &&
        !settled.has(payment.commissionPartnerId)
      ) {
        const amount = await this.getRate(
          payment.commissionChannel,
          payment.productVariant,
        );
        if (amount !== payment.commissionAmount) {
          payment.commissionAmount = amount;
          dirty = true;
        }
      }

      // Price the area override only while it is unset (unless that manager was paid).
      if (
        payment.areaManagerId &&
        isUnsetAmount(payment.areaCommissionAmount) &&
        !settled.has(payment.areaManagerId)
      ) {
        const key = payment.studentId ? 'area_student' : 'area_employee';
        const amount = await this.getRate(key, payment.productVariant);
        if (amount !== payment.areaCommissionAmount) {
          payment.areaCommissionAmount = amount;
          dirty = true;
        }
      }

      if (dirty) {
        await this.paymentsRepository.save(payment);
        updated += 1;
      }
    }
    return { updated };
  }
}
