import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { encryptedColumnTransformer } from '../../../common/crypto/field-encryption';

export enum CommissionPayoutRequestStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  CONFIRMED = 'confirmed',
}

@Entity('commission_payout_requests')
export class CommissionPayoutRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'varchar' })
  channel: string;

  @Index()
  @Column({ type: 'uuid' })
  partnerId: string;

  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'varchar' })
  bankName: string;

  // Encrypted at rest (AES-256-GCM via the column transformer). Reads return
  // the plaintext account number for the admin who settles the payout.
  @Column({ type: 'varchar', transformer: encryptedColumnTransformer })
  accountNumber: string;

  @Column({ type: 'varchar' })
  accountHolderName: string;

  // Stored as varchar (matches the migration and the rest of this module);
  // the enum gives type-safety in code.
  @Column({ type: 'varchar', default: CommissionPayoutRequestStatus.PENDING })
  status: CommissionPayoutRequestStatus;

  @Column({ type: 'varchar', nullable: true })
  adminNote: string | null;

  @Column({ type: 'varchar', nullable: true })
  paymentReference: string | null;

  @Column({ type: 'varchar', nullable: true })
  paymentProofUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  paymentProofPublicId: string | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
