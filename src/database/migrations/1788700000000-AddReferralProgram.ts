import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Referral programme, percentage/fixed model:
 *  - referral_program_settings: single-row admin config (shares, pool, minimum payout).
 *  - person_referrals: who referred each referee (student/individual), with the chain root franchise.
 *  - students/employees get their own shareable referralCode (like individuals already have).
 *  - payments gets referral mode/base snapshot columns for auditing.
 * All additive; existing data is untouched. The old flat referral columns on
 * payments (referralChannel, referralCommissionAmount, ...) are kept as history.
 */
export class AddReferralProgram1788700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "referral_program_settings" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "enabled" boolean NOT NULL DEFAULT true,
        "referrerMode" varchar(16) NOT NULL DEFAULT 'percent',
        "referrerValue" numeric(12,2) NOT NULL DEFAULT 20,
        "rootMode" varchar(16) NOT NULL DEFAULT 'percent',
        "rootValue" numeric(12,2) NOT NULL DEFAULT 10,
        "poolPercent" numeric(5,2) NOT NULL DEFAULT 30,
        "minimumPayout" integer NOT NULL DEFAULT 0,
        "updatedByUserId" uuid NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_referral_program_settings" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "person_referrals" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "refereeType" varchar(16) NOT NULL,
        "refereeId" uuid NOT NULL,
        "referrerType" varchar(16) NOT NULL,
        "referrerId" uuid NOT NULL,
        "rootFranchiseId" uuid NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_person_referrals" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_person_referrals_referee" ON "person_referrals" ("refereeType", "refereeId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_person_referrals_referrer" ON "person_referrals" ("referrerType", "referrerId")`,
    );

    await queryRunner.query(
      `ALTER TABLE "students" ADD COLUMN IF NOT EXISTS "referralCode" varchar(32) NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_students_referralCode" ON "students" ("referralCode") WHERE "referralCode" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "referralCode" varchar(32) NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_employees_referralCode" ON "employees" ("referralCode") WHERE "referralCode" IS NOT NULL`,
    );

    // Snapshot of how the referral amounts were derived, for auditing.
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralBaseAmount" integer NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralReferrerType" varchar(16) NULL`,
    );

    // Seed the single settings row with the agreed defaults (20% / 10%, 30% pool).
    await queryRunner.query(
      `INSERT INTO "referral_program_settings" ("enabled") SELECT true WHERE NOT EXISTS (SELECT 1 FROM "referral_program_settings")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralReferrerType"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralBaseAmount"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_employees_referralCode"`);
    await queryRunner.query(`ALTER TABLE "employees" DROP COLUMN IF EXISTS "referralCode"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_students_referralCode"`);
    await queryRunner.query(`ALTER TABLE "students" DROP COLUMN IF EXISTS "referralCode"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_person_referrals_referrer"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_person_referrals_referee"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "person_referrals"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "referral_program_settings"`);
  }
}
