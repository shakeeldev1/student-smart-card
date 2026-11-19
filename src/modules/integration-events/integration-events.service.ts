import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac } from 'crypto';
import { LessThanOrEqual, Repository } from 'typeorm';
import { Card } from '../cards/entities/card.entity';
import { IndividualCard } from '../individuals/entities/individual-card.entity';
import { EmployeeCard } from '../corporate/entities/employee-card.entity';
import { CardStatus } from '../cards/enums/card-status.enum';
import { IntegrationEvent } from './entities/integration-event.entity';
import {
  canonicalEventString,
  type CardHolderKind,
  type CardStatusChange,
} from './integration-event.types';

const DELIVERY_INTERVAL_MS = 60 * 1000;
const DELIVERY_BATCH_SIZE = 50;
const DELIVERY_TIMEOUT_MS = 10 * 1000;
/** Retry back-off: 30 s doubling per attempt, capped at 6 hours. */
const MAX_BACKOFF_SECONDS = 6 * 60 * 60;
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000; // Pakistan Standard Time, UTC+5, no daylight saving
const EXPIRY_HOUR_PKT = 0;
const EXPIRY_MINUTE_PKT = 5;

const EVENT_FOR_STATUS: Partial<Record<CardStatus, string>> = {
  [CardStatus.ACTIVE]: 'card.activated',
  [CardStatus.SUSPENDED]: 'card.suspended',
  [CardStatus.EXPIRED]: 'card.expired',
};

interface ExpirableCard {
  cardNumber: string;
  status: CardStatus;
  expiresAt: Date | null;
}

/** Milliseconds from `now` until the next occurrence of hh:mm in Pakistan time. */
export function msUntilPktTime(
  hour: number,
  minute: number,
  now = Date.now(),
): number {
  // The UTC fields of this shifted date read as Pakistan wall-clock time.
  const pkt = new Date(now + PKT_OFFSET_MS);
  let next =
    Date.UTC(
      pkt.getUTCFullYear(),
      pkt.getUTCMonth(),
      pkt.getUTCDate(),
      hour,
      minute,
    ) - PKT_OFFSET_MS;
  if (next <= now) next += 24 * 60 * 60 * 1000;
  return next - now;
}

/**
 * Pushes card status changes to partners (SSC) and runs the daily expiry job.
 *
 * - Events are written to the `integration_events` outbox by notifyStatusChange,
 *   which never throws, so a failure here cannot break a holder's flow.
 * - deliverDue sends pending events every minute with signed requests. Failures
 *   are retried with back-off. Delivery is off until SSC_EVENTS_WEBHOOK_URL and
 *   SSC_EVENTS_SECRET are both set; until then events simply wait.
 * - markExpiredCards runs at 00:05 Pakistan time and marks cards past their
 *   expiry date as expired, emitting one card.expired event per card.
 */
