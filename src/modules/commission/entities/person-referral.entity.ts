import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Who referred a person. One row per referee; the referee signed up or was enrolled with the referrer's code. */
export type ReferralPersonType = 'individual' | 'student' | 'employee';

/**
 * Link from a referee (student or individual) to the person whose referral code
 * they used. `rootFranchiseId` is the franchise that started the referrer's chain
 * (fixed when the link is made), or null when the chain never reached a franchise.
 */
@Entity('person_referrals')
@Index(['refereeType', 'refereeId'], { unique: true })
export class PersonReferral {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** 'student' or 'individual' (employees are not referees). */
  @Column({ type: 'varchar' })
  refereeType: 'student' | 'individual';

  @Column({ type: 'uuid' })
  refereeId: string;

  @Column({ type: 'varchar' })
  referrerType: ReferralPersonType;

  @Column({ type: 'uuid' })
  referrerId: string;

  @Column({ type: 'uuid', nullable: true })
  rootFranchiseId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
