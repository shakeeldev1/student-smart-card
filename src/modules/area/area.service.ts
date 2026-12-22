import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { ObjectLiteral, Repository, SelectQueryBuilder } from 'typeorm';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { Inject } from '@nestjs/common';
import { AreaManager } from './entities/area-manager.entity';
import { FranchiseSettings } from './entities/franchise-settings.entity';
import {
  AreaLevel,
  childLevel,
  requiredAreaColumns,
} from './enums/area-level.enum';
import { buildFranchiseCode, franchiseCodePrefix } from './franchise-code.util';
import { CreateAreaManagerDto } from './dto/create-area-manager.dto';
import { UpdateAreaManagerDto } from './dto/update-area-manager.dto';
import { Institution } from '../institutions/entities/institution.entity';
import { InstitutionApprovalStatus } from '../institutions/enums/institution-approval-status.enum';
import { Student } from '../students/entities/student.entity';
import { Individual } from '../individuals/entities/individual.entity';
import { Company } from '../corporate/entities/company.entity';
import { Employee } from '../corporate/entities/employee.entity';
import { Referral } from '../referrals/entities/referral.entity';
import { ApplicationStatus } from '../students/enums/application-status.enum';
import { Gender } from '../students/enums/gender.enum';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/enums/user-role.enum';
import {
  EMAIL_SERVICE,
  type EmailProvider,
} from '../email/interfaces/email-provider.interface';
import { CommissionService } from '../commission/commission.service';
import { CommissionChannel } from '../commission/enums/commission-channel.enum';

type GeoColumn = 'province' | 'region' | 'district' | 'tehsil';

export interface AreaScope {
  level: AreaLevel;
  province: string | null;
  region: string | null;
  district: string | null;
  tehsil: string | null;
}

/** A drill filter chosen inside the manager's own area. */
export interface SubFilter {
  region?: string;
  district?: string;
  tehsil?: string;
}

const SETUP_TOKEN_TTL_DAYS = 7;

@Injectable()
export class AreaService {
  constructor(
    @InjectRepository(AreaManager)
    private readonly managersRepository: Repository<AreaManager>,
    @InjectRepository(Institution)
    private readonly institutionsRepository: Repository<Institution>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    @InjectRepository(Referral)
    private readonly referralsRepository: Repository<Referral>,
    @InjectRepository(FranchiseSettings)
    private readonly franchiseSettingsRepository: Repository<FranchiseSettings>,
    @InjectRepository(Company)
    private readonly companiesRepository: Repository<Company>,
    private readonly usersService: UsersService,
    private readonly config: ConfigService,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailProvider,
    private readonly commissionService: CommissionService,
  ) {}

  // ---------------------------------------------------------------------------
  // Scope resolution
  // ---------------------------------------------------------------------------

  /** Loads the calling manager's assigned area, or throws if none exists. */
  async getScopeForUser(userId: string): Promise<AreaScope> {
    const manager = await this.managersRepository.findOne({
      where: { userId },
    });
    if (!manager) {
      throw new ForbiddenException(
        'No area is assigned to this account. Contact an administrator.',
      );
    }
    return {
      level: manager.level,
      province: manager.province,
      region: manager.region,
      district: manager.district,
      tehsil: manager.tehsil,
    };
  }

  /** Human-readable "Tehsil, District, Region, Province" trimmed to level. */
  private scopeLabel(scope: AreaScope): string {
    const parts = [scope.tehsil, scope.district, scope.region, scope.province]
      .filter((v): v is string => Boolean(v));
    return parts.join(', ');
  }

  async getMyArea(userId: string) {
    const scope = await this.getScopeForUser(userId);
    return {
      level: scope.level,
      province: scope.province,
      region: scope.region,
      district: scope.district,
      tehsil: scope.tehsil,
      label: this.scopeLabel(scope),
      childLevel: childLevel(scope.level),
    };
  }

  /** One [sql, params] pair per fixed geo column of the scope. */
  private scopeClauses(alias: string, scope: AreaScope): Array<[string, Record<string, string>]> {
    const clauses: Array<[string, Record<string, string>]> = [];
    if (scope.province) {
      clauses.push([`${alias}.province = :scopeProvince`, { scopeProvince: scope.province }]);
    }
    if (scope.region) {
      clauses.push([`${alias}.region = :scopeRegion`, { scopeRegion: scope.region }]);
    }
    if (scope.district) {
      clauses.push([`${alias}.district = :scopeDistrict`, { scopeDistrict: scope.district }]);
    }
    if (scope.tehsil) {
      clauses.push([`${alias}.tehsil = :scopeTehsil`, { scopeTehsil: scope.tehsil }]);
    }
    return clauses;
  }

