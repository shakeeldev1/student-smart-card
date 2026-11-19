import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type IntegrationEventStatus = 'pending' | 'delivered';

/**
 * Outbox of card status events waiting to be pushed to a partner (SSC).
 * A row is written in the same request as the status change it describes and
 * is marked delivered only after the partner accepts it (HTTP 2xx).
 */
@Entity('integration_events')
@Index(['status', 'nextAttemptAt'])
export class IntegrationEvent {
  /** Also the event ID sent to the partner, so a re-delivery is recognised as a duplicate. */
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** One of: card.activated, card.suspended, card.expired, card.reissued. */
  @Column({ type: 'varchar', length: 40 })
  eventType: string;

  /** The card's current number (after a reissue, the new number). */
  @Column({ type: 'varchar', length: 32 })
  cardNumber: string;

  /** Set only for card.reissued: the number the card had before. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  previousCardNumber: string | null;

  @Column({ type: 'varchar', length: 16 })
  holderType: string;

  @Column({ type: 'varchar', length: 16 })
  cardStatus: string;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: IntegrationEventStatus;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt: Date;

  @Column({ type: 'text', nullable: true })
  lastError: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
