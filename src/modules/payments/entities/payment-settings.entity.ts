import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Admin-managed manual-payment instructions shown to payers (schools and
 * individuals): bank details plus an optional QR/barcode image. A single row is
 * maintained (get-or-create).
 */
@Entity('payment_settings')
export class PaymentSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', nullable: true })
  bankName: string | null;

  @Column({ type: 'varchar', nullable: true })
  accountTitle: string | null;

  @Column({ type: 'varchar', nullable: true })
  accountNumber: string | null;

  @Column({ type: 'varchar', nullable: true })
  iban: string | null;

  @Column({ type: 'varchar', nullable: true })
  qrImageUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  qrImagePublicId: string | null;

  /**
   * The decoded content of the QR (the payment string it encodes). When set,
   * payers see a freshly-rendered crisp vector QR instead of the raster image,
   * so it scans instantly at any size.
   */
  @Column({ type: 'text', nullable: true })
  qrData: string | null;

  @Column({ type: 'text', nullable: true })
  instructions: string | null;

  /** Membership-only fee (PKR) for students. */
  @Column({ type: 'int', default: 500 })
  membershipFeeStudent: number;

  /** Membership-only fee (PKR) for individuals. */
  @Column({ type: 'int', default: 500 })
  membershipFeeIndividual: number;

  /** Membership-only fee (PKR) for employees. */
  @Column({ type: 'int', default: 500 })
  membershipFeeEmployee: number;

  /** Whether commission is paid on student membership fees. Off by default: the fee only covers card costs. */
  @Column({ type: 'boolean', default: false })
  membershipCommissionStudent: boolean;

  /** Whether commission is paid on individual membership fees. */
  @Column({ type: 'boolean', default: false })
  membershipCommissionIndividual: boolean;

  /** Whether commission is paid on employee membership fees. */
  @Column({ type: 'boolean', default: false })
  membershipCommissionEmployee: boolean;

  @Column({ type: 'uuid', nullable: true })
  updatedByUserId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
