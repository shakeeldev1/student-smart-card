import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets a company belong to a franchise, the same way a school does. A company that joins
 * through a franchise code, or that an admin assigns, sends its franchise's override to that
 * franchise. Additive: the link is nullable and the decision flag defaults to false.
 */
export class CompanyFranchiseLink1788670000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "franchise_id" uuid NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "franchise_decided_by_admin" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_companies_franchise_id" ON "companies" ("franchise_id")`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'FK_companies_franchise_id'
        ) THEN
          ALTER TABLE "companies"
            ADD CONSTRAINT "FK_companies_franchise_id"
            FOREIGN KEY ("franchise_id") REFERENCES "area_managers"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
        END IF;
      END $$;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "companies" DROP CONSTRAINT IF EXISTS "FK_companies_franchise_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_companies_franchise_id"`);
    await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN IF EXISTS "franchise_decided_by_admin"`);
    await queryRunner.query(`ALTER TABLE "companies" DROP COLUMN IF EXISTS "franchise_id"`);
  }
}
