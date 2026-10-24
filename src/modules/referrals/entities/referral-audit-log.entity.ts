import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Referral } from './referral.entity';

/**
 * Complete audit trail of all manual actions on referrals
 * (admin overrides, manual fixes, status changes, reward adjustments)
 */
@Entity('referral_audit_logs')
@Index(['referralId'])
@Index(['adminId', 'createdAt'])
export class ReferralAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  referralId: string;

  @ManyToOne(() => Referral, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'referralId' })
  referral: Referral;

  /** Admin/Super Admin who made the action */
  @Index()
  @Column({ type: 'uuid' })
  adminId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'adminId' })
  admin: User;

  /** Type of action: 'manual_link' | 'manual_confirm' | 'reward_adjust' | 'status_change' | 'force_confirm' */
  @Column({ type: 'varchar' })
  actionType: string;

  /** Detailed description of what changed */
  @Column({ type: 'text' })
  description: string;

  /** Reason provided by admin */
  @Column({ type: 'text' })
  reason: string;

  /** Before state (JSON) */
  @Column({ type: 'jsonb', nullable: true })
  beforeState: Record<string, any> | null;

  /** After state (JSON) */
  @Column({ type: 'jsonb', nullable: true })
  afterState: Record<string, any> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
