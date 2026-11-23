import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the holder's blood group to students, individuals and employees.
 * Additive only: existing rows get 'not_confirmed', so no data is lost or rewritten.
 */
export class AddBloodGroup1788620000000 implements MigrationInterface {
  name = 'AddBloodGroup1788620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['students', 'individuals', 'employees']) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD "blood_group" character varying(16) NOT NULL DEFAULT 'not_confirmed'`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['students', 'individuals', 'employees']) {
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN "blood_group"`);
    }
  }
}
