import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Create referrals table for tracking individual, district, and student referrals.
 * Stores referral codes, referrer/referee info, status, and reward amounts.
 */
export class CreateReferralsTable1788545000000 implements MigrationInterface {
  name = 'CreateReferralsTable1788545000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Create referrals table
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "referrals" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "referralCode" character varying(20) NOT NULL,
        "referrerType" character varying NOT NULL,
        "referrerId" uuid NOT NULL,
        "referrerUserId" uuid,
        "refereeType" character varying NOT NULL,
        "refereeId" uuid,
        "status" character varying NOT NULL DEFAULT 'pending',
        "productVariant" integer,
        "referrerRewardAmount" integer,
        "districtRewardAmount" integer,
        "confirmedAt" TIMESTAMP WITH TIME ZONE,
        "refereePhone" character varying,
        "refereeEmail" character varying,
        "refereeDistrict" character varying,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        PRIMARY KEY ("id")
      )`,
    );

    // Create indexes
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_referrals_referralCode" ON "referrals" ("referralCode")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_referrals_referrerId_referralCode" ON "referrals" ("referrerId", "referralCode")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_referrals_refereeId" ON "referrals" ("refereeId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_referrals_status" ON "referrals" ("status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_referrals_referrerUserId" ON "referrals" ("referrerUserId")`,
    );

    // Add foreign key constraint for referrerUserId
    await queryRunner.query(
      `ALTER TABLE "referrals" ADD CONSTRAINT "FK_referrals_referrerUserId"
       FOREIGN KEY ("referrerUserId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );

    // Add foreign key constraint for refereeId (students)
    await queryRunner.query(
      `ALTER TABLE "referrals" ADD CONSTRAINT "FK_referrals_refereeId_students"
       FOREIGN KEY ("refereeId") REFERENCES "students"("id") ON DELETE SET NULL`,
    );

    // Add foreign key constraint for refereeId (individuals)
    await queryRunner.query(
      `ALTER TABLE "referrals" ADD CONSTRAINT "FK_referrals_refereeId_individuals"
       FOREIGN KEY ("refereeId") REFERENCES "individuals"("id") ON DELETE SET NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Drop foreign key constraints
    await queryRunner.query(
      `ALTER TABLE "referrals" DROP CONSTRAINT IF EXISTS "FK_referrals_refereeId_individuals"`,
    );
    await queryRunner.query(
      `ALTER TABLE "referrals" DROP CONSTRAINT IF EXISTS "FK_referrals_refereeId_students"`,
    );
    await queryRunner.query(
      `ALTER TABLE "referrals" DROP CONSTRAINT IF EXISTS "FK_referrals_referrerUserId"`,
    );

    // Drop indexes
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_referrals_referrerUserId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_referrals_status"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_referrals_refereeId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_referrals_referrerId_referralCode"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_referrals_referralCode"`,
    );

    // Drop table
    await queryRunner.query(`DROP TABLE IF EXISTS "referrals"`);
  }
}
