import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Single-row settings for the referral / commission programme. Admin edits the
 * flat commission paid per confirmed registration, separately for each channel:
 * franchise individuals, school students, and corporate employees.
 */
@Entity('franchise_settings')
export class FranchiseSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Flat commission in PKR per confirmed individual registration (franchise). */
  @Column({ type: 'int', default: 0 })
  commissionPerIndividual: number;

  /** Flat commission in PKR per confirmed school-student registration. */
  @Column({ type: 'int', default: 0 })
  commissionPerStudent: number;

  /** Flat commission in PKR per confirmed corporate-employee registration. */
  @Column({ type: 'int', default: 0 })
  commissionPerEmployee: number;

  /**
   * District area-manager override (PKR) per confirmed registration in their
   * district — paid on top of the school/corporate commission.
   */
  @Column({ type: 'int', default: 0 })
  areaCommissionPerStudent: number;

  @Column({ type: 'int', default: 0 })
  areaCommissionPerEmployee: number;

  /**
   * Referral rewards (PKR) — paid when referred applicant completes payment + approval.
   * Individual earns referralRewardPerIndividual when they refer.
   * District earns referralRewardPerDistrict on their individual's referrals (geographic override).
   */
  @Column({ type: 'int', default: 0 })
  referralRewardPerIndividual: number;

  @Column({ type: 'int', default: 0 })
  referralRewardPerDistrict: number;

  @Column({ type: 'uuid', nullable: true })
  updatedByUserId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
