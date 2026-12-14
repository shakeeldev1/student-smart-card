import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Membership-only registrations pay a membership fee, set per registration type (student,
 * individual, employee) by the admin in payment settings. Each type also has a switch for whether
 * commission is paid on its membership fees (off by default). A membership registration has no plan
 * variant, so the payment's variant is nullable. Existing plan payments keep their variant and amount.
 */
export class MembershipFee1788660000000 implements MigrationInterface {
  name = 'MembershipFee1788660000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipFeeStudent" integer NOT NULL DEFAULT 500`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipFeeIndividual" integer NOT NULL DEFAULT 500`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipFeeEmployee" integer NOT NULL DEFAULT 500`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipCommissionStudent" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipCommissionIndividual" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_settings" ADD COLUMN IF NOT EXISTS "membershipCommissionEmployee" boolean NOT NULL DEFAULT false`,
    );
    // Carry over a single fee set by an earlier version of this migration, if it exists.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'payment_settings' AND column_name = 'membershipFee') THEN
          UPDATE "payment_settings" SET
            "membershipFeeStudent" = "membershipFee",
            "membershipFeeIndividual" = "membershipFee",
            "membershipFeeEmployee" = "membershipFee";
          ALTER TABLE "payment_settings" DROP COLUMN "membershipFee";
        END IF;
      END $$;
    `);
    await queryRunner.query(`ALTER TABLE "payments" ALTER COLUMN "productVariant" DROP NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Membership payments have no variant, so they must be removed before the column is tightened.
    await queryRunner.query(`DELETE FROM "payments" WHERE "productVariant" IS NULL`);
    await queryRunner.query(`ALTER TABLE "payments" ALTER COLUMN "productVariant" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipCommissionEmployee"`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipCommissionIndividual"`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipCommissionStudent"`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipFeeEmployee"`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipFeeIndividual"`);
    await queryRunner.query(`ALTER TABLE "payment_settings" DROP COLUMN IF EXISTS "membershipFeeStudent"`);
  }
}
