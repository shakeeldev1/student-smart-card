import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Configurable reward amounts for referrals per product variant.
 * Admin can set different rewards based on the plan type.
 */
@Entity('referral_reward_configs')
@Index(['productVariant', 'referrerType'], { unique: true })
export class ReferralRewardConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Product variant (1-10 for students, typically 1 for individuals) */
  @Column({ type: 'int' })
  productVariant: number;

  /** Type of referrer earning the reward: 'individual' | 'district' | 'student' */
  @Column({ type: 'varchar' })
  referrerType: string;

  /** Reward amount (PKR) for the referrer */
  @Column({ type: 'int' })
  referrerReward: number;

  /** Reward amount (PKR) for district (if referral is from individual to student/individual) */
  @Column({ type: 'int', default: 0 })
  districtReward: number;

  /** Is this config active? */
  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'uuid', nullable: true })
  updatedByUserId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
