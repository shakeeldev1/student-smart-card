import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  EMAIL_SERVICE,
  type ApplicationDecision,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { notifySafely, resolveContactEmail } from '../email/notify.util';
import { Company } from './entities/company.entity';
import { AreaManager } from '../area/entities/area-manager.entity';
import { AreaLevel } from '../area/enums/area-level.enum';
import { matchDistrictFranchise } from '../institutions/utils/franchise-match.util';
import { shouldAutoLinkFranchise } from '../institutions/utils/franchise-link-rules';
import { LINKABLE_FRANCHISE_LEVELS, NOT_LINKABLE_FRANCHISE_MESSAGE } from '../area/utils/linkable-franchise';
import { Employee } from './entities/employee.entity';
import {
  buildReferralCode,
  referralCodePrefix,
} from '../area/franchise-code.util';
import { CommissionService } from '../commission/commission.service';
import { CommissionChannel } from '../commission/enums/commission-channel.enum';
import { InstitutionApprovalStatus } from '../institutions/enums/institution-approval-status.enum';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { parseDateRange } from '../../common/utils/date-range.util';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import type { Multer } from 'multer';

export interface CompanyAdminFilters {
  status?: InstitutionApprovalStatus;
  search?: string;
  startDate?: string;
  endDate?: string;
}

export interface CreateCompanyInput {
  ownerUserId: string;
  /** Franchise chosen with a code at signup (null when none). */
  franchiseId?: string | null;
  franchiseDecidedByAdmin?: boolean;
  name: string;
  registrationNumber: string;
  address: string;
  city: string;
  province?: string;
  region?: string;
  district?: string;
  tehsil?: string;
  contactNumber: string;
  officialEmail: string;
  hrPersonName: string;
  authorizedPersonDesignation: string;
  authorizedPersonCnic: string;
  authorizedPersonMobile: string;
  numberOfEmployees: number;
}

@Injectable()
export class CompaniesService {
  private readonly logger = new Logger(CompaniesService.name);

  constructor(
    @InjectRepository(Company)
    private readonly companiesRepository: Repository<Company>,
    @InjectRepository(AreaManager)
    private readonly areaManagersRepository: Repository<AreaManager>,
    @InjectRepository(Employee)
    private readonly employeesRepository: Repository<Employee>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly commissionService: CommissionService,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
  ) {}

  // ---------------------------------------------------------------------------
  // Referral programme: a reference code per company + per-head earnings.
  // Attribution rides the existing employee.companyId link; the code is only an
  // identifier for admin management and payouts.
  // ---------------------------------------------------------------------------