  /** Applies every fixed geo column of the scope as an equality filter. */
  private applyScope<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    alias: string,
    scope: AreaScope,
  ): void {
    for (const [sql, params] of this.scopeClauses(alias, scope)) {
      qb.andWhere(sql, params);
    }
  }

  // ---------------------------------------------------------------------------
  // Commission ownership. A franchise sees the schools, companies, students and
  // individuals that earn it commission, following commission.service:
  //  - an individual: their franchise code, or the referral chain rooted at the franchise;
  //  - a school or company: linked to the franchise (district or country level only), or,
  //    for a district manager, located in its district and not admin-linked elsewhere;
  //  - a student or employee: their school or company is admin-linked to the franchise, or,
  //    for a district manager, they live in its district and their school is not admin-linked elsewhere;
  //  - province, region and tehsil managers earn nothing from schools, companies or students.
  // ---------------------------------------------------------------------------

  /** Geo clauses of the scope, AND-joined, with their parameters. */
  private geoCondition(alias: string, scope: AreaScope): { sql: string; params: Record<string, string> } {
    const clauses = this.scopeClauses(alias, scope);
    const params: Record<string, string> = {};
    for (const [, p] of clauses) Object.assign(params, p);
    return { sql: clauses.map(([sql]) => sql).join(' AND ') || '1 = 1', params };
  }

  /**
   * "A member of this school (or company) lives in the scope": a student of the school, or an employee of
   * the company, matched on the fixed geo columns. Each such member pays the district matching their own
   * location, so this decides which unlinked schools and companies the district earns from.
   */
  private memberInScopeCondition(
    kind: 'institution' | 'company',
    scope: AreaScope,
  ): { sql: string; params: Record<string, string> } {
    const member = kind === 'institution' ? 'student' : 'employee';
    const geo = this.geoCondition(member, scope);
    const memberQb =
      kind === 'institution'
        ? this.studentsRepository.manager
            .createQueryBuilder()
            .select('1')
            .from(Student, member)
            .where(`${member}.institutionId = ${kind}.id`)
        : this.companiesRepository.manager
            .createQueryBuilder()
            .select('1')
            .from(Employee, member)
            .where(`${member}.companyId = ${kind}.id`);
    memberQb.andWhere(geo.sql, geo.params);
    return { sql: memberQb.getQuery(), params: geo.params };
  }

  /**
   * Schools or companies whose commission comes to this franchise. An admin-decided link pays the linked
   * district or country franchise. An unlinked school or company pays each member's own district, so for a
   * district manager it is owned when one of its members lives in that district.
   */
  private ownedInstitutionCondition(
    kind: 'institution' | 'company',
    scope: AreaScope,
    managerId: string | null,
  ): { sql: string; params: Record<string, string> } | null {
    if (!managerId) return null;
    const decided = `COALESCE(${kind}.franchiseDecidedByAdmin, false)`;
    if (scope.level === AreaLevel.COUNTRY) {
      return {
        sql: `(${kind}.franchiseId = :ownerId AND ${decided} = true)`,
        params: { ownerId: managerId },
      };
    }
    if (scope.level === AreaLevel.DISTRICT) {
      const member = this.memberInScopeCondition(kind, scope);
      return {
        sql: `((${kind}.franchiseId = :ownerId AND ${decided} = true) OR (${decided} = false AND EXISTS (${member.sql})))`,
        params: { ownerId: managerId, ...member.params },
      };
    }
    return null;
  }

  /** Students (alias `student`) whose commission comes to this franchise, judged through their school (`inst`). */
  private ownedStudentCondition(
    scope: AreaScope,
    managerId: string | null,
    inst: string,
  ): { sql: string; params: Record<string, string> } | null {
    if (!managerId) return null;
    const decided = `COALESCE(${inst}.franchiseDecidedByAdmin, false)`;
    if (scope.level === AreaLevel.DISTRICT) {
      const geo = this.geoCondition('student', scope);
      return {
        sql: `((${inst}.franchiseId = :ownerId AND ${decided} = true) OR (${geo.sql} AND ${decided} = false))`,
        params: { ownerId: managerId, ...geo.params },
      };
    }
    if (scope.level === AreaLevel.COUNTRY) {
      return {
        sql: `(${inst}.franchiseId = :ownerId AND ${decided} = true)`,
        params: { ownerId: managerId },
      };
    }
    return null;
  }

  /** Individuals who earn this franchise: their franchise code, or a referral chain rooted at it. */
  private ownedIndividualCondition(
    managerId: string | null,
  ): { sql: string; params: Record<string, string> } | null {
    if (!managerId) return null;
    return {
      sql: '(individual.franchiseId = :ownerId OR individual.rootFranchiseId = :ownerId)',
      params: { ownerId: managerId },
    };
  }

  /** Applies an ownership condition. Null means the franchise owns nothing here, so no row matches. */
  private applyOwned<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    condition: { sql: string; params: Record<string, string> } | null,
  ): void {
    if (!condition) {
      qb.andWhere('1 = 0');
      return;
    }
    qb.andWhere(condition.sql, condition.params);
  }

  /** Applies the student ownership rule, joining the student's school as `instAlias` unless already joined. */
  private applyOwnedStudents<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    scope: AreaScope,
    managerId: string | null,
    instAlias = 'inst',
  ): void {
    const joined = qb.expressionMap.joinAttributes.some((j) => j.alias.name === instAlias);
    if (!joined) qb.leftJoin('student.institution', instAlias);
    this.applyOwned(qb, this.ownedStudentCondition(scope, managerId, instAlias));
  }


  /**
   * Applies a drill-down filter, but only for tiers strictly below the
   * manager's own level (a manager can never widen past their scope).
   */
  private applySubFilter<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    alias: string,
    scope: AreaScope,
    filter: SubFilter,
  ): void {
    if (!scope.region && filter.region) {
      qb.andWhere(`${alias}.region = :fRegion`, { fRegion: filter.region });
    }
    if (!scope.district && filter.district) {
      qb.andWhere(`${alias}.district = :fDistrict`, {
        fDistrict: filter.district,
      });
    }
    if (!scope.tehsil && filter.tehsil) {
      qb.andWhere(`${alias}.tehsil = :fTehsil`, { fTehsil: filter.tehsil });
    }
  }

  /**
   * Plain geographic counts for the area, for information only. These are not commission figures: they
   * include every school, company, student and individual in the area, whoever they pay.
   */
  private async getAreaOverview(scope: AreaScope) {
    const geoCount = <T extends ObjectLiteral>(qb: SelectQueryBuilder<T>, alias: string) => {
      this.applyScope(qb, alias, scope);
      return qb.getCount();
    };
    const [schools, students, companies, individuals] = await Promise.all([
      geoCount(
        this.institutionsRepository
          .createQueryBuilder('institution')
          .where('institution.approvalStatus = :approved', {
            approved: InstitutionApprovalStatus.APPROVED,
          }),
        'institution',
      ),
      geoCount(this.studentsRepository.createQueryBuilder('student'), 'student'),
      geoCount(
        this.companiesRepository
          .createQueryBuilder('company')
          .where('company.approvalStatus = :approved', {
            approved: InstitutionApprovalStatus.APPROVED,
          }),
        'company',
      ),
      geoCount(this.individualsRepository.createQueryBuilder('individual'), 'individual'),
    ]);
    return { areaOverview: { schools, students, companies, individuals } };
  }

  /**
   * Companies, individuals and franchise earnings for the dashboard. Companies and individuals are the
   * ones that earn this franchise commission (see the ownership rules above). Aggregates only.
   */
  private async getBroaderAnalytics(scope: AreaScope, managerId: string | null) {
    // Companies: approved only, same rule as the Companies page.
    const companyQb = () => {
      const qb = this.companiesRepository
        .createQueryBuilder('company')
        .where('company.approvalStatus = :approved', {
          approved: InstitutionApprovalStatus.APPROVED,
        });
      this.applyOwned(qb, this.ownedInstitutionCondition('company', scope, managerId));
      return qb;
    };

    const individualQb = () => {
      const qb = this.individualsRepository.createQueryBuilder('individual');
      this.applyOwned(qb, this.ownedIndividualCondition(managerId));
      return qb;
    };

    const individualStatusQb = individualQb()
      .select('individual.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('individual.status');

    const individualCardQb = individualQb()
      .leftJoin('individual.card', 'card')
      .select(`COALESCE("card"."status"::text, 'no_card')`, 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy(`COALESCE("card"."status"::text, 'no_card')`);

    const [
      companyCount,
      companyEmployeeRow,
      companyTop,
      linkedCompanies,
      individualTotal,
      individualStatusRows,
      individualCardRows,
      referredIndividuals,
      summaries,
    ] = await Promise.all([
      companyQb().getCount(),
      companyQb()
        .select('COALESCE(SUM(company.numberOfEmployees), 0)', 'total')
        .getRawOne<{ total: string }>(),
      companyQb()
        .select([
          'company.id',
          'company.name',
          'company.city',
          'company.district',
          'company.franchiseId',
          'company.numberOfEmployees',
        ])
        .orderBy('company.numberOfEmployees', 'DESC')
        .addOrderBy('company.name', 'ASC')
        .limit(8)
        .getMany(),
      managerId
        ? this.companiesRepository.count({
            where: {
              franchiseId: managerId,
              approvalStatus: InstitutionApprovalStatus.APPROVED,
            },
          })
        : Promise.resolve(0),
      individualQb().getCount(),
      individualStatusQb.getRawMany<{ status: string; count: string }>(),
      individualCardQb.getRawMany<{ status: string; count: string }>(),
      managerId
        ? this.individualsRepository.count({ where: { rootFranchiseId: managerId } })
        : Promise.resolve(0),
      managerId ? this.commissionService.getManagerSummaries([managerId]) : Promise.resolve(new Map()),
    ]);

    const asCount = (rows: Array<Record<string, string>>, key: string, value: string) =>
      Number(rows.find((row) => row[key] === value)?.count ?? 0);

    const summary = managerId ? summaries.get(managerId) : undefined;

    return {
      companies: {
        total: companyCount,
        linked: linkedCompanies,
        declaredEmployees: Number(companyEmployeeRow?.total ?? 0),
        top: companyTop.map((c) => ({
          id: c.id,
          name: c.name,
          city: c.city,
          district: c.district,
          numberOfEmployees: c.numberOfEmployees,
          linkedToFranchise: Boolean(managerId) && c.franchiseId === managerId,
        })),
      },
      individuals: {
        total: individualTotal,
        referred: referredIndividuals,
        statusBreakdown: {
          pending: asCount(individualStatusRows, 'status', ApplicationStatus.PENDING),
          approved: asCount(individualStatusRows, 'status', ApplicationStatus.APPROVED),
          changes_requested: asCount(individualStatusRows, 'status', ApplicationStatus.CHANGES_REQUESTED),
          rejected: asCount(individualStatusRows, 'status', ApplicationStatus.REJECTED),
        },
        cardBreakdown: {
          active: asCount(individualCardRows, 'status', 'active'),
          pending_verification: asCount(individualCardRows, 'status', 'pending_verification'),
          suspended: asCount(individualCardRows, 'status', 'suspended'),
          expired: asCount(individualCardRows, 'status', 'expired'),
          no_card: asCount(individualCardRows, 'status', 'no_card'),
        },
      },
      earnings: {
        earned: summary?.earned ?? 0,
        paid: summary?.paid ?? 0,
        outstanding: summary?.outstanding ?? 0,
        franchiseEarned: summary?.franchiseEarned ?? 0,
        areaEarned: summary?.areaEarned ?? 0,
        referralEarned: summary?.referralEarned ?? 0,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Manager-facing analytics (aggregate only — never student PII)
  // ---------------------------------------------------------------------------

  async getAnalytics(userId: string) {
    const scope = await this.getScopeForUser(userId);
    const child = childLevel(scope.level);
    const managerId = await this.getManagerId(userId);

    const schoolsQb = this.institutionsRepository
      .createQueryBuilder('institution')
      .where('institution.approvalStatus = :approved', {
        approved: InstitutionApprovalStatus.APPROVED,
      });
    this.applyOwned(schoolsQb, this.ownedInstitutionCondition('institution', scope, managerId));

    const studentsCountQb = this.studentsRepository.createQueryBuilder('student');
    this.applyOwnedStudents(studentsCountQb, scope, managerId);

    const genderQb = this.studentsRepository
      .createQueryBuilder('student')
      .select('student.gender', 'gender')
      .addSelect('COUNT(*)', 'count')
      .groupBy('student.gender');
    this.applyOwnedStudents(genderQb, scope, managerId);

    const statusQb = this.studentsRepository
      .createQueryBuilder('student')
      .select('student.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('student.status');
    this.applyOwnedStudents(statusQb, scope, managerId);

    const cardQb = this.studentsRepository
      .createQueryBuilder('student')
      .leftJoin('student.card', 'card')
      .select(`COALESCE("card"."status"::text, 'no_card')`, 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy(`COALESCE("card"."status"::text, 'no_card')`);
    this.applyOwnedStudents(cardQb, scope, managerId);

    const topSchoolsQb = this.studentsRepository
      .createQueryBuilder('student')
      .innerJoin('student.institution', 'institution')
      .select('institution.id', 'id')
      .addSelect('institution.name', 'name')
      .addSelect('institution.principalName', 'principalName')
      .addSelect('COUNT(*)', 'count')
      .groupBy('institution.id')
      .addGroupBy('institution.name')
      .addGroupBy('institution.principalName')
      .orderBy('count', 'DESC')
      .limit(8);
    this.applyOwnedStudents(topSchoolsQb, scope, managerId, 'institution');

    const trendQb = this.studentsRepository
      .createQueryBuilder('student')
      .select(`to_char("student"."createdAt", 'YYYY-MM')`, 'month')
      .addSelect('COUNT(*)', 'count')
      .where(
        `"student"."createdAt" >= (date_trunc('month', now()) - interval '5 months')`,
      )
      .groupBy('month')
      .orderBy('month', 'ASC');
    this.applyOwnedStudents(trendQb, scope, managerId);

    const [
      schools,
      students,
      certificatesIssued,
      genderRows,
      statusRows,
      cardRows,
      topSchoolRows,
      trendRows,
      subAreas,
    ] = await Promise.all([
      schoolsQb.getCount(),
      studentsCountQb.getCount(),
      (() => {
        const qb = this.studentsRepository
          .createQueryBuilder('student')
          .where('student.certificateIssued = true');
        this.applyOwnedStudents(qb, scope, managerId);
        return qb.getCount();
      })(),
      genderQb.getRawMany<{ gender: string; count: string }>(),
      statusQb.getRawMany<{ status: string; count: string }>(),
      cardQb.getRawMany<{ status: string; count: string }>(),
      topSchoolsQb.getRawMany<{
        id: string;
        name: string;
        principalName: string;
        count: string;
      }>(),
      trendQb.getRawMany<{ month: string; count: string }>(),
      this.getSubAreaDistribution(scope, managerId),
    ]);

    const asCount = (
      rows: Array<Record<string, string>>,
      key: string,
      value: string,
    ) => Number(rows.find((row) => row[key] === value)?.count ?? 0);

    const genderBreakdown = {
      male: asCount(genderRows, 'gender', Gender.MALE),
      female: asCount(genderRows, 'gender', Gender.FEMALE),
    };

    const statusBreakdown = {
      pending: asCount(statusRows, 'status', ApplicationStatus.PENDING),
      approved: asCount(statusRows, 'status', ApplicationStatus.APPROVED),
      changes_requested: asCount(
        statusRows,
        'status',
        ApplicationStatus.CHANGES_REQUESTED,
      ),
      rejected: asCount(statusRows, 'status', ApplicationStatus.REJECTED),
    };

    const cardBreakdown = {
      active: asCount(cardRows, 'status', 'active'),
      pending_verification: asCount(cardRows, 'status', 'pending_verification'),
      suspended: asCount(cardRows, 'status', 'suspended'),
      expired: asCount(cardRows, 'status', 'expired'),
      no_card: asCount(cardRows, 'status', 'no_card'),
    };

    const notIssued = students - certificatesIssued;
    const certificate = {
      issued: certificatesIssued,
      notIssued: notIssued < 0 ? 0 : notIssued,
      rate: students ? Math.round((certificatesIssued / students) * 100) : 0,
    };

    // Continuous 6-month series.
    const trendMap = new Map(trendRows.map((row) => [row.month, Number(row.count)]));
    const monthlyTrend: Array<{ month: string; count: number }> = [];
    const cursor = new Date();
    cursor.setDate(1);
    cursor.setMonth(cursor.getMonth() - 5);
    for (let i = 0; i < 6; i += 1) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
      monthlyTrend.push({ month: key, count: trendMap.get(key) ?? 0 });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    return {
      area: {
        level: scope.level,
        label: this.scopeLabel(scope),
        childLevel: child,
      },
      totals: { schools, students, certificatesIssued },
      genderBreakdown,
      statusBreakdown,
      cardBreakdown,
      certificate,
      topSchools: topSchoolRows.map((row) => ({
        id: row.id,
        name: row.name,
        principalName: row.principalName,
        count: Number(row.count),
      })),
      monthlyTrend,
      subAreas,
      ...(await this.getBroaderAnalytics(scope, managerId)),
      ...(await this.getAreaOverview(scope)),
    };
  }

  /**
   * Student counts grouped by the tier immediately below the manager's level
   * (regions for a province manager, districts for a region manager, …). Empty
   * when the manager is already at tehsil level.
   */
  private async getSubAreaDistribution(scope: AreaScope, managerId: string | null) {
    const child = childLevel(scope.level);
    if (!child) return [];
    const column = child as GeoColumn;

    const qb = this.studentsRepository
      .createQueryBuilder('student')
      .select(`student.${column}`, 'name')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        `SUM(CASE WHEN "student"."gender"::text = :genderMale THEN 1 ELSE 0 END)`,
        'male',
      )
      .addSelect(
        `SUM(CASE WHEN "student"."gender"::text = :genderFemale THEN 1 ELSE 0 END)`,
        'female',
      )
      .andWhere(`student.${column} IS NOT NULL`)
      .groupBy(`student.${column}`)
      .orderBy('count', 'DESC')
      .limit(12)
      .setParameter('genderMale', Gender.MALE)
      .setParameter('genderFemale', Gender.FEMALE);
    this.applyOwnedStudents(qb, scope, managerId);

    const rows = await qb.getRawMany<{
      name: string;
      count: string;
      male: string;
      female: string;
    }>();
    return rows.map((row) => ({
      name: row.name,
      count: Number(row.count),
      male: Number(row.male),
      female: Number(row.female),
    }));
  }

  // ---------------------------------------------------------------------------
  // Drill-down: sub-areas -> schools -> one school's aggregate
  // ---------------------------------------------------------------------------

  /**
   * Lists the tier below the manager (optionally below a chosen sub-area),
   * each row carrying its school and student counts. When there is no lower
   * tier, `childLevel` is null and the caller should list schools instead.
   */
  async listSubAreas(userId: string, filter: SubFilter = {}) {
    const scope = await this.getScopeForUser(userId);
    // Effective level after applying any chosen drill filters.
    let effective = scope.level;
    const effScope: AreaScope = { ...scope };
    if (!scope.region && filter.region) {
      effScope.region = filter.region;
      effective = AreaLevel.REGION;
    }
    if (!scope.district && filter.district) {
      effScope.district = filter.district;
      effective = AreaLevel.DISTRICT;
    }
    if (!scope.tehsil && filter.tehsil) {
      effScope.tehsil = filter.tehsil;
      effective = AreaLevel.TEHSIL;
    }

    const child = childLevel(effective);
    if (!child) {
      return { childLevel: null, rows: [] };
    }
    const column = child as GeoColumn;

    const schoolQb = this.institutionsRepository
      .createQueryBuilder('institution')
      .select(`institution.${column}`, 'name')
      .addSelect('COUNT(*)', 'schoolCount')
      .andWhere(`institution.${column} IS NOT NULL`)
      .andWhere('institution.approvalStatus = :approved', {
        approved: InstitutionApprovalStatus.APPROVED,
      })
      .groupBy(`institution.${column}`);
    this.applyScope(schoolQb, 'institution', effScope);

    const studentQb = this.studentsRepository
      .createQueryBuilder('student')
      .select(`student.${column}`, 'name')
      .addSelect('COUNT(*)', 'studentCount')
      .andWhere(`student.${column} IS NOT NULL`)
      .groupBy(`student.${column}`);
    this.applyScope(studentQb, 'student', effScope);

    const [schoolGroups, studentGroups] = await Promise.all([
      schoolQb.getRawMany<{ name: string; schoolCount: string }>(),
      studentQb.getRawMany<{ name: string; studentCount: string }>(),
    ]);

    const studentMap = new Map(
      studentGroups.map((r) => [r.name, Number(r.studentCount)]),
    );
    const rows = schoolGroups
      .map((r) => ({
        name: r.name,
        schoolCount: Number(r.schoolCount),
        studentCount: studentMap.get(r.name) ?? 0,
      }))
      .sort((a, b) => b.studentCount - a.studentCount);

    return { childLevel: child, rows };
  }

  /**
   * Schools within the manager's scope (optionally narrowed by a chosen
   * sub-area). Each row: name, head/principal, city, approval status and the
   * total enrolled children — no student-level data.
   */
  /** The franchise id of the signed-in manager, used to find schools linked to them by an admin or code. */
  private async getManagerId(userId: string): Promise<string | null> {
    const manager = await this.managersRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    return manager?.id ?? null;
  }

  async listSchools(userId: string, filter: SubFilter = {}, search?: string) {
    const scope = await this.getScopeForUser(userId);
    const managerId = await this.getManagerId(userId);

    const qb = this.institutionsRepository
      .createQueryBuilder('institution')
      .where('institution.approvalStatus = :approved', {
        approved: InstitutionApprovalStatus.APPROVED,
      });
    // Only schools that earn this franchise commission (see the ownership rules above), with the same
    // drill-down filter and search as before.
    this.applyOwned(qb, this.ownedInstitutionCondition('institution', scope, managerId));
    this.applySubFilter(qb, 'institution', scope, filter);
    if (search) {
      qb.andWhere(
        '(institution.name ILIKE :search OR institution.principalName ILIKE :search OR institution.city ILIKE :search)',
        { search: `%${search}%` },
      );
    }
    const institutions = (await qb.getMany()).sort((a, b) => a.name.localeCompare(b.name));
    if (institutions.length === 0) return [];

    // Only the students this franchise earns from, so the total matches its commission.
    const countsQb = this.studentsRepository
      .createQueryBuilder('student')
      .select('student.institutionId', 'institutionId')
      .addSelect('COUNT(*)', 'count')
      .where('student.institutionId IN (:...ids)', {
        ids: institutions.map((i) => i.id),
      })
      .groupBy('student.institutionId');
    this.applyOwnedStudents(countsQb, scope, managerId);
    const counts = await countsQb.getRawMany<{ institutionId: string; count: string }>();
    const countMap = new Map(
      counts.map((r) => [r.institutionId, Number(r.count)]),
    );

    return institutions.map((inst) => ({
      id: inst.id,
      name: inst.name,
      principalName: inst.principalName,
      city: inst.city,
      province: inst.province,
      region: inst.region,
      district: inst.district,
      tehsil: inst.tehsil,
      approvalStatus: inst.approvalStatus,
      totalStudents: countMap.get(inst.id) ?? 0,
    }));
  }

  /**
   * One school's aggregate profile. Verifies the institution falls inside the
   * manager's scope before returning anything. Returns counts and breakdowns
   * only — never individual student records.
   */
  async getSchoolAggregate(userId: string, institutionId: string) {
    const scope = await this.getScopeForUser(userId);
    const institution = await this.institutionsRepository.findOne({
      where: { id: institutionId },
    });
    if (!institution) {
      throw new NotFoundException('School not found');
    }
    // Enforce the commission rule: this school must be one that earns this franchise (same rule as the list).
    const managerId = await this.getManagerId(userId);
    const ownershipQb = this.institutionsRepository
      .createQueryBuilder('institution')
      .where('institution.id = :institutionId', { institutionId });
    this.applyOwned(ownershipQb, this.ownedInstitutionCondition('institution', scope, managerId));
    if ((await ownershipQb.getCount()) === 0) {
      throw new ForbiddenException('This school is outside your area');
    }

    // Only the students this franchise earns from.
    const base = () => {
      const qb = this.studentsRepository
        .createQueryBuilder('student')
        .where('student.institutionId = :institutionId', { institutionId });
      this.applyOwnedStudents(qb, scope, managerId);
      return qb;
    };

    const [total, genderRows, statusRows, cardRows, classRows] =
      await Promise.all([
        base().getCount(),
        base()
          .select('student.gender', 'gender')
          .addSelect('COUNT(*)', 'count')
          .groupBy('student.gender')
          .getRawMany<{ gender: string; count: string }>(),
        base()
          .select('student.status', 'status')
          .addSelect('COUNT(*)', 'count')
          .groupBy('student.status')
          .getRawMany<{ status: string; count: string }>(),
        base()
          .leftJoin('student.card', 'card')
          .select(`COALESCE("card"."status"::text, 'no_card')`, 'status')
          .addSelect('COUNT(*)', 'count')
          .groupBy(`COALESCE("card"."status"::text, 'no_card')`)
          .getRawMany<{ status: string; count: string }>(),
        base()
          .select('student.className', 'className')
          .addSelect('COUNT(*)', 'count')
          .groupBy('student.className')
          .orderBy('COUNT(*)', 'DESC')
          .getRawMany<{ className: string; count: string }>(),
      ]);

    const asCount = (
      rows: Array<Record<string, string>>,
      key: string,
      value: string,
    ) => Number(rows.find((row) => row[key] === value)?.count ?? 0);

    return {
      school: {
        id: institution.id,
        name: institution.name,
        principalName: institution.principalName,
        type: institution.type,
        city: institution.city,
        address: institution.address,
        province: institution.province,
        region: institution.region,
        district: institution.district,
        tehsil: institution.tehsil,
        approvalStatus: institution.approvalStatus,
      },
      totalStudents: total,
      genderBreakdown: {
        male: asCount(genderRows, 'gender', Gender.MALE),
        female: asCount(genderRows, 'gender', Gender.FEMALE),
      },
      statusBreakdown: {
        pending: asCount(statusRows, 'status', ApplicationStatus.PENDING),
        approved: asCount(statusRows, 'status', ApplicationStatus.APPROVED),
        changes_requested: asCount(
          statusRows,
          'status',
          ApplicationStatus.CHANGES_REQUESTED,
        ),
        rejected: asCount(statusRows, 'status', ApplicationStatus.REJECTED),
      },
      cardBreakdown: {
        active: asCount(cardRows, 'status', 'active'),
        pending_verification: asCount(cardRows, 'status', 'pending_verification'),
        suspended: asCount(cardRows, 'status', 'suspended'),
        expired: asCount(cardRows, 'status', 'expired'),
        no_card: asCount(cardRows, 'status', 'no_card'),
      },
      classBreakdown: classRows.map((r) => ({
        className: r.className,
        count: Number(r.count),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Franchise programme (area managers double as franchises)
  // ---------------------------------------------------------------------------

  /** Generate + persist a unique franchise code for a manager if it lacks one. */
  async ensureFranchiseCode(manager: AreaManager): Promise<string> {
    if (manager.franchiseCode) return manager.franchiseCode;
    const prefix = franchiseCodePrefix(manager.province, manager.district);
    // Serial = count of existing codes sharing this province+district prefix.
    const existing = await this.managersRepository
      .createQueryBuilder('m')
      .where('m.franchiseCode LIKE :prefix', { prefix: `${prefix}%` })
      .getCount();
    let serial = existing + 1;
    // Guard against collisions (e.g. a backfilled gap) by probing uniqueness.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const code = buildFranchiseCode(manager.province, manager.district, serial);
      const clash = await this.managersRepository.findOne({
        where: { franchiseCode: code },
      });
      if (!clash) {
        manager.franchiseCode = code;
        await this.managersRepository.save(manager);
        return code;
      }
      serial += 1;
    }
  }

  async getCommissionSettings(): Promise<FranchiseSettings> {
    let settings = await this.franchiseSettingsRepository.findOne({
      where: {},
      order: { createdAt: 'ASC' },
    });
    if (!settings) {
      settings = await this.franchiseSettingsRepository.save(
        this.franchiseSettingsRepository.create({ commissionPerIndividual: 0 }),
      );
    }
    return settings;
  }

  async setCommission(
    adminId: string,
    rates: {
      commissionPerIndividual?: number;
      commissionPerStudent?: number;
      commissionPerEmployee?: number;
      areaCommissionPerStudent?: number;
      areaCommissionPerEmployee?: number;
      referralRewardPerIndividual?: number;
      referralRewardPerDistrict?: number;
    },
  ): Promise<FranchiseSettings> {
    const settings = await this.getCommissionSettings();
    const clean = (v: number | undefined, current: number) =>
      v === undefined || v === null || Number.isNaN(Number(v))
        ? current
        : Math.max(0, Math.round(Number(v)));
    settings.commissionPerIndividual = clean(
      rates.commissionPerIndividual,
      settings.commissionPerIndividual,
    );
    settings.commissionPerStudent = clean(
      rates.commissionPerStudent,
      settings.commissionPerStudent,
    );
    settings.commissionPerEmployee = clean(
      rates.commissionPerEmployee,
      settings.commissionPerEmployee,
    );
    settings.areaCommissionPerStudent = clean(
      rates.areaCommissionPerStudent,
      settings.areaCommissionPerStudent,
    );
    settings.areaCommissionPerEmployee = clean(
      rates.areaCommissionPerEmployee,
      settings.areaCommissionPerEmployee,
    );
    settings.referralRewardPerIndividual = clean(
      rates.referralRewardPerIndividual,
      settings.referralRewardPerIndividual,
    );
    settings.referralRewardPerDistrict = clean(
      rates.referralRewardPerDistrict,
      settings.referralRewardPerDistrict,
    );
    settings.updatedByUserId = adminId;
    const saved = await this.franchiseSettingsRepository.save(settings);
    // Apply the new rate to confirmed-but-unpaid registrations so earnings
    // reflect the change (settled partners stay frozen).
    await this.commissionService.recomputeUnpaid();
    return saved;
  }

  /** Total referred-individual counts per franchise id (old + new referral system). */
  private async getReferralCounts(
    franchiseIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (franchiseIds.length === 0) return map;

    // Each referred person is counted once, even when they appear both as an
    // individual who used this franchise's code and as a referral row.
    const people = new Map<string, Set<string>>();
    const add = (fid: string, personId: string | null | undefined) => {
      if (!fid || !personId) return;
      const set = people.get(fid) ?? new Set<string>();
      set.add(personId);
      people.set(fid, set);
    };

    const individuals = await this.individualsRepository
      .createQueryBuilder('i')
      .select('i.rootFranchiseId', 'fid')
      .addSelect('i.id', 'personId')
      // Chain members count too, so the total matches the people whose earnings come to the franchise.
      .where('i.rootFranchiseId IN (:...ids)', { ids: franchiseIds })
      .getRawMany<{ fid: string; personId: string }>();
    for (const r of individuals) add(r.fid, r.personId);

    const referrals = await this.referralsRepository
      .createQueryBuilder('r')
      .select('r.referrerId', 'fid')
      .addSelect('r.refereeId', 'personId')
      .where('r.referrerType = :type', { type: 'district' })
      .andWhere('r.referrerId IN (:...ids)', { ids: franchiseIds })
      .getRawMany<{ fid: string; personId: string }>();
    for (const r of referrals) add(r.fid, r.personId);

    for (const [fid, set] of people) map.set(fid, set.size);
    return map;
  }

  /**
   * People whose earnings come to this franchise: those who used its code, and everyone in a referral chain
   * rooted at it (a district chain pays the district, a country chain pays the country). Matches the earnings.
   */
  private async getReferrals(franchiseId: string) {
    return this.individualsRepository.find({
      where: { rootFranchiseId: franchiseId },
      select: {
        id: true,
        fullName: true,
        email: true,
        contactNumber: true,
        status: true,
        createdAt: true,
      },
      order: { createdAt: 'DESC' },
    });
  }

  /** Admin view of one manager's earnings by source and the people they referred. */
  /**
   * Full profile of one franchise for the admin detail page: account, area, earnings, payouts and every
   * school, company and person whose earnings come to it. Internal ids are not part of what the page shows.
   */
  async getManagerDetailsForAdmin(managerId: string) {
    const manager = await this.managersRepository.findOne({
      where: { id: managerId },
      relations: { user: true },
    });
    if (!manager) {
      throw new NotFoundException('Area manager not found');
    }
    if (!manager.franchiseCode) await this.ensureFranchiseCode(manager);
    const frontendUrl = this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';

    const [counts, summaries, payouts, payoutRequests, earnings, areaRegistrations, people, schools, companies] =
      await Promise.all([
        this.getReferralCounts([manager.id]),
        this.commissionService.getManagerSummaries([manager.id]),
        this.commissionService.listPayouts(CommissionChannel.FRANCHISE, manager.id),
        this.commissionService.listPayoutRequests(CommissionChannel.FRANCHISE, manager.id),
        this.commissionService.listManagerEarnings(manager.id),
        this.commissionService.listAreaRegistrations(manager.id),
        this.individualsRepository.find({
          where: { rootFranchiseId: manager.id },
          select: {
            id: true,
            fullName: true,
            email: true,
            contactNumber: true,
            status: true,
            createdAt: true,
            franchiseId: true,
          },
          order: { createdAt: 'DESC' },
        }),
        this.getLinkedSchools(manager.id),
        this.getLinkedCompanies(manager.id),
      ]);
    const s = summaries.get(manager.id);

    return {
      account: this.toDetail(
        manager,
        manager.user?.email ?? '',
        manager.user?.name ?? '',
        manager.user?.phone ?? null,
        manager.user?.isActive ?? false,
        Boolean(manager.setupToken),
      ),
      franchise: {
        referralLink: `${frontendUrl}/register/individual?ref=${encodeURIComponent(manager.franchiseCode ?? '')}`,
        totalReferrals: counts.get(manager.id) ?? 0,
        confirmedReferrals: s?.confirmedRegistrations ?? 0,
        earned: s?.earned ?? 0,
        paid: s?.paid ?? 0,
        outstanding: s?.outstanding ?? 0,
        franchiseEarned: s?.franchiseEarned ?? 0,
        areaEarned: s?.areaEarned ?? 0,
        referralEarned: s?.referralEarned ?? 0,
        areaRegistrations: s?.areaCount ?? 0,
        referralRegistrations: s?.referralCount ?? 0,
      },
      payouts: payouts.map((p) => ({
        amount: p.amount,
        reference: p.reference,
        paidAt: p.paidAt,
      })),
      payoutRequests: payoutRequests.map((r) => ({
        amount: r.amount,
        status: r.status,
        bankName: r.bankName,
        accountNumber: r.accountNumber,
        accountHolderName: r.accountHolderName,
        paymentReference: r.paymentReference,
        adminNote: r.adminNote,
        createdAt: r.createdAt,
        reviewedAt: r.reviewedAt,
      })),
      earnings,
      areaRegistrations,
      people: people.map(({ franchiseId, ...person }) => ({
        ...person,
        joinedVia: franchiseId === manager.id ? 'Franchise code' : 'Referral chain',
      })),
      schools,
      companies,
    };
  }

  private async getLinkedSchools(managerId: string) {
    const schools = await this.institutionsRepository.find({
      where: { franchiseId: managerId },
      order: { name: 'ASC' },
    });
    if (schools.length === 0) return [];
    const counts = await this.studentsRepository
      .createQueryBuilder('student')
      .select('student.institutionId', 'institutionId')
      .addSelect('COUNT(*)', 'count')
      .where('student.institutionId IN (:...ids)', { ids: schools.map((s) => s.id) })
      .groupBy('student.institutionId')
      .getRawMany<{ institutionId: string; count: string }>();
    const studentCounts = new Map(counts.map((r) => [r.institutionId, Number(r.count)]));
    return schools.map((s) => ({
      name: s.name,
      type: s.type,
      province: s.province,
      region: s.region,
      district: s.district,
      city: s.city,
      approvalStatus: s.approvalStatus,
      students: studentCounts.get(s.id) ?? 0,
      linkedBy: s.franchiseDecidedByAdmin ? 'Admin or signup code' : 'District match',
    }));
  }

  /**
   * Companies a manager can see: approved companies in its area, plus those linked to the franchise by a
   * signup code or admin decision (they earn commission even outside the area). Same drill-down filter and
   * search as schools.
   */
  async listCompanies(userId: string, filter: SubFilter = {}, search?: string) {
    const scope = await this.getScopeForUser(userId);
    const managerId = await this.getManagerId(userId);
    const searchClause = '(company.name ILIKE :search OR company.city ILIKE :search)';

    const qb = this.companiesRepository
      .createQueryBuilder('company')
      .where('company.approvalStatus = :approved', {
        approved: InstitutionApprovalStatus.APPROVED,
      });
    // Only the companies that earn this franchise commission (see the ownership rules above).
    this.applyOwned(qb, this.ownedInstitutionCondition('company', scope, managerId));
    this.applySubFilter(qb, 'company', scope, filter);
    if (search) qb.andWhere(searchClause, { search: `%${search}%` });
    const companies = await qb.getMany();
    return companies
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({
        id: c.id,
        name: c.name,
        city: c.city,
        province: c.province,
        region: c.region,
        district: c.district,
        tehsil: c.tehsil,
        numberOfEmployees: c.numberOfEmployees,
        linkedToFranchise: Boolean(managerId) && c.franchiseId === managerId,
      }));
  }

  private async getLinkedCompanies(managerId: string) {
    const companies = await this.companiesRepository.find({
      where: { franchiseId: managerId },
      order: { name: 'ASC' },
    });
    return companies.map((c) => ({
      name: c.name,
      province: c.province,
      region: c.region,
      district: c.district,
      approvalStatus: c.approvalStatus,
      declaredEmployees: c.numberOfEmployees,
      linkedBy: c.franchiseDecidedByAdmin ? 'Admin or signup code' : 'District match',
    }));
  }

  /** Manager-facing franchise summary: code, counts, earned/paid/outstanding. */
  async getFranchiseForUser(userId: string) {
    const manager = await this.managersRepository.findOne({ where: { userId } });
    if (!manager) {
      throw new ForbiddenException('No franchise is assigned to this account.');
    }
    const code = await this.ensureFranchiseCode(manager);
    const [counts, summaries, payouts, referrals, payoutRequests, areaRegistrationsList, earnings] =
      await Promise.all([
        this.getReferralCounts([manager.id]),
        this.commissionService.getManagerSummaries([manager.id]),
        this.commissionService.listPayouts(CommissionChannel.FRANCHISE, manager.id),
        this.getReferrals(manager.id),
        this.commissionService.listPayoutRequests(
          CommissionChannel.FRANCHISE,
          manager.id,
        ),
        this.commissionService.listAreaRegistrations(manager.id),
        this.commissionService.listManagerEarnings(manager.id),
      ]);
    const summary = summaries.get(manager.id);
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    return {
      code,
      referralLink: `${frontendUrl}/register/individual?ref=${encodeURIComponent(code)}`,
      totalReferrals: counts.get(manager.id) ?? 0,
      confirmedReferrals: summary?.confirmedRegistrations ?? 0,
      // Combined earnings (franchise referrals + district area overrides + referrals).
      earned: summary?.earned ?? 0,
      paid: summary?.paid ?? 0,
      outstanding: summary?.outstanding ?? 0,
      franchiseEarned: summary?.franchiseEarned ?? 0,
      areaEarned: summary?.areaEarned ?? 0,
      referralEarned: summary?.referralEarned ?? 0,
      areaRegistrations: summary?.areaCount ?? 0,
      referralRegistrations: summary?.referralCount ?? 0,
      areaRegistrationsList,
      earnings,
      payouts,
      referrals,
      payoutRequests,
    };
  }

  async requestFranchisePayout(
    userId: string,
    amount: number,
    details: {
      bankName: string;
      accountNumber: string;
      accountHolderName: string;
    },
  ) {
    const manager = await this.managersRepository.findOne({ where: { userId } });
    if (!manager) throw new ForbiddenException('No franchise is assigned to this account.');
    return this.commissionService.requestPayout(
      CommissionChannel.FRANCHISE,
      manager.id,
      amount,
      details,
    );
  }

  async confirmFranchisePayout(userId: string, requestId: string) {
    const manager = await this.managersRepository.findOne({ where: { userId } });
    if (!manager) throw new ForbiddenException('No franchise is assigned to this account.');
    return this.commissionService.confirmPayoutRequest(requestId, manager.id);
  }

  /** Email a prospective individual a referral invite pre-filled with the code. */
  async invite(userId: string, toEmail: string) {
    const manager = await this.managersRepository.findOne({
      where: { userId },
      relations: { user: true },
    });
    if (!manager) {
      throw new ForbiddenException('No franchise is assigned to this account.');
    }
    const code = await this.ensureFranchiseCode(manager);
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    const link = `${frontendUrl}/register/individual?ref=${encodeURIComponent(code)}`;
    const franchiseName = manager.user?.name ?? 'Student Smart Card';
    await this.emailService.sendMail({
      to: toEmail,
      subject: 'You are invited to register for a Student Smart Card',
      text: `Hello,\n\n${franchiseName} has invited you to register for a Student Smart Card.\n\nUse this link to apply (your franchise code ${code} will be filled in automatically):\n${link}\n\nIf you did not expect this, you can ignore this email.`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;color:#0A1628;line-height:1.6;">
          <p>Hello,</p>
          <p><strong>${franchiseName}</strong> has invited you to register for a <strong>Student Smart Card</strong>.</p>
          <p style="margin:28px 0;">
            <a href="${link}" style="background-color:#C9A84C;color:#0A1628;padding:12px 30px;text-decoration:none;border-radius:8px;font-weight:bold;display:inline-block;">
              Start your application
            </a>
          </p>
          <p style="color:#555;font-size:13px;">Your franchise code <strong>${code}</strong> will be filled in automatically. You can also enter it manually on the form.</p>
          <p style="color:#888;font-size:12px;">If you did not expect this, you can ignore this email.</p>
        </div>
      `,
    });
    return { message: `Invitation sent to ${toEmail}` };
  }

  // ---------------------------------------------------------------------------
  // Admin provisioning
  // ---------------------------------------------------------------------------

  private validateAreaFields(dto: {
    level: AreaLevel;
    province?: string;
    region?: string;
    district?: string;
    tehsil?: string;
  }) {
    for (const col of requiredAreaColumns(dto.level)) {
      if (!dto[col] || !String(dto[col]).trim()) {
        throw new BadRequestException(
          `"${col}" is required for a ${dto.level} manager`,
        );
      }
    }
  }

  private setupLink(token: string): string {
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173';
    return `${frontendUrl}/area-manager-setup?token=${token}`;
  }

  private async sendSetupEmail(to: string, name: string, label: string, token: string) {
    const link = this.setupLink(token);
    await this.emailService.sendMail({
      to,
      subject: 'Your Student Smart Card area manager account',
      text: `Hello ${name},\n\nAn administrator has created an area manager account for you covering: ${label}.\n\nTo set your password and sign in, open this link:\n\n${link}\n\nThis link expires in ${SETUP_TOKEN_TTL_DAYS} days.`,
      html: `
        <p>Hello ${name},</p>
        <p>An administrator has created an <strong>area manager</strong> account for you covering: <strong>${label}</strong>.</p>
        <p>To set your password and sign in, click the button below:</p>
        <p style="margin:30px 0;">
          <a href="${link}" style="background-color:#C9A84C;color:#0A1628;padding:12px 30px;text-decoration:none;border-radius:8px;font-weight:bold;display:inline-block;">
            Set Your Password
          </a>
        </p>
        <p style="color:#666;font-size:12px;">This link expires in ${SETUP_TOKEN_TTL_DAYS} days. If you did not expect this, please ignore this email.</p>
      `,
    });
  }

  async createAreaManager(dto: CreateAreaManagerDto) {
    this.validateAreaFields(dto);

    if (dto.level === AreaLevel.COUNTRY) {
      const existingCountry = await this.managersRepository.findOne({
        where: { level: AreaLevel.COUNTRY },
        select: { id: true },
      });
      if (existingCountry) {
        throw new ConflictException('A country-level franchise already exists.');
      }
    }

    const email = dto.email.toLowerCase();
    const existing = await this.usersService.findByEmail(email);
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    // User is created immediately (needed for role-based login) with a random
    // password; the manager sets a real one via the emailed setup link.
    const randomPassword = randomBytes(24).toString('hex');
    const passwordHash = await bcrypt.hash(
      randomPassword,
      this.config.get<number>('BCRYPT_SALT_ROUNDS')!,
    );
    const userEntity = this.usersService.create({
      email,
      passwordHash,
      name: dto.name,
      role: UserRole.AREA_MANAGER,
      phone: dto.phone ?? null,
      emailVerified: true,
      isActive: true,
    });
    const user = await this.usersService.save(userEntity);

    const setupToken = randomBytes(32).toString('hex');
    const setupTokenExpiresAt = new Date();
    setupTokenExpiresAt.setDate(
      setupTokenExpiresAt.getDate() + SETUP_TOKEN_TTL_DAYS,
    );

    const manager = this.managersRepository.create({
      userId: user.id,
      level: dto.level,
      province: dto.level === AreaLevel.COUNTRY ? null : (dto.province ?? null),
      region: dto.region ?? null,
      district: dto.district ?? null,
      tehsil: dto.tehsil ?? null,
      setupToken,
      setupTokenExpiresAt,
    });
    await this.managersRepository.save(manager);
    await this.ensureFranchiseCode(manager);

    const label = this.scopeLabel({
      level: manager.level,
      province: manager.province,
      region: manager.region,
      district: manager.district,
      tehsil: manager.tehsil,
    });
    await this.sendSetupEmail(email, dto.name, label, setupToken);

    return this.toDetail(manager, user.email, dto.name, dto.phone ?? null, true, false);
  }

  async listAreaManagers() {
    const managers = await this.managersRepository.find({
      relations: { user: true },
      order: { createdAt: 'DESC' },
    });
    // Backfill any missing franchise codes so existing managers get one too.
    for (const m of managers) {
      if (!m.franchiseCode) await this.ensureFranchiseCode(m);
    }
    const ids = managers.map((m) => m.id);
    const [counts, summaries] = await Promise.all([
      this.getReferralCounts(ids),
      this.commissionService.getManagerSummaries(ids),
    ]);
    return managers.map((m) => {
      const s = summaries.get(m.id);
      return {
        ...this.toDetail(
          m,
          m.user?.email ?? '',
          m.user?.name ?? '',
          m.user?.phone ?? null,
          m.user?.isActive ?? false,
          Boolean(m.setupToken),
        ),
        totalReferrals: counts.get(m.id) ?? 0,
        confirmedReferrals: s?.confirmedRegistrations ?? 0,
        // Combined earnings (franchise referrals + district area overrides + referrals).
        earned: s?.earned ?? 0,
        paid: s?.paid ?? 0,
        outstanding: s?.outstanding ?? 0,
        franchiseEarned: s?.franchiseEarned ?? 0,
        areaEarned: s?.areaEarned ?? 0,
        referralEarned: s?.referralEarned ?? 0,
        areaRegistrations: s?.areaCount ?? 0,
        referralRegistrations: s?.referralCount ?? 0,
      };
    });
  }

  async updateAreaManager(id: string, dto: UpdateAreaManagerDto) {
    const manager = await this.managersRepository.findOne({
      where: { id },
      relations: { user: true },
    });
    if (!manager) {
      throw new NotFoundException('Area manager not found');
    }
    if (dto.name !== undefined || dto.phone !== undefined) {
      await this.usersService.update(manager.userId, {
        name: dto.name,
        phone: dto.phone,
      });
    }
    if (dto.isActive !== undefined) {
      await this.usersService.setActive(manager.userId, dto.isActive);
    }

    // Optional reassignment of the level + area. Only when a level is given so
    // partial contact-only edits never clear the area.
    if (dto.level !== undefined) {
      const nextLevel = dto.level;
      if (nextLevel === AreaLevel.COUNTRY) {
        const otherCountry = await this.managersRepository.findOne({
          where: { level: AreaLevel.COUNTRY },
          select: { id: true },
        });
        if (otherCountry && otherCountry.id !== manager.id) {
          throw new ConflictException('A country-level franchise already exists.');
        }
      }
      const nextArea = {
        level: nextLevel,
        province: dto.province ?? manager.province ?? undefined,
        region: dto.region ?? manager.region ?? undefined,
        district: dto.district ?? manager.district ?? undefined,
        tehsil: dto.tehsil ?? manager.tehsil ?? undefined,
      };
      this.validateAreaFields(nextArea);
      // Null out any tier below the new level so a demoted manager isn't left
      // with a stale deeper value.
      const keep = requiredAreaColumns(nextLevel);
      manager.level = nextLevel;
      manager.province = nextLevel === AreaLevel.COUNTRY ? null : (nextArea.province ?? null);
      manager.region = keep.includes('region') ? nextArea.region ?? null : null;
      manager.district = keep.includes('district')
        ? nextArea.district ?? null
        : null;
      manager.tehsil = keep.includes('tehsil') ? nextArea.tehsil ?? null : null;
      await this.managersRepository.save(manager);
    }

    const user = await this.usersService.findById(manager.userId);
    return this.toDetail(
      manager,
      user?.email ?? '',
      user?.name ?? '',
      user?.phone ?? null,
      user?.isActive ?? false,
      Boolean(manager.setupToken),
    );
  }

  async resendSetup(id: string) {
    const manager = await this.managersRepository.findOne({
      where: { id },
      relations: { user: true },
    });
    if (!manager) {
      throw new NotFoundException('Area manager not found');
    }
    if (!manager.user?.email) {
      throw new BadRequestException('This manager has no email on file');
    }
    const setupToken = randomBytes(32).toString('hex');
    const setupTokenExpiresAt = new Date();
    setupTokenExpiresAt.setDate(
      setupTokenExpiresAt.getDate() + SETUP_TOKEN_TTL_DAYS,
    );
    manager.setupToken = setupToken;
    manager.setupTokenExpiresAt = setupTokenExpiresAt;
    await this.managersRepository.save(manager);

    const label = this.scopeLabel({
      level: manager.level,
      province: manager.province,
      region: manager.region,
      district: manager.district,
      tehsil: manager.tehsil,
    });
    await this.sendSetupEmail(
      manager.user.email,
      manager.user.name,
      label,
      setupToken,
    );
    return { message: 'Setup link re-sent' };
  }

  async removeAreaManager(id: string) {
    const manager = await this.managersRepository.findOne({ where: { id } });
    if (!manager) {
      throw new NotFoundException('Area manager not found');
    }
    const userId = manager.userId;
    await this.managersRepository.delete(id);
    // The user row has no owned institutions/students, so it is safe to drop.
    await this.usersService.remove(userId).catch(() => undefined);
    return { message: 'Area manager removed' };
  }

  private toDetail(
    manager: AreaManager,
    email: string,
    name: string,
    phone: string | null,
    isActive: boolean,
    pendingSetup: boolean,
  ) {
    return {
      id: manager.id,
      userId: manager.userId,
      name,
      email,
      phone,
      isActive,
      pendingSetup,
      franchiseCode: manager.franchiseCode,
      level: manager.level,
      province: manager.province,
      region: manager.region,
      district: manager.district,
      tehsil: manager.tehsil,
      label: this.scopeLabel({
        level: manager.level,
        province: manager.province,
        region: manager.region,
        district: manager.district,
        tehsil: manager.tehsil,
      }),
      createdAt: manager.createdAt,
    };
  }
}
