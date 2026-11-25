import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Links each school to its franchise (district-level area manager), per the commission
 * design (Q17/Q18). Additive: the new column is nullable.
 *
 * Backfill: schools that are already approved get linked only when exactly one
 * district-level manager matches their district (trimmed, case-insensitive). Ambiguous
 * or unmatched schools stay null for an admin to set.
 */
export class AddInstitutionFranchise1788630000000 implements MigrationInterface {
  name = 'AddInstitutionFranchise1788630000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "institutions" ADD "franchise_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "institutions" ADD CONSTRAINT "FK_institutions_franchise_id" FOREIGN KEY ("franchise_id") REFERENCES "area_managers"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_institutions_franchise_id" ON "institutions" ("franchise_id")`,
    );
    await queryRunner.query(`
      UPDATE "institutions" AS i
      SET "franchise_id" = m."id"
      FROM "area_managers" AS m
      WHERE i."approvalStatus" = 'approved'
        AND m."level" = 'district'
        AND lower(trim(m."district")) = lower(trim(i."district"))
        AND (
          SELECT count(*) FROM "area_managers" AS m2
          WHERE m2."level" = 'district'
            AND lower(trim(m2."district")) = lower(trim(i."district"))
        ) = 1
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_institutions_franchise_id"`);
    await queryRunner.query(
      `ALTER TABLE "institutions" DROP CONSTRAINT "FK_institutions_franchise_id"`,
    );
    await queryRunner.query(`ALTER TABLE "institutions" DROP COLUMN "franchise_id"`);
  }
}
