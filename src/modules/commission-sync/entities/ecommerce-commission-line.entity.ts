import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EcommercePayoutRequest } from './ecommerce-payout-request.entity';
import { moneyTransformer } from './money.transformer';

/**
 * One commission line for a school or franchise, received from SSC (design 16.2 and 16.4).
 * Append-only: a reversal is a new line with a negative amount, never an update.
 */
@Entity('ecommerce_commission_lines')
@Index('IDX_ecommerce_commission_lines_beneficiary', ['beneficiaryType', 'beneficiaryId', 'payoutRequestId'])
export class EcommerceCommissionLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The SSC event id. Unique, which makes delivery idempotent. */
  @Index('UQ_ecommerce_commission_lines_event_id', { unique: true })
  @Column({ type: 'varchar', length: 64, name: 'event_id' })
  eventId: string;

  /** The SSC ledger line id. Used when SSC is told which lines were paid. */
  @Index('IDX_ecommerce_commission_lines_line_id')
  @Column({ type: 'varchar', length: 64, name: 'line_id' })
  lineId: string;

  @Column({ type: 'varchar', length: 16, name: 'beneficiary_type' })
  beneficiaryType: string;

  @Column({ type: 'varchar', length: 64, name: 'beneficiary_id' })
  beneficiaryId: string;

  @Column({ type: 'varchar', length: 32, name: 'source_type' })
  sourceType: string;

  @Column({ type: 'varchar', length: 64, name: 'source_ref' })
  sourceRef: string;

  /** The card holder who bought (card system holder id). Null when unknown. */
  @Column({ type: 'varchar', length: 64, name: 'buyer_holder_id', nullable: true })
  buyerHolderId: string | null;

  @Column({ type: 'varchar', length: 255, name: 'subject_name' })
  subjectName: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'base_amount', transformer: moneyTransformer })
  baseAmount: number;

  /** Signed PKR amount. Negative for reversals. */
  @Column({ type: 'numeric', precision: 12, scale: 2, transformer: moneyTransformer })
  amount: number;

  @Column({ type: 'varchar', length: 32, name: 'event_type' })
  eventType: string;

  @Column({ type: 'timestamptz', name: 'occurred_at' })
  occurredAt: Date;

  @CreateDateColumn({ type: 'timestamptz', name: 'received_at' })
  receivedAt: Date;

  /** Null while the line is available for the next payout request. */
  @Column({ type: 'uuid', name: 'payout_request_id', nullable: true })
  payoutRequestId: string | null;

  @ManyToOne(() => EcommercePayoutRequest, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'payout_request_id' })
  payoutRequest: EcommercePayoutRequest | null;
}
