import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EcommercePayoutStatus, PaidNoticeStatus } from '../enums/commission-sync.enums';
import { moneyTransformer } from './money.transformer';

/**
 * A school's or franchise's request to be paid its purchase commission (design 16.4).
 * Separate from the registration payout requests in `commission_payout_requests`.
 */
@Entity('ecommerce_payout_requests')
export class EcommercePayoutRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_ecommerce_payout_requests_beneficiary')
  @Column({ type: 'varchar', length: 16, name: 'beneficiary_type' })
  beneficiaryType: string;

  @Column({ type: 'varchar', length: 64, name: 'beneficiary_id' })
  beneficiaryId: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, transformer: moneyTransformer })
  amount: number;

  @Index('IDX_ecommerce_payout_requests_status')
  @Column({
    type: 'varchar',
    length: 16,
    default: EcommercePayoutStatus.REQUESTED,
  })
  status: EcommercePayoutStatus;

  @Column({ type: 'uuid', name: 'requested_by_user_id' })
  requestedByUserId: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'requested_at' })
  requestedAt: Date;

  @Column({ type: 'uuid', name: 'decided_by_user_id', nullable: true })
  decidedByUserId: string | null;

  @Column({ type: 'timestamptz', name: 'decided_at', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  reference: string | null;

  @Column({ type: 'varchar', length: 500, name: 'proof_url', nullable: true })
  proofUrl: string | null;

  @Column({ type: 'varchar', length: 500, name: 'rejection_reason', nullable: true })
  rejectionReason: string | null;

  @Column({ type: 'timestamptz', name: 'paid_at', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'varchar', length: 16, name: 'notice_status', default: PaidNoticeStatus.NONE })
  noticeStatus: PaidNoticeStatus;

  @Column({ type: 'int', name: 'notice_attempts', default: 0 })
  noticeAttempts: number;

  @Column({ type: 'varchar', length: 500, name: 'notice_error', nullable: true })
  noticeError: string | null;

  @Column({ type: 'timestamptz', name: 'notice_sent_at', nullable: true })
  noticeSentAt: Date | null;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}
