import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Institution } from '../../institutions/entities/institution.entity';
import { AreaManager } from '../../area/entities/area-manager.entity';
import { Student } from '../../students/entities/student.entity';
import { Individual } from '../../individuals/entities/individual.entity';
import { EcommerceCommissionLine } from '../entities/ecommerce-commission-line.entity';
import { CommissionBeneficiaryType } from '../enums/commission-sync.enums';
import { ListLinesQueryDto } from '../dto/commission-sync.dto';

export interface BeneficiaryRef {
  type: CommissionBeneficiaryType;
  id: string;
}

export interface BeneficiarySummary {
  earned: number;
  payable: number;
  requested: number;
  paid: number;
  currency: 'PKR';
}

export interface BeneficiaryLineView {
  id: string;
  occurredAt: Date;
  subjectName: string;
  amount: number;
  eventType: string;
  buyerDisplayName: string | null;
}

const toNumber = (value: string | number | null | undefined): number => Number(value ?? 0);

/**
 * Dashboard data for a school (institution owner) or a franchise (area manager).
 * Every query is scoped to the beneficiary resolved from the logged-in user, so a user
 * only ever sees their own lines. Buyer names are shown only on those lines (design 16.5).
 */
@Injectable()
export class BeneficiaryCommissionService {
  constructor(
    @InjectRepository(Institution)
    private readonly institutionsRepository: Repository<Institution>,
    @InjectRepository(AreaManager)
    private readonly areaManagersRepository: Repository<AreaManager>,
    @InjectRepository(EcommerceCommissionLine)
    private readonly linesRepository: Repository<EcommerceCommissionLine>,
    @InjectRepository(Student)
    private readonly studentsRepository: Repository<Student>,
    @InjectRepository(Individual)
    private readonly individualsRepository: Repository<Individual>,
    private readonly dataSource: DataSource,
  ) {}

  async resolveSchool(ownerUserId: string): Promise<BeneficiaryRef> {
    const institution = await this.institutionsRepository.findOne({
      where: { ownerUserId },
      select: { id: true },
    });
    if (!institution) {
      throw new ForbiddenException('No school is linked to this account');
    }
    return { type: CommissionBeneficiaryType.SCHOOL, id: institution.id };
  }

  async resolveFranchise(userId: string): Promise<BeneficiaryRef> {
    const manager = await this.areaManagersRepository.findOne({
      where: { userId },
      select: { id: true },
    });
    if (!manager) {
      throw new ForbiddenException('No area manager record is linked to this account');
    }
    return { type: CommissionBeneficiaryType.FRANCHISE, id: manager.id };
  }

  /**
   * earned = all lines (reversals included); payable = lines not yet in a request;
   * requested = in a request that is open; paid = in a request that was paid.
   */
  async summary(beneficiary: BeneficiaryRef): Promise<BeneficiarySummary> {
    const [row] = (await this.dataSource.query(
      `SELECT
          COALESCE(SUM(l."amount"), 0)::text AS earned,
          COALESCE(SUM(CASE WHEN l."payout_request_id" IS NULL THEN l."amount" END), 0)::text AS payable,
          COALESCE(SUM(CASE WHEN r."status" IN ('requested', 'approved') THEN l."amount" END), 0)::text AS requested,
          COALESCE(SUM(CASE WHEN r."status" = 'paid' THEN l."amount" END), 0)::text AS paid
        FROM "ecommerce_commission_lines" l
        LEFT JOIN "ecommerce_payout_requests" r ON r."id" = l."payout_request_id"
       WHERE l."beneficiary_type" = $1 AND l."beneficiary_id" = $2`,
      [beneficiary.type, beneficiary.id],
    )) as Array<{ earned: string; payable: string; requested: string; paid: string }>;

    return {
      earned: toNumber(row?.earned),
      payable: toNumber(row?.payable),
      requested: toNumber(row?.requested),
      paid: toNumber(row?.paid),
      currency: 'PKR',
    };
  }

  async lines(
    beneficiary: BeneficiaryRef,
    query: ListLinesQueryDto,
  ): Promise<{ items: BeneficiaryLineView[]; total: number; page: number; limit: number }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [rows, total] = await this.linesRepository.findAndCount({
      where: { beneficiaryType: beneficiary.type, beneficiaryId: beneficiary.id },
      order: { occurredAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const names = await this.buyerNames(rows.map((row) => row.buyerHolderId));
    const items = rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt,
      subjectName: row.subjectName,
      amount: toNumber(row.amount),
      eventType: row.eventType,
      buyerDisplayName: row.buyerHolderId ? (names.get(row.buyerHolderId) ?? null) : null,
    }));
    return { items, total, page, limit };
  }

  /** Names only: holder ids are matched to students, then individuals. No contact details. */
  private async buyerNames(holderIds: Array<string | null>): Promise<Map<string, string>> {
    const ids = [...new Set(holderIds.filter((id): id is string => Boolean(id)))];
    const names = new Map<string, string>();
    if (ids.length === 0) return names;

    const students = await this.studentsRepository.find({
      where: { id: In(ids) },
      select: { id: true, fullName: true },
    });
    for (const student of students) names.set(student.id, student.fullName);

    const missing = ids.filter((id) => !names.has(id));
    if (missing.length > 0) {
      const individuals = await this.individualsRepository.find({
        where: { id: In(missing) },
        select: { id: true, fullName: true },
      });
      for (const individual of individuals) names.set(individual.id, individual.fullName);
    }
    return names;
  }
}
