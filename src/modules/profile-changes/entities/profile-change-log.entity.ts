import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { ChangeSet, ProfileEntityType } from '../profile-changes.policy';

export type ProfileChangeAction =
  | 'updated'
  | 'photo_changed'
  | 'card_changed'
  | 'change_requested'
  | 'change_approved'
  | 'change_rejected';

/**
 * Audit trail of every change to a student, individual or employee profile: who
 * changed it, when, and the field values before and after. Append-only.
 */
@Entity('profile_change_logs')
@Index(['entityType', 'entityId', 'createdAt'])
export class ProfileChangeLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  entityType: ProfileEntityType;

  @Column({ type: 'uuid' })
  entityId: string;

  /** Account that made the change. Null for changes made by the system. */
  @Column({ type: 'uuid', nullable: true })
  actorUserId: string | null;

  /** Role of the actor at the time: student, individual, employee, school, corporate, admin... */
  @Column({ type: 'varchar', length: 32, nullable: true })
  actorRole: string | null;

  @Column({ type: 'varchar', length: 32 })
  action: ProfileChangeAction;

  @Column({ type: 'jsonb' })
  changes: ChangeSet;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
