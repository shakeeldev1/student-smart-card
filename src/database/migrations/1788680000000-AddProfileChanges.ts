import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the profile audit trail (profile_change_logs) and the holder change requests
 * (profile_change_requests). Both are new tables; nothing existing is altered.
 */
export class AddProfileChanges1788680000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "profile_change_logs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "entityType" varchar(16) NOT NULL,
        "entityId" uuid NOT NULL,
        "actorUserId" uuid NULL,
        "actorRole" varchar(32) NULL,
        "action" varchar(32) NOT NULL,
        "changes" jsonb NOT NULL,
        "note" text NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profile_change_logs" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_profile_change_logs_entity" ON "profile_change_logs" ("entityType", "entityId", "createdAt")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "profile_change_requests" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "entityType" varchar(16) NOT NULL,
        "entityId" uuid NOT NULL,
        "requestedByUserId" uuid NOT NULL,
        "proposed" jsonb NOT NULL,
        "holderNote" text NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "reviewedByUserId" uuid NULL,
        "reviewedAt" timestamptz NULL,
        "reviewNote" text NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profile_change_requests" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_profile_change_requests_entity" ON "profile_change_requests" ("entityType", "entityId", "status")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_profile_change_requests_entity"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "profile_change_requests"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_profile_change_logs_entity"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "profile_change_logs"`);
  }
}
