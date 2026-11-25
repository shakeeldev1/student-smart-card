import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Purchase commission for schools and franchises (commission design 16.4).
 *
 * - ecommerce_payout_requests: a school's or franchise's request to be paid its purchase
 *   commission, with the paid-notice state for SSC inline (no separate pending table).
 * - ecommerce_commission_lines: one append-only line per SSC commission event. Unique on
 *   event_id, so a redelivered event is stored once.
 *
 * Registration payouts (commission_payout_requests) are unchanged.
 */
export class AddEcommerceCommission1788640000000 implements MigrationInterface {
  name = 'AddEcommerceCommission1788640000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "ecommerce_payout_requests" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "beneficiary_type" varchar(16) NOT NULL,
        "beneficiary_id" varchar(64) NOT NULL,
        "amount" numeric(12,2) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'requested',
        "requested_by_user_id" uuid NOT NULL,
        "requested_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "decided_by_user_id" uuid,
        "decided_at" TIMESTAMPTZ,
        "reference" varchar(100),
        "proof_url" varchar(500),
        "rejection_reason" varchar(500),
        "paid_at" TIMESTAMPTZ,
        "notice_status" varchar(16) NOT NULL DEFAULT 'none',
        "notice_attempts" integer NOT NULL DEFAULT 0,
        "notice_error" varchar(500),
        "notice_sent_at" TIMESTAMPTZ,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ecommerce_payout_requests" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ecommerce_payout_requests_beneficiary" ON "ecommerce_payout_requests" ("beneficiary_type")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ecommerce_payout_requests_status" ON "ecommerce_payout_requests" ("status")`,
    );

    await queryRunner.query(`
      CREATE TABLE "ecommerce_commission_lines" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "event_id" varchar(64) NOT NULL,
        "line_id" varchar(64) NOT NULL,
        "beneficiary_type" varchar(16) NOT NULL,
        "beneficiary_id" varchar(64) NOT NULL,
        "source_type" varchar(32) NOT NULL,
        "source_ref" varchar(64) NOT NULL,
        "buyer_holder_id" varchar(64),
        "subject_name" varchar(255) NOT NULL,
        "base_amount" numeric(12,2) NOT NULL,
        "amount" numeric(12,2) NOT NULL,
        "event_type" varchar(32) NOT NULL,
        "occurred_at" TIMESTAMPTZ NOT NULL,
        "received_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "payout_request_id" uuid,
        CONSTRAINT "PK_ecommerce_commission_lines" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ecommerce_commission_lines_payout_request" FOREIGN KEY ("payout_request_id")
          REFERENCES "ecommerce_payout_requests"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_ecommerce_commission_lines_event_id" ON "ecommerce_commission_lines" ("event_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ecommerce_commission_lines_line_id" ON "ecommerce_commission_lines" ("line_id")`,
    );
    // One stored event per SSC ledger line and event type: a second event for the same line
    // (for example a re-sent accrual with a new eventId) is rejected instead of counted twice.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_ecommerce_commission_lines_line_event" ON "ecommerce_commission_lines" ("line_id", "event_type")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ecommerce_commission_lines_beneficiary" ON "ecommerce_commission_lines" ("beneficiary_type", "beneficiary_id", "payout_request_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_ecommerce_commission_lines_line_event"`);
    await queryRunner.query(`DROP TABLE "ecommerce_commission_lines"`);
    await queryRunner.query(`DROP TABLE "ecommerce_payout_requests"`);
  }
}
