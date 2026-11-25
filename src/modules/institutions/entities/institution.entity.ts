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
import { InstitutionType } from '../enums/institution-type.enum';
import { InstitutionApprovalStatus } from '../enums/institution-approval-status.enum';
import { AreaManager } from '../../area/entities/area-manager.entity';

@Entity('institutions')
export class Institution {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  ownerUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ownerUserId' })
  ownerUser: User;

  @Column({ type: 'varchar' })
  name: string;

  @Index({ unique: true })
  @Column({ type: 'varchar' })
  registrationNumber: string;

  @Column({ type: 'enum', enum: InstitutionType })
  type: InstitutionType;

  @Column({ type: 'varchar' })
  address: string;

  @Column({ type: 'varchar' })
  city: string;

  @Column({ type: 'varchar', nullable: true })
  province: string | null;

  @Column({ type: 'varchar', nullable: true })
  region: string | null;

  @Column({ type: 'varchar', nullable: true })
  district: string | null;

  @Column({ type: 'varchar', nullable: true })
  tehsil: string | null;

  @Column({ type: 'varchar' })
  contactNumber: string;

  @Column({ type: 'varchar' })
  officialEmail: string;

  @Column({ type: 'varchar' })
  principalName: string;

  @Column({ type: 'varchar' })
  authorizedPersonName: string;

  @Column({ type: 'varchar' })
  authorizedPersonDesignation: string;

  @Column({ type: 'varchar', length: 13 })
  authorizedPersonCnic: string;

  @Column({ type: 'varchar' })
  authorizedPersonMobile: string;

  @Column({ type: 'int' })
  numberOfStudents: number;

  /**
   * Bank-branch-style reference code (SSC-SCH-<PP><DD>-<NNNN>) assigned once the
   * school is on the system. Used by admin for management and per-head payouts.
   */
  @Index({ unique: true, where: '"referralCode" IS NOT NULL' })
  @Column({ type: 'varchar', nullable: true })
  referralCode: string | null;

  @Column({ type: 'varchar', nullable: true })
  logoUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  logoPublicId: string | null;

  @Column({
    type: 'enum',
    enum: InstitutionApprovalStatus,
    default: InstitutionApprovalStatus.PENDING_REVIEW,
  })
  approvalStatus: InstitutionApprovalStatus;

  @Column({ type: 'uuid', nullable: true })
  approvedByUserId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  rejectionReason: string | null;

  /**
   * The franchise (district-level area manager) this school belongs to. Linked on
   * approval by matching the district; an admin can override it (Q17/Q18).
   */
  @Index('IDX_institutions_franchise_id')
  @Column({ type: 'uuid', name: 'franchise_id', nullable: true })
  franchiseId: string | null;

  @ManyToOne(() => AreaManager, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'franchise_id', foreignKeyConstraintName: 'FK_institutions_franchise_id' })
  franchise: AreaManager | null;

  /**
   * True once an admin has set the franchise (including clearing it). Approval never
   * re-links a school that has an admin decision (Q17/Q18).
   */
  @Column({ type: 'boolean', name: 'franchise_decided_by_admin', default: false })
  franchiseDecidedByAdmin: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
