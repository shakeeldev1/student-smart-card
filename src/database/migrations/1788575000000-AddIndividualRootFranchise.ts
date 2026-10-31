import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Referral chain root: the franchise that started an individual's referral chain.
 * Nullable and additive — legacy rows stay NULL and are resolved at payment time.
 */
export class AddIndividualRootFranchise1788575000000 implements MigrationInterface {
  name = 'AddIndividualRootFranchise1788575000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "individuals" ADD COLUMN IF NOT EXISTS "rootFranchiseId" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_individuals_rootFranchiseId" ON "individuals" ("rootFranchiseId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_individuals_rootFranchiseId"`);
    await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN IF EXISTS "rootFranchiseId"`);
  }
}
