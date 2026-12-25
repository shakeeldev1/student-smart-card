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
import { Student } from '../../students/entities/student.entity';
import { Individual } from '../../individuals/entities/individual.entity';
import { Employee } from '../../corporate/entities/employee.entity';
import { PaymentMethod } from '../enums/payment-method.enum';
import { PaymentStatus } from '../enums/payment-status.enum';

/**
 * A registration payment for one application (student OR individual). The amount
 * is derived from the application's product variant (variant × 1,000). Manual
 * bank-transfer today; `gateway*` fields are reserved for a future online
 * gateway so the lifecycle never has to change.
 */
@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  studentId: string | null;

  @ManyToOne(() => Student, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'studentId' })
  student?: Student | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  individualId: string | null;

  @ManyToOne(() => Individual, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'individualId' })
  individual?: Individual | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  employeeId: string | null;

  @ManyToOne(() => Employee, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'employeeId' })
  employee?: Employee | null;

  /**
   * Fee in PKR snapshotted at submission: productVariant × 1,000 for a plan, or the membership fee
   * for a membership-only registration.
   */
  @Column({ type: 'int' })
  amount: number;

  /** Plan variant (1–10). Null for a membership-only registration, which has no plan. */
  @Column({ type: 'int', nullable: true })
  productVariant: number | null;

  @Column({ type: 'enum', enum: PaymentMethod, default: PaymentMethod.MANUAL_BANK_TRANSFER })
  method: PaymentMethod;

  @Index()
  @Column({ type: 'enum', enum: PaymentStatus, default: PaymentStatus.PENDING })
  status: PaymentStatus;

  /**
   * Groups payments made together as one combined transfer (a school paying for
   * several students at once with a single proof). Null for a standalone
   * payment. Rows sharing a batchId share proof, reference and are confirmed /
   * rejected together.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  batchId: string | null;

  @Column({ type: 'varchar', nullable: true })
  proofImageUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  proofImagePublicId: string | null;

  /** Optional payer-supplied reference — sender name, bank txn id, etc. */
  @Column({ type: 'varchar', nullable: true })
  reference: string | null;

  /**
   * Who gets payment emails for this row, snapshotted at submission: the account
   * that uploaded the proof, or the applicant's contact for a public-link payment.
   */
  @Column({ type: 'varchar', nullable: true })
  payerEmail: string | null;

  @Column({ type: 'varchar', nullable: true })
  payerName: string | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  rejectionReason: string | null;

  // ---- Commission snapshot (set once, when the payment is confirmed) ----
  // The referring partner and the commission amount are frozen here at
  // confirmation time so later rate changes never rewrite historical earnings.
  // Null when the registration isn't attributed to any partner.

  /** CommissionChannel value: 'franchise' | 'school' | 'corporate'. */
  @Column({ type: 'varchar', nullable: true })
  commissionChannel: string | null;

  /** area_manager / institution / company id that earns this commission. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  commissionPartnerId: string | null;

  /** Commission (PKR) frozen at confirmation. */
  @Column({ type: 'int', nullable: true })
  commissionAmount: number | null;

  // ---- District area-manager override (paid on top, for students/employees) ----
  /** The district area-manager who earns the geographic override, if any. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  areaManagerId: string | null;

  /** Area override (PKR) frozen at confirmation. */
  @Column({ type: 'int', nullable: true })
  areaCommissionAmount: number | null;

  // ---- Referral commission (paid when referee completes payment + approval) ----
  // Tracks referral rewards for individuals, districts, or students who referred
  // this registration. Frozen at confirmation like other commission types.

  /** CommissionChannel value: 'referral_individual' | 'referral_district' */
  @Column({ type: 'varchar', nullable: true })
  referralChannel: string | null;

  /** The referrer (individual/district/student) who earns this referral reward. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  referralPartnerId: string | null;

  /** Referral reward (PKR) frozen at confirmation. */
  @Column({ type: 'int', nullable: true })
  referralCommissionAmount: number | null;

  /** UUID of the referral record (for audit trail). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  referralId: string | null;

  // ---- District geographic override on an INDIVIDUAL referral ----
  // When the primary referrer is an individual (referralChannel =
  // 'referral_individual'), that individual's district also earns a separate
  // override, frozen here so it never collides with the primary referral slot.
  @Index()
  @Column({ type: 'uuid', nullable: true })
  referralDistrictPartnerId: string | null;

  @Column({ type: 'int', nullable: true })
  referralDistrictAmount: number | null;

  // Audit snapshot for the percentage/fixed referral model: the amount the
  // referral shares were computed from, and the type of the direct referrer
  // ('individual' | 'student' | 'employee').
  @Column({ type: 'int', nullable: true })
  referralBaseAmount: number | null;

  @Column({ type: 'varchar', nullable: true })
  referralReferrerType: string | null;

  // Reserved for a future online payment gateway.
  @Column({ type: 'varchar', nullable: true })
  gatewayProvider: string | null;

  @Column({ type: 'varchar', nullable: true })
  gatewayRef: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
