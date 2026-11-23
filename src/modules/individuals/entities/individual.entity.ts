import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Gender } from '../../students/enums/gender.enum';
import { BloodGroup } from '../../students/enums/blood-group.enum';
import { ApplicationStatus } from '../../students/enums/application-status.enum';
import { NomineeRelationship } from '../enums/nominee-relationship.enum';
import { IndividualCard } from './individual-card.entity';

@Entity('individuals')
export class Individual {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  userId: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar' })
  fullName: string;

  @Column({ type: 'varchar', nullable: true })
  photoUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  photoPublicId: string | null;

  @Column({ type: 'varchar', nullable: true })
  fatherName: string | null;

  /** Guardian (father) CNIC. Required on new registrations; shared plan-variant budget per guardian. */
  @Index()
  @Column({ type: 'varchar', length: 13, nullable: true })
  guardianCnic: string | null;

  @Column({ type: 'date' })
  dateOfBirth: string;

  @Column({ type: 'enum', enum: Gender })
  gender: Gender;
  @Column({ type: 'varchar', length: 16, name: 'blood_group', default: BloodGroup.NOT_CONFIRMED })
  bloodGroup: BloodGroup;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 13 })
  cnicNumber: string;

  /**
   * The franchise (area-manager) whose code this individual registered under,
   * if any. Used to credit the franchise a commission once the registration
   * payment is confirmed.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  franchiseId: string | null;

  /**
   * Transient (not persisted): the referring franchise's code, resolved and
   * attached when serving the holder's own card so it can be shown on the card.
   */
  franchiseCode?: string | null;

  /**
   * This individual's OWN shareable referral code (e.g. "IND-ABC123"). Generated
   * lazily. When another person registers with this code, this individual earns
   * the individual referral reward (and their district earns a geographic
   * override) once the referee's payment is confirmed.
   */
  @Index({ unique: true, where: '"referralCode" IS NOT NULL' })
  @Column({ type: 'varchar', nullable: true })
  referralCode: string | null;

  /**
   * The individual who referred THIS individual (via their referral code), if
   * any. Mutually exclusive with franchiseId in practice — one code at signup.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  referredByIndividualId: string | null;

  /**
   * The district franchise that started this person's referral chain (the
   * franchise whose code the chain's first person used). Set at signup; null for
   * legacy rows, which are resolved by walking the chain at payment time.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  rootFranchiseId: string | null;

  @Column({ type: 'varchar', nullable: true })
  contactNumber: string | null;

  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column({ type: 'varchar', nullable: true })
  address: string | null;

  @Column({ type: 'varchar', nullable: true })
  city: string | null;

  @Column({ type: 'varchar', nullable: true })
  province: string | null;

  @Column({ type: 'varchar', nullable: true })
  region: string | null;

  @Column({ type: 'varchar', nullable: true })
  district: string | null;

  @Column({ type: 'varchar', nullable: true })
  tehsil: string | null;

  @Column({ type: 'varchar' })
  nomineeName: string;

  @Column({ type: 'enum', enum: NomineeRelationship })
  nomineeRelationship: NomineeRelationship;

  @Column({ type: 'varchar', length: 13 })
  nomineeCnic: string;

  @Column({ type: 'varchar' })
  nomineeMobile: string;

  @Column({ type: 'varchar', nullable: true })
  nomineeEmail: string | null;

  @Column({ type: 'varchar', nullable: true })
  nomineeAddress: string | null;

  @Column({ type: 'varchar', nullable: true })
  nomineeCity: string | null;

  /**
   * EFU takaful product variant (1–10). Coverage is derived as
   * variant × 100,000 PKR — see common/insurance/coverage.util.ts.
   */
  @Column({ type: 'int', nullable: true })
  productVariant: number | null;

  /** False for a membership-only registration: no plan, no fee, no commission. */
  @Index()
  @Column({ type: 'boolean', default: true })
  planOptIn: boolean;

  @Column({ type: 'boolean', default: true })
  consentEnrollment: boolean;

  @Column({ type: 'boolean', default: true })
  consentIdentityVerification: boolean;

  @Column({ type: 'boolean', default: true })
  consentTermsAccepted: boolean;

  @Column({ type: 'boolean', default: true })
  consentDeclarationAccepted: boolean;

  @Index()
  @Column({
    type: 'enum',
    enum: ApplicationStatus,
    default: ApplicationStatus.PENDING,
  })
  status: ApplicationStatus;

  @Column({ type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reviewNote: string | null;

  @Column({ type: 'boolean', default: false })
  certificateIssued: boolean;

  @Index({ unique: true })
  @Column({ type: 'varchar', nullable: true })
  certificateNumber: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  certificateIssuedAt: Date | null;

  @OneToOne(() => IndividualCard, (card) => card.individual)
  card?: IndividualCard;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
