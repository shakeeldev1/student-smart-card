import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Optional takaful plan. A registration with planOptIn = false is a membership
 * only: no plan variant, no fee, no commission, not part of the guardian plan
 * budget, not shown to EFU. Existing rows default to true, so they are unchanged.
 */
export class AddPlanOptIn1788600000000 implements MigrationInterface {
  name = 'AddPlanOptIn1788600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['students', 'individuals', 'employees']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "planOptIn" boolean NOT NULL DEFAULT true`,
      );
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_${table}_planOptIn" ON "${table}" ("planOptIn")`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['students', 'individuals', 'employees']) {
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_${table}_planOptIn"`);
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN IF EXISTS "planOptIn"`,
      );
    }
  }
}
