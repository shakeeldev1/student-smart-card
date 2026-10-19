import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * District area-manager override: a second commission paid to the district-level
 * area manager for each confirmed student/employee in their district, on top of
 * the school/corporate commission. Snapshotted on the payment row; the two flat
 * default rates live in franchise_settings (per-variant overrides reuse
 * commission_rates with channel keys 'area_student' / 'area_employee').
 */
export class AddAreaManagerOverride1788530000000 implements MigrationInterface {
  name = 'AddAreaManagerOverride1788530000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "areaManagerId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "areaCommissionAmount" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payments_areaManagerId" ON "payments" ("areaManagerId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" ADD COLUMN IF NOT EXISTS "areaCommissionPerStudent" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" ADD COLUMN IF NOT EXISTS "areaCommissionPerEmployee" integer NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" DROP COLUMN IF EXISTS "areaCommissionPerEmployee"`,
    );
    await queryRunner.query(
      `ALTER TABLE "franchise_settings" DROP COLUMN IF EXISTS "areaCommissionPerStudent"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_payments_areaManagerId"`);
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "areaCommissionAmount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "areaManagerId"`,
    );
  }
}
