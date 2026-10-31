import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Country-level franchise: a single area manager that covers all of Pakistan and
 * therefore has no province. Only relaxes NOT NULL on area_managers.province;
 * existing rows are unchanged.
 */
export class AddCountryAreaLevel1788580000000 implements MigrationInterface {
  name = 'AddCountryAreaLevel1788580000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "area_managers" ALTER COLUMN "province" DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "area_managers" ALTER COLUMN "province" SET NOT NULL`,
    );
  }
}
