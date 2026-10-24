import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Referral } from './referral.entity';
import { LedgerType } from '../enums/ledger-type.enum';
import { LedgerStatus } from '../enums/ledger-status.enum';

/**
 * Tracks earned rewards from referrals.
 * One referral can generate 1-2 ledger entries (referrer + optional district).
 */
@Entity('referral_ledgers')
@Index(['recipientId', 'recipientType'])
@Index(['referralId'])
export class ReferralLedger {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  referralId: string;

  @ManyToOne(() => Referral, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'referralId' })
  referral: Referral;

  /** Type: 'referrer' | 'district' */
  @Column({ type: 'enum', enum: LedgerType })
  type: LedgerType;

  /** UUID of the reward recipient (userId or areaManagerId) */
  @Index()
  @Column({ type: 'uuid' })
  recipientId: string;

  /** Type of recipient: 'user' | 'area_manager' */
  @Column({ type: 'varchar' })
  recipientType: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'recipientId' })
  recipientUser?: User | null;

  /** Amount earned (PKR) */
  @Column({ type: 'int' })
  amount: number;

  /** Status: 'pending' | 'credited' | 'claimed' */
  @Index()
  @Column({
    type: 'enum',
    enum: LedgerStatus,
    default: LedgerStatus.PENDING,
  })
  status: LedgerStatus;

  /** Optional note (e.g., payout date, transaction ID) */
  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
