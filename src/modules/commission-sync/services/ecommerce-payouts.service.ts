import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { roundMoney } from '../../../common/money/round-money';
import { EcommercePayoutRequest } from '../entities/ecommerce-payout-request.entity';
import {
  CommissionBeneficiaryType,
  EcommercePayoutStatus,
  PaidNoticeStatus,
} from '../enums/commission-sync.enums';
import { ListPayoutsQueryDto, MarkPayoutPaidDto } from '../dto/commission-sync.dto';
import {
  commissionPayoutCanonical,
  signCanonical,
} from '../utils/commission-signature.util';

/** After this many failed notice attempts the notice is left for manual handling. */
export const MAX_NOTICE_ATTEMPTS = 1000;
const NOTICE_TIMEOUT_MS = 10_000;

export interface PayoutView {
  id: string;
  beneficiaryType: string;
  beneficiaryId: string;
  amount: number;
  status: EcommercePayoutStatus;
  requestedAt: Date;
  decidedAt: Date | null;
  reference: string | null;
  proofUrl: string | null;
  rejectionReason: string | null;
  paidAt: Date | null;
  noticeStatus: PaidNoticeStatus;
}

const toView = (request: EcommercePayoutRequest): PayoutView => ({
  id: request.id,
  beneficiaryType: request.beneficiaryType,
  beneficiaryId: request.beneficiaryId,
  amount: request.amount,
  status: request.status,
  requestedAt: request.requestedAt,
  decidedAt: request.decidedAt,
  reference: request.reference,
  proofUrl: request.proofUrl,
  rejectionReason: request.rejectionReason,
  paidAt: request.paidAt,
  noticeStatus: request.noticeStatus,
});

/**
 * Payout requests for purchase commission (design 16.4) and the paid notice to SSC (16.3).
 * Lines move from "unassigned" to a request in one transaction, so a line is never paid twice.
 */
@Injectable()
export class EcommercePayoutsService {
  private readonly logger = new Logger(EcommercePayoutsService.name);