  /** Generate + persist a unique SSC-COR reference code if the company lacks one. */
  async ensureReferralCode(company: Company): Promise<string> {
    if (company.referralCode) return company.referralCode;
    const prefix = referralCodePrefix('COR', company.province, company.district);
    const existing = await this.companiesRepository
      .createQueryBuilder('c')
      .where('c.referralCode LIKE :prefix', { prefix: `${prefix}%` })
      .getCount();
    let serial = existing + 1;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const code = buildReferralCode(
        'COR',
        company.province,
        company.district,
        serial,
      );
      const clash = await this.companiesRepository.findOne({
        where: { referralCode: code },
      });
      if (!clash) {
        company.referralCode = code;
        await this.companiesRepository.save(company);
        return code;
      }
      serial += 1;
    }
  }

  /** Total enrolled employee count per company id. */
  private async getEmployeeCounts(
    companyIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (companyIds.length === 0) return map;
    const rows = await this.employeesRepository
      .createQueryBuilder('e')
      .select('e.companyId', 'cid')
      .addSelect('COUNT(*)', 'total')
      .where('e.companyId IN (:...ids)', { ids: companyIds })
      .groupBy('e.companyId')
      .getRawMany<{ cid: string; total: string }>();
    for (const r of rows) map.set(r.cid, Number(r.total));
    return map;
  }

  /** Self-service: one company's code, counts and earned/paid/outstanding. */
  async getMyReferral(ownerUserId: string) {
    const company = await this.findByOwnerUserId(ownerUserId);
    if (!company) {
      throw new NotFoundException('No company found for this account');
    }
    const code = await this.ensureReferralCode(company);
    const [counts, summary, payouts, payoutRequests] = await Promise.all([
      this.getEmployeeCounts([company.id]),
      this.commissionService.getSummary(CommissionChannel.CORPORATE, company.id),
      this.commissionService.listPayouts(CommissionChannel.CORPORATE, company.id),
      this.commissionService.listPayoutRequests(
        CommissionChannel.CORPORATE,
        company.id,
      ),
    ]);
    return {
      code,
      totalEmployees: counts.get(company.id) ?? 0,
      confirmedEmployees: summary.confirmedCount,
      earned: summary.earned,
      paid: summary.paid,
      outstanding: summary.outstanding,
      payouts,
      payoutRequests,
    };
  }

  /** Company self-service: request a payout of outstanding commission. */
  async requestPayout(
    ownerUserId: string,
    amount: number,
    details: { bankName: string; accountNumber: string; accountHolderName: string },
  ) {
    const company = await this.findByOwnerUserId(ownerUserId);
    if (!company) {
      throw new NotFoundException('No company found for this account');
    }
    return this.commissionService.requestPayout(
      CommissionChannel.CORPORATE,
      company.id,
      amount,
      details,
    );
  }

  /** Company self-service: confirm receipt of an approved payout. */
  async confirmPayout(ownerUserId: string, requestId: string) {
    const company = await this.findByOwnerUserId(ownerUserId);
    if (!company) {
      throw new NotFoundException('No company found for this account');
    }
    return this.commissionService.confirmPayoutRequest(requestId, company.id);
  }

  /** Admin: every company with its code, counts and earned/paid/outstanding. */
  async listReferralStatsForAdmin() {
    const companies = await this.companiesRepository.find({
      order: { createdAt: 'DESC' },
    });
    for (const c of companies) {
      if (!c.referralCode) await this.ensureReferralCode(c);
    }
    const ids = companies.map((c) => c.id);
    const [counts, summaries] = await Promise.all([
      this.getEmployeeCounts(ids),
      this.commissionService.getSummaries(CommissionChannel.CORPORATE, ids),
    ]);
    return companies.map((c) => {
      const s = summaries.get(c.id);
      return {
        id: c.id,
        name: c.name,
        city: c.city,
        referralCode: c.referralCode,
        totalEmployees: counts.get(c.id) ?? 0,
        confirmedEmployees: s?.confirmedCount ?? 0,
        earned: s?.earned ?? 0,
        paid: s?.paid ?? 0,
        outstanding: s?.outstanding ?? 0,
      };
    });
  }

  createWithManager(
    manager: EntityManager,
    input: CreateCompanyInput,
  ): Promise<Company> {
    const company = manager.create(Company, input);
    return manager.save(company);
  }

  findByOwnerUserId(ownerUserId: string): Promise<Company | null> {
    return this.companiesRepository.findOne({ where: { ownerUserId } });
  }

  findByRegistrationNumber(registrationNumber: string): Promise<Company | null> {
    return this.companiesRepository.findOne({ where: { registrationNumber } });
  }

  async findById(id: string): Promise<Company> {
    const company = await this.companiesRepository.findOne({ where: { id } });
    if (!company) {
      throw new NotFoundException('Company not found');
    }
    return company;
  }

  /**
   * The district-level franchise that matches a company's district, or null when there is no single
   * match. Mirrors the school rule: ambiguous matches are left for an admin.
   */
  async findFranchiseIdForDistrict(district: string | null): Promise<string | null> {
    const managers = await this.areaManagersRepository.find({
      where: { level: AreaLevel.DISTRICT },
      select: { id: true, level: true, district: true },
    });
    return matchDistrictFranchise(district, managers);
  }

  async approve(id: string, approvedByUserId: string): Promise<Company> {
    const company = await this.findById(id);
    company.approvalStatus = InstitutionApprovalStatus.APPROVED;
    company.approvedByUserId = approvedByUserId;
    company.approvedAt = new Date();
    company.rejectionReason = null;
    // Link the company to its district franchise once, unless it has a link or an admin decision (same rule as schools).
    if (shouldAutoLinkFranchise(company)) {
      company.franchiseId = await this.findFranchiseIdForDistrict(company.district);
    }
    const saved = await this.companiesRepository.save(company);
    // Assign a reference code on approval so it exists before the company asks.
    await this.ensureReferralCode(saved).catch(() => undefined);
    await this.notifyDecision(saved, 'approved', null);
    return saved;
  }

  async reject(id: string, reason?: string): Promise<Company> {
    const company = await this.findById(id);
    company.approvalStatus = InstitutionApprovalStatus.REJECTED;
    company.rejectionReason = reason ?? null;
    const saved = await this.companiesRepository.save(company);
    await this.notifyDecision(saved, 'rejected', saved.rejectionReason);
    return saved;
  }

  /** Tells the company owner the outcome of their registration. A failed send never fails the review. */
  private async notifyDecision(
    company: Company,
    decision: ApplicationDecision,
    reason: string | null,
  ): Promise<void> {
    await notifySafely(this.logger, 'Registration decision', async () => {
      const to = await resolveContactEmail(
        this.companiesRepository.manager,
        null,
        company.ownerUserId,
      );
      if (!to) return;
      await this.emailService.sendApplicationDecisionEmail(to, {
        name: company.name,
        applicationLabel: 'company registration',
        decision,
        reason,
      });
    });
  }

  async findAllAdmin(
    filters: CompanyAdminFilters = {},
  ): Promise<Array<Company & { enrolledEmployees: number }>> {
    const qb = this.companiesRepository
      .createQueryBuilder('company')
      .leftJoinAndSelect('company.ownerUser', 'ownerUser');

    if (filters.status) {
      qb.andWhere('company.approvalStatus = :status', { status: filters.status });
    }
    if (filters.search) {
      qb.andWhere(
        '(company.name ILIKE :search OR company.registrationNumber ILIKE :search OR company.city ILIKE :search)',
        { search: `%${filters.search}%` },
      );
    }
    const { from, to } = parseDateRange(filters.startDate, filters.endDate);
    if (from) qb.andWhere('company.createdAt >= :fromDate', { fromDate: from });
    if (to) qb.andWhere('company.createdAt <= :toDate', { toDate: to });

    qb.orderBy('company.createdAt', 'DESC');
    const companies = await qb.getMany();
    if (companies.length === 0) return [];

    const counts = await this.employeesRepository
      .createQueryBuilder('employee')
      .select('employee.companyId', 'companyId')
      .addSelect('COUNT(*)', 'count')
      .where('employee.companyId IN (:...ids)', {
        ids: companies.map((c) => c.id),
      })
      .groupBy('employee.companyId')
      .getRawMany<{ companyId: string; count: string }>();
    const byCompany = new Map(counts.map((r) => [r.companyId, Number(r.count)]));

    return companies.map((company) => ({
      ...company,
      enrolledEmployees: byCompany.get(company.id) ?? 0,
    }));
  }

  async updateOwn(ownerUserId: string, dto: UpdateCompanyDto): Promise<Company> {
    const company = await this.findByOwnerUserId(ownerUserId);
    if (!company) {
      throw new NotFoundException('No company found for this account');
    }
    Object.assign(company, dto);
    return this.companiesRepository.save(company);
  }

  async update(id: string, dto: UpdateCompanyDto): Promise<Company> {
    const company = await this.findById(id);
    Object.assign(company, dto);
    return this.companiesRepository.save(company);
  }

  /**
   * The franchise (district or country) whose code a company entered at signup. Throws when the
   * code is unknown, so a mistyped code is not silently dropped.
   */
  async findFranchiseByCode(code: string): Promise<AreaManager> {
    const manager = await this.areaManagersRepository.findOne({
      where: { franchiseCode: code.trim().toUpperCase() },
    });
    if (!manager) {
      throw new BadRequestException('Invalid franchise code. Check it or leave it blank.');
    }
    if (!LINKABLE_FRANCHISE_LEVELS.includes(manager.level)) {
      throw new BadRequestException(NOT_LINKABLE_FRANCHISE_MESSAGE);
    }
    return manager;
  }

  /** Admin only: set or clear a company's franchise. Counts as an admin decision. */
  async assignFranchise(id: string, franchiseId: string | null): Promise<Company> {
    const company = await this.findById(id);
    if (franchiseId) {
      const franchise = await this.areaManagersRepository.findOne({
        where: { id: franchiseId },
        select: { id: true, level: true },
      });
      if (!franchise) {
        throw new BadRequestException('franchiseId must be an existing franchise');
      }
      if (!LINKABLE_FRANCHISE_LEVELS.includes(franchise.level)) {
        throw new BadRequestException(NOT_LINKABLE_FRANCHISE_MESSAGE);
      }
    }
    company.franchiseId = franchiseId;
    company.franchiseDecidedByAdmin = true;
    return this.companiesRepository.save(company);
  }

  async uploadOwnLogo(
    ownerUserId: string,
    file: Multer.File,
  ): Promise<{ logoUrl: string }> {
    const company = await this.findByOwnerUserId(ownerUserId);
    if (!company) {
      throw new NotFoundException('No company found for this account');
    }
    const uploaded = await this.cloudinaryService.uploadBuffer(
      file.buffer,
      'student-smart-card/company-logos',
      file.originalname,
    );
    const previousPublicId = company.logoPublicId;
    company.logoUrl = uploaded.url;
    company.logoPublicId = uploaded.publicId;
    await this.companiesRepository.save(company);
    if (previousPublicId) {
      await this.cloudinaryService.destroy(previousPublicId);
    }
    return { logoUrl: uploaded.url };
  }
}
