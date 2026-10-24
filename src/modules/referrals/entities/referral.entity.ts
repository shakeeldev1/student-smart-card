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
import { Student } from '../../students/entities/student.entity';
import { Individual } from '../../individuals/entities/individual.entity';
import { ReferralStatus } from '../enums/referral-status.enum';
import { ReferrerType } from '../enums/referrer-type.enum';
import { RefereeType } from '../enums/referee-type.enum';

/**
 * Tracks a referral from one user/individual to another.
 * When the referee completes payment + approval, rewards are distributed.
 */
@Entity('referrals')
@Index(['referralCode'], { unique: true })
@Index(['referrerId', 'referralCode'])
export class Referral {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Unique code the referrer shares (e.g., "REFI-ABC123DEF") */
  @Column({ type: 'varchar', length: 20 })
  referralCode: string;

  /** Type of the referring entity: 'individual', 'district', 'student' */
  @Column({ type: 'enum', enum: ReferrerType })
  referrerType: ReferrerType;

  /** UUID of the referrer (userId or individualId or areaManagerId) */
  @Index()
  @Column({ type: 'uuid' })
  referrerId: string;

  /** Optional: link to referrer's User if available */
  @Column({ type: 'uuid', nullable: true })
  referrerUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'referrerUserId' })
  referrerUser?: User | null;

  /** Type of the referred entity: 'student' | 'individual' */
  @Column({ type: 'enum', enum: RefereeType })
  refereeType: RefereeType;

  /** UUID of the referee (studentId or individualId) */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  refereeId: string | null;

  @ManyToOne(() => Student, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'refereeId' })
  refereeStudent?: Student | null;

  @ManyToOne(() => Individual, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'refereeId' })
  refereeIndividual?: Individual | null;

  /** Current status of the referral */
  @Index()
  @Column({
    type: 'enum',
    enum: ReferralStatus,
    default: ReferralStatus.PENDING,
  })
  status: ReferralStatus;

  /** Product variant of the referee (1-10 for students, 1 for individuals) */
  @Column({ type: 'int', nullable: true })
  productVariant: number | null;

  /** Referrer reward amount (PKR) earned when referee pays + approved */
  @Column({ type: 'int', nullable: true })
  referrerRewardAmount: number | null;

  /** District/Area reward amount (PKR) earned (if referee referred by individual to district) */
  @Column({ type: 'int', nullable: true })
  districtRewardAmount: number | null;

  /** Timestamp when referral was successfully confirmed (payment + approval) */
  @Column({ type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;

  /** Contact info provided at referral time (for future follow-up) */
  @Column({ type: 'varchar', nullable: true })
  refereePhone: string | null;

  @Column({ type: 'varchar', nullable: true })
  refereeEmail: string | null;

  @Column({ type: 'varchar', nullable: true })
  refereeDistrict: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
