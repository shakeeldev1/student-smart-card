import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ProfileEntityType } from '../profile-changes.policy';

export enum ProfileChangeStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

/**
 * A holder's request to change identity, coverage or photo details. An admin approves
 * or rejects it. Nothing changes on the profile until it is approved.
 */
@Entity('profile_change_requests')
@Index(['entityType', 'entityId', 'status'])
export class ProfileChangeRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  entityType: ProfileEntityType;

  @Column({ type: 'uuid' })
  entityId: string;

  @Column({ type: 'uuid' })
  requestedByUserId: string;

  /** The new values asked for. A photo request carries photoUrl and photoPublicId. */
  @Column({ type: 'jsonb' })
  proposed: Record<string, unknown>;

  @Column({ type: 'text', nullable: true })
  holderNote: string | null;

  @Column({ type: 'varchar', length: 16, default: ProfileChangeStatus.PENDING })
  status: ProfileChangeStatus;

  @Column({ type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  reviewNote: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