  constructor(
    @InjectRepository(EcommercePayoutRequest)
    private readonly requestsRepository: Repository<EcommercePayoutRequest>,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /** Requests everything currently payable for one school or franchise. */
  async requestPayout(args: {
    beneficiaryType: CommissionBeneficiaryType;
    beneficiaryId: string;
    requestedByUserId: string;
  }): Promise<PayoutView> {
    return this.dataSource.transaction(async (manager) => {
      const requests = manager.getRepository(EcommercePayoutRequest);
      const request = await requests.save(
        requests.create({
          beneficiaryType: args.beneficiaryType,
          beneficiaryId: args.beneficiaryId,
          amount: 0,
          status: EcommercePayoutStatus.REQUESTED,
          requestedByUserId: args.requestedByUserId,
          noticeStatus: PaidNoticeStatus.NONE,
          noticeAttempts: 0,
        }),
      );

      await manager.query(
        `UPDATE "ecommerce_commission_lines"
           SET "payout_request_id" = $1
         WHERE "beneficiary_type" = $2 AND "beneficiary_id" = $3 AND "payout_request_id" IS NULL`,
        [request.id, args.beneficiaryType, args.beneficiaryId],
      );
      const [{ total }] = (await manager.query(
        `SELECT COALESCE(SUM("amount"), 0)::text AS total
           FROM "ecommerce_commission_lines"
          WHERE "payout_request_id" = $1`,
        [request.id],
      )) as Array<{ total: string }>;

      const amount = roundMoney(Number(total));
      if (amount <= 0) {
        // Throwing rolls back the request row and the line assignment together.
        throw new BadRequestException('Nothing is payable to request yet');
      }
      request.amount = amount;
      await requests.save(request);
      return toView(request);
    });
  }

  /**
   * Each transition is one conditional UPDATE (WHERE status = expected). Two admins acting at
   * once cannot both win: the loser updates zero rows and gets a conflict.
   */
  async approve(requestId: string, decidedByUserId: string): Promise<PayoutView> {
    const claimed = await this.requestsRepository.update(
      { id: requestId, status: EcommercePayoutStatus.REQUESTED },
      {
        status: EcommercePayoutStatus.APPROVED,
        decidedByUserId,
        decidedAt: new Date(),
      },
    );
    if (claimed.affected !== 1) {
      throw await this.notInState(requestId, EcommercePayoutStatus.REQUESTED, 'approved');
    }
    return toView(await this.findOrFail(requestId));
  }

  /** Rejects a request that has not been approved and releases its lines for the next request. */
  async reject(requestId: string, decidedByUserId: string, reason: string): Promise<PayoutView> {
    return this.dataSource.transaction(async (manager) => {
      const requests = manager.getRepository(EcommercePayoutRequest);
      // Status change first: a concurrent approve or mark-paid now updates zero rows.
      const claimed = await requests.update(
        { id: requestId, status: EcommercePayoutStatus.REQUESTED },
        {
          status: EcommercePayoutStatus.REJECTED,
          rejectionReason: reason,
          decidedByUserId,
          decidedAt: new Date(),
        },
      );
      if (claimed.affected !== 1) {
        throw await this.notInState(requestId, EcommercePayoutStatus.REQUESTED, 'rejected');
      }

      await manager.query(
        `UPDATE "ecommerce_commission_lines" SET "payout_request_id" = NULL WHERE "payout_request_id" = $1`,
        [requestId],
      );
      return toView((await requests.findOne({ where: { id: requestId } })) as EcommercePayoutRequest);
    });
  }

  /**
   * Marks an approved payout as paid, then sends the paid notice to SSC. The notice never
   * blocks or rolls back the payment: if it fails it stays `pending` for retryPendingNotices.
   */
  async markPaid(
    requestId: string,
    _decidedByUserId: string,
    dto: MarkPayoutPaidDto,
  ): Promise<PayoutView> {
    // Only the caller that moves APPROVED to PAID continues; a repeat call updates zero rows.
    const claimed = await this.requestsRepository.update(
      { id: requestId, status: EcommercePayoutStatus.APPROVED },
      {
        status: EcommercePayoutStatus.PAID,
        paidAt: new Date(),
        reference: dto.reference,
        proofUrl: dto.proofUrl ?? null,
        noticeStatus: PaidNoticeStatus.PENDING,
      },
    );
    if (claimed.affected !== 1) {
      throw await this.notInState(requestId, EcommercePayoutStatus.APPROVED, 'paid');
    }

    await this.deliverPaidNotice(requestId);
    return toView(await this.findOrFail(requestId));
  }

  /**
   * Sends the paid notice once. The sender first claims the notice (PENDING to SENDING) with a
   * conditional update, so a manual retry and the original call cannot both send it.
   */
  async deliverPaidNotice(requestId: string): Promise<boolean> {
    const request = await this.requestsRepository.findOne({ where: { id: requestId } });
    if (!request || request.status !== EcommercePayoutStatus.PAID) return false;
    if (request.noticeStatus === PaidNoticeStatus.SENT) return true;

    const claim = await this.requestsRepository.update(
      { id: request.id, noticeStatus: PaidNoticeStatus.PENDING },
      { noticeStatus: PaidNoticeStatus.SENDING },
    );
    if (claim.affected !== 1) return false;

    const attempts = request.noticeAttempts + 1;
    const fail = async (error: string): Promise<boolean> => {
      await this.requestsRepository.update(request.id, {
        noticeStatus: PaidNoticeStatus.PENDING,
        noticeAttempts: attempts,
        noticeError: error.slice(0, 500),
      });
      this.logger.warn(`Paid notice for payout ${request.id} pending: ${error}`);
      return false;
    };

    const secret = this.config.get<string>('COMMISSION_EVENTS_SECRET');
    const url = this.config.get<string>('SSC_COMMISSION_PAYOUT_URL');
    if (!secret || !url) {
      return fail('COMMISSION_EVENTS_SECRET or SSC_COMMISSION_PAYOUT_URL is not configured');
    }

    const lineRows = (await this.dataSource.query(
      `SELECT "line_id" FROM "ecommerce_commission_lines" WHERE "payout_request_id" = $1 ORDER BY "occurred_at"`,
      [request.id],
    )) as Array<{ line_id: string }>;
    const lineIds = lineRows.map((row) => row.line_id);

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const paidAt = (request.paidAt as Date).toISOString();
    const signature = signCanonical(
      secret,
      commissionPayoutCanonical({
        timestamp,
        eventId: request.id,
        beneficiaryType: request.beneficiaryType,
        beneficiaryId: request.beneficiaryId,
        amount: request.amount,
        paidAt,
      }),
    );

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Commission-Event-Id': request.id,
          'X-Commission-Event-Timestamp': timestamp,
          'X-Commission-Event-Signature': signature,
        },
        body: JSON.stringify({
          eventId: request.id,
          beneficiaryType: request.beneficiaryType,
          beneficiaryId: request.beneficiaryId,
          lineIds,
          amount: request.amount,
          paidAt,
        }),
        signal: AbortSignal.timeout(NOTICE_TIMEOUT_MS),
      });
      if (!response.ok) {
        return fail(`HTTP ${response.status}`);
      }
      await this.requestsRepository.update(request.id, {
        noticeStatus: PaidNoticeStatus.SENT,
        noticeAttempts: attempts,
        noticeError: null,
        noticeSentAt: new Date(),
      });
      return true;
    } catch (error) {
      return fail((error as Error).message);
    }
  }

  /** Retries pending paid notices. Called from an admin route. */
  async retryPendingNotices(limit = 200): Promise<{ attempted: number; sent: number }> {
    const pending = await this.requestsRepository
      .createQueryBuilder('r')
      .where('r.notice_status = :status', { status: PaidNoticeStatus.PENDING })
      .andWhere('r.notice_attempts < :max', { max: MAX_NOTICE_ATTEMPTS })
      .orderBy('r.paid_at', 'ASC')
      .limit(limit)
      .getMany();

    let sent = 0;
    for (const request of pending) {
      if (await this.deliverPaidNotice(request.id)) sent += 1;
    }
    return { attempted: pending.length, sent };
  }

  async list(query: ListPayoutsQueryDto): Promise<{
    items: PayoutView[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [rows, total] = await this.requestsRepository.findAndCount({
      where: query.status ? { status: query.status } : {},
      order: { requestedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items: rows.map(toView), total, page, limit };
  }

  private async findOrFail(requestId: string): Promise<EcommercePayoutRequest> {
    const request = await this.requestsRepository.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Payout request not found');
    return request;
  }

  /**
   * The error for a transition whose conditional update matched no row: not found, or the
   * request is no longer in the expected state (for example another admin already acted).
   */
  private async notInState(
    requestId: string,
    expected: EcommercePayoutStatus,
    action: string,
  ): Promise<Error> {
    const current = await this.requestsRepository.findOne({ where: { id: requestId } });
    if (!current) return new NotFoundException('Payout request not found');
    return new BadRequestException(
      `Cannot mark this payout as ${action}: it is ${current.status}, expected ${expected}`,
    );
  }
}
