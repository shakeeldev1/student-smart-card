import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Individual-to-individual referral flow:
 *  - each individual gets their own shareable referral code + a link to who
 *    referred them
 *  - payments gain a dedicated district-override slot so a referred individual's
 *    district can earn without colliding with the primary referral slot
 */
export class AddIndividualReferralFlow1788560000000 implements MigrationInterface {
  name = 'AddIndividualReferralFlow1788560000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Individual's own referral code + who referred them
    await queryRunner.query(
      `ALTER TABLE "individuals" ADD COLUMN IF NOT EXISTS "referralCode" character varying`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_individuals_referralCode" ON "individuals" ("referralCode") WHERE "referralCode" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "individuals" ADD COLUMN IF NOT EXISTS "referredByIndividualId" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_individuals_referredByIndividualId" ON "individuals" ("referredByIndividualId")`,
    );

    // Payment district-override slot for individual referrals
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralDistrictPartnerId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "referralDistrictAmount" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payments_referralDistrictPartnerId" ON "payments" ("referralDistrictPartnerId")`,
    );

    await queryRunner.query(
      `COMMENT ON COLUMN "individuals"."referralCode" IS 'This individual''s own shareable referral code'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "individuals"."referredByIndividualId" IS 'The individual who referred this individual, if any'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralDistrictPartnerId" IS 'District area-manager that earns the geographic override on an individual referral'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."referralDistrictAmount" IS 'District override reward (PKR) frozen at confirmation for an individual referral'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_payments_referralDistrictPartnerId"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralDistrictAmount"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "referralDistrictPartnerId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_individuals_referredByIndividualId"`);
    await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN IF EXISTS "referredByIndividualId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_individuals_referralCode"`);
    await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN IF EXISTS "referralCode"`);
  }
}
