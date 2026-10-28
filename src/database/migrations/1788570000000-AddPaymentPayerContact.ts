import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Snapshot who should receive payment emails. Stored on each payment at
 * submission so status updates (confirmed / rejected) reach the same person.
 */
export class AddPaymentPayerContact1788570000000 implements MigrationInterface {
  name = 'AddPaymentPayerContact1788570000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "payerEmail" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "payerName" character varying`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."payerEmail" IS 'Email that receives payment notifications for this row (snapshot at submission)'`,
    );
    await queryRunner.query(
      `COMMENT ON COLUMN "payments"."payerName" IS 'Name used in payment notifications for this row (snapshot at submission)'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "payerName"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN IF EXISTS "payerEmail"`);
  }
}
