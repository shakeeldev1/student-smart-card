import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EcommerceCommissionLine } from '../entities/ecommerce-commission-line.entity';
import { CommissionEventDto } from '../dto/commission-sync.dto';
import { CommissionEventType } from '../enums/commission-sync.enums';
import {
  commissionEventCanonical,
  verifyCanonicalSignature,
} from '../utils/commission-signature.util';

export interface CommissionEventHeaders {
  eventId: string;
  timestamp: string;
  signature: string;
}

const UNIQUE_VIOLATION = '23505';

/** A money amount: finite, at most 2 decimal places. */
const isTwoDecimalAmount = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

/**
 * Checks the sign and precision the event type requires. A signed event with a wrong sign
 * (an accrual below zero, or a reversal at zero or above) would change what a school is owed,
 * so it is rejected even when the signature is valid.
 */
export function assertEventAmounts(body: CommissionEventDto): void {
  if (!isTwoDecimalAmount(body.amount)) {
    throw new BadRequestException('amount must be a finite number with at most 2 decimals');
  }
  if (!isTwoDecimalAmount(body.baseAmount) || body.baseAmount < 0) {
    throw new BadRequestException('baseAmount must be a non-negative number with at most 2 decimals');
  }
  if (body.eventType === CommissionEventType.ACCRUED && body.amount < 0) {
    throw new BadRequestException('commission.accrued must have a non-negative amount');
  }
  if (body.eventType === CommissionEventType.REVERSED && body.amount >= 0) {
    throw new BadRequestException('commission.reversed must have a negative amount');
  }
}

/** Receives signed commission lines from SSC and stores them once per event (design 16.2). */
@Injectable()
export class CommissionEventsService {
  constructor(
    @InjectRepository(EcommerceCommissionLine)
    private readonly linesRepository: Repository<EcommerceCommissionLine>,
    private readonly config: ConfigService,
  ) {}

  async receive(
    headers: CommissionEventHeaders,
    body: CommissionEventDto,
    nowSeconds: number = Math.floor(Date.now() / 1000),
  ): Promise<{ status: 'stored' | 'duplicate' }> {
    if (headers.eventId !== body.eventId) {
      throw new BadRequestException('X-Commission-Event-Id does not match the body eventId');
    }

    const secret = this.config.get<string>('COMMISSION_EVENTS_SECRET');
    if (!secret) {
      throw new ServiceUnavailableException('Commission events are not configured on this server');
    }

    const check = verifyCanonicalSignature({
      secret,
      canonical: commissionEventCanonical({
        timestamp: headers.timestamp,
        eventId: body.eventId,
        eventType: body.eventType,
        beneficiaryType: body.beneficiaryType,
        beneficiaryId: body.beneficiaryId,
        sourceType: body.sourceType,
        sourceRef: body.sourceRef,
        amount: body.amount,
        occurredAt: body.occurredAt,
      }),
      timestamp: headers.timestamp,
      signature: headers.signature,
      nowSeconds,
    });
    if (!check.ok) {
      throw new UnauthorizedException(`Invalid commission event signature (${check.reason})`);
    }
    assertEventAmounts(body);

    const existing = await this.linesRepository.findOne({
      where: { eventId: body.eventId },
      select: { id: true },
    });
    if (existing) {
      return { status: 'duplicate' };
    }

    try {
      await this.linesRepository.insert({
        eventId: body.eventId,
        lineId: body.lineId,
        beneficiaryType: body.beneficiaryType,
        beneficiaryId: body.beneficiaryId,
        sourceType: body.sourceType,
        sourceRef: body.sourceRef,
        buyerHolderId: body.buyerHolderId ?? null,
        subjectName: body.subjectName,
        baseAmount: body.baseAmount,
        amount: body.amount,
        eventType: body.eventType,
        occurredAt: new Date(body.occurredAt),
        payoutRequestId: null,
      });
    } catch (error) {
      // Two deliveries of the same event raced; the unique index keeps only one.
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        return { status: 'duplicate' };
      }
      throw error;
    }
    return { status: 'stored' };
  }
}
