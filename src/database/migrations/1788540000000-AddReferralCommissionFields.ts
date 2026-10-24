import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Referral commission integration: tracks referral rewards for individuals,
 * districts, or students who refer registrations. Snapshotted on the payment row
 * like other commission types; the three flat default rates live in
 * franchise_settings (per-variant overrides reuse commission_rates with channel
 * keys 'referral_individual' / 'referral_district' / 'referral_student').
 */
export class AddReferralCommissionFields1788540000000 implements MigrationInterface {
  name = 'AddReferralCommissionFields1788540000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Referral commission fields on payments table
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralChannel" varchar(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralPartnerId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralCommissionAmount" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralId" uuid`,
    );

    // Indexes for efficient lookups
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payments_referralPartnerId" ON "payments" ("referralPartnerId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payments_referralId" ON "payments" ("referralId")`,
    );

    // Referral reward fields on franchise_settings table
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" ADD COLUMN IF NOT EXISTS "referralRewardPerIndividual" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" ADD COLUMN IF NOT EXISTS "referralRewardPerDistrict" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" ADD COLUMN IF NOT EXISTS "referralRewardPerStudent" integer NOT NULL DEFAULT 0`,
    );

    // Add column comments
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralChannel" IS 'Commission channel for referral: referral_individual | referral_district | referral_student'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralPartnerId" IS 'UUID of the referrer (individual/district/student) who earns the referral reward'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralCommissionAmount" IS 'Referral reward amount (PKR) frozen at confirmation'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralId" IS 'UUID of the referral record (for audit trail)'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerIndividual" IS 'Flat referral reward in PKR for individual referrers per confirmed registration'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerDistrict" IS 'Flat referral reward in PKR for district referrers per confirmed registration'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerStudent" IS 'Flat referral reward in PKR for student referrers per confirmed registration'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Drop comments first
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerStudent" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerDistrict" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "franchise_settings"."referralRewardPerIndividual" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralId" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralCommissionAmount" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralPartnerId" IS NULL`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralChannel" IS NULL`,
    );

    // Drop franchise_settings columns
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" DROP COLUMN IF EXISTS "referralRewardPerStudent"`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" DROP COLUMN IF EXISTS "referralRewardPerDistrict"`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" DROP COLUMN IF EXISTS "referralRewardPerIndividual"`,
    );

    // Drop indexes
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_payments_referralId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_payments_referralPartnerId"`,
    );

    // Drop payments columns
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralCommissionAmount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralPartnerId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralChannel"`,
    );
  }
}
