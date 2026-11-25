import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Records whether an admin has decided a school's franchise (Q17/Q18). Approval may only
 * auto-link a school that has never had an admin decision, so an admin's choice to clear the
 * franchise is not overwritten when the school is re-approved. Additive: default false.
 */
export class InstitutionFranchiseDecision1788650000000 implements MigrationInterface {
  name = 'InstitutionFranchiseDecision1788650000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "institutions" ADD "franchise_decided_by_admin" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "institutions" DROP COLUMN "franchise_decided_by_admin"`);
  }
}
