import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { ShareMode } from '../utils/referral-shares.util';

/**
 * Single-row admin configuration for the referral programme. Read by
 * CommissionService when a referred payment is confirmed. Missing row means
 * the built-in defaults in DEFAULT_REFERRAL_PROGRAM.
 */
@Entity('referral_program_settings')
export class ReferralProgramSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** Share paid to the person who referred the payer: 'percent' or 'fixed'. */
  @Column({ type: 'varchar', default: 'percent' })
  referrerMode: ShareMode;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 20 })
  referrerValue: number;

  /** Share paid to the chain's root franchise (or the payer's district franchise when there is no chain). */
  @Column({ type: 'varchar', default: 'percent' })
  rootMode: ShareMode;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 10 })
  rootValue: number;

  /** Total commission pool as a percent of the card price. */
  @Column({ type: 'numeric', precision: 5, scale: 2, default: 30 })
  poolPercent: number;

  /** Minimum balance (PKR) before a partner may request a payout. */
  @Column({ type: 'int', default: 0 })
  minimumPayout: number;

  @Column({ type: 'uuid', nullable: true })
  updatedByUserId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
