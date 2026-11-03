import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Guardian CNIC for individuals and employees (students already have one), plus
 * indexes so the per-guardian plan-variant budget stays fast. Columns are
 * nullable so existing rows are unchanged; the forms require the CNIC for new
 * registrations.
 */
export class AddGuardianCnicBudget1788590000000 implements MigrationInterface {
  name = 'AddGuardianCnicBudget1788590000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "individuals" ADD COLUMN IF NOT EXISTS "guardianCnic" varchar(13)`,
    );
    await queryRunner.query(
      `ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "guardianCnic" varchar(13)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_individuals_guardianCnic" ON "individuals" ("guardianCnic")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_employees_guardianCnic" ON "employees" ("guardianCnic")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_students_guardianCnic" ON "students" ("guardianCnic")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_students_guardianCnic"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_employees_guardianCnic"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_individuals_guardianCnic"`);
    await queryRunner.query(`ALTER TABLE "employees" DROP COLUMN IF EXISTS "guardianCnic"`);
    await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN IF EXISTS "guardianCnic"`);
  }
}
