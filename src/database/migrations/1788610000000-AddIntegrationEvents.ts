import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outbox table for card status events pushed to partners (SSC).
 * Additive only: a new table, no existing data touched.
 */
export class AddIntegrationEvents1788610000000 implements MigrationInterface {
  name = 'AddIntegrationEvents1788610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "integration_events" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "eventType" character varying(40) NOT NULL, "cardNumber" character varying(32) NOT NULL, "previousCardNumber" character varying(32), "holderType" character varying(16) NOT NULL, "cardStatus" character varying(16) NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE, "status" character varying(16) NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "lastError" text, "deliveredAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_integration_events_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_integration_events_status_next" ON "integration_events" ("status", "nextAttemptAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_integration_events_status_next"`,
    );
    await queryRunner.query(`DROP TABLE "integration_events"`);
  }
}