@Injectable()
export class IntegrationEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntegrationEventsService.name);
  private deliveryTimer: NodeJS.Timeout | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;
  private delivering = false;

  constructor(
    @InjectRepository(IntegrationEvent)
    private readonly eventsRepository: Repository<IntegrationEvent>,
    @InjectRepository(Card)
    private readonly cardsRepository: Repository<Card>,
    @InjectRepository(IndividualCard)
    private readonly individualCardsRepository: Repository<IndividualCard>,
    @InjectRepository(EmployeeCard)
    private readonly employeeCardsRepository: Repository<EmployeeCard>,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.deliveryTimer = setInterval(
      () => void this.deliverDue(),
      DELIVERY_INTERVAL_MS,
    );
    this.deliveryTimer.unref();
    this.scheduleDailyExpiry();
  }

  onModuleDestroy(): void {
    if (this.deliveryTimer) clearInterval(this.deliveryTimer);
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
  }

  /** Records a status change for delivery. Only changes that partners act on produce an event. */
  async notifyStatusChange(change: CardStatusChange): Promise<void> {
    if (change.previousStatus === change.status) return;
    const eventType = EVENT_FOR_STATUS[change.status];
    if (!eventType) return;
    await this.enqueue({
      eventType,
      cardNumber: change.cardNumber,
      previousCardNumber: null,
      holderType: change.holderType,
      cardStatus: change.status,
      expiresAt: change.expiresAt,
    });
  }

  /** Records a card number change (golden-number assignment or reversal). */
  async notifyReissued(input: {
    holderType: CardHolderKind;
    previousCardNumber: string;
    cardNumber: string;
    status: CardStatus;
    expiresAt: Date | null;
  }): Promise<void> {
    await this.enqueue({
      eventType: 'card.reissued',
      cardNumber: input.cardNumber,
      previousCardNumber: input.previousCardNumber,
      holderType: input.holderType,
      cardStatus: input.status,
      expiresAt: input.expiresAt,
    });
  }

  private async enqueue(event: {
    eventType: string;
    cardNumber: string;
    previousCardNumber: string | null;
    holderType: string;
    cardStatus: string;
    expiresAt: Date | null;
  }): Promise<void> {
    try {
      await this.eventsRepository.insert({
        ...event,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
        lastError: null,
        deliveredAt: null,
      });
    } catch (error) {
      this.logger.error(
        `Could not record ${event.eventType} for card ${event.cardNumber}`,
        (error as Error).stack,
      );
    }
  }

  /** Sends every due pending event. Safe to call repeatedly; only one run is active at a time. */
  async deliverDue(): Promise<void> {
    if (this.delivering) return;
    const url = this.config.get<string>('SSC_EVENTS_WEBHOOK_URL');
    const secret = this.config.get<string>('SSC_EVENTS_SECRET');
    if (!url || !secret) return;

    this.delivering = true;
    try {
      const due = await this.eventsRepository.find({
        where: {
          status: 'pending',
          nextAttemptAt: LessThanOrEqual(new Date()),
        },
        order: { nextAttemptAt: 'ASC' },
        take: DELIVERY_BATCH_SIZE,
      });
      for (const event of due) {
        await this.deliver(event, url, secret);
      }
    } catch (error) {
      this.logger.error(
        'Card event delivery run failed',
        (error as Error).stack,
      );
    } finally {
      this.delivering = false;
    }
  }

  private async deliver(
    event: IntegrationEvent,
    url: string,
    secret: string,
  ): Promise<void> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = createHmac('sha256', secret)
      .update(
        canonicalEventString({
          timestamp,
          eventId: event.id,
          eventType: event.eventType,
          cardNumber: event.cardNumber,
          previousCardNumber: event.previousCardNumber,
          holderType: event.holderType,
          cardStatus: event.cardStatus,
          expiresAt: event.expiresAt,
        }),
      )
      .digest('hex');

    const body = JSON.stringify({
      eventId: event.id,
      eventType: event.eventType,
      occurredAt: event.createdAt.toISOString(),
      cardNumber: event.cardNumber,
      previousCardNumber: event.previousCardNumber,
      holderType: event.holderType,
      cardStatus: event.cardStatus,
      expiresAt: event.expiresAt ? event.expiresAt.toISOString() : null,
    });

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Card-Event-Id': event.id,
          'X-Card-Event-Timestamp': timestamp,
          'X-Card-Event-Signature': signature,
        },
        body,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });

      if (response.ok) {
        await this.eventsRepository.update(event.id, {
          status: 'delivered',
          attempts: event.attempts + 1,
          deliveredAt: new Date(),
          lastError: null,
        });
        return;
      }
      await this.recordFailure(event, `HTTP ${response.status}`);
    } catch (error) {
      await this.recordFailure(event, (error as Error).message);
    }
  }

  private async recordFailure(
    event: IntegrationEvent,
    reason: string,
  ): Promise<void> {
    const attempts = event.attempts + 1;
    const delaySeconds = Math.min(30 * 2 ** attempts, MAX_BACKOFF_SECONDS);
    await this.eventsRepository.update(event.id, {
      attempts,
      lastError: reason.slice(0, 500),
      nextAttemptAt: new Date(Date.now() + delaySeconds * 1000),
    });
    this.logger.warn(
      `Card event ${event.eventType} (${event.id}) not accepted: ${reason}`,
    );
  }

  /** Marks every card past its expiry date as expired and records one event per card. */
  async markExpiredCards(now = new Date()): Promise<number> {
    const expired =
      (await this.expireCards(this.cardsRepository, 'student', now)) +
      (await this.expireCards(
        this.individualCardsRepository,
        'individual',
        now,
      )) +
      (await this.expireCards(this.employeeCardsRepository, 'employee', now));
    return expired;
  }

  private async expireCards<T extends ExpirableCard>(
    repository: Repository<T>,
    holderType: CardHolderKind,
    now: Date,
  ): Promise<number> {
    const cards = await repository
      .createQueryBuilder('card')
      .where('card.status = :active', { active: CardStatus.ACTIVE })
      .andWhere('card.expiresAt < :now', { now })
      .getMany();

    for (const card of cards) {
      card.status = CardStatus.EXPIRED;
      await repository.save(card);
      await this.notifyStatusChange({
        holderType,
        cardNumber: card.cardNumber,
        previousStatus: CardStatus.ACTIVE,
        status: CardStatus.EXPIRED,
        expiresAt: card.expiresAt,
      });
    }
    return cards.length;
  }

  private scheduleDailyExpiry(): void {
    const delay = msUntilPktTime(EXPIRY_HOUR_PKT, EXPIRY_MINUTE_PKT);
    this.expiryTimer = setTimeout(() => {
      void this.runExpiryJob();
      this.scheduleDailyExpiry();
    }, delay);
    this.expiryTimer.unref();
  }

  private async runExpiryJob(): Promise<void> {
    try {
      const count = await this.markExpiredCards();
      this.logger.log(`Daily expiry run marked ${count} card(s) expired`);
    } catch (error) {
      this.logger.error('Daily expiry run failed', (error as Error).stack);
    }
  }
}
