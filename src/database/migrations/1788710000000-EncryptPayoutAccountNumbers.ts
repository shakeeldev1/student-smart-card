import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  encryptField,
  isEncrypted,
} from '../../common/crypto/field-encryption';

/**
 * Encrypts any existing PLAINTEXT bank account numbers on commission payout
 * requests. New rows are already encrypted by the column transformer; this
 * back-fills rows created before encryption was added.
 *
 * Runs in Node (not raw SQL) because the AES-256-GCM key lives in
 * PAYOUT_ENCRYPTION_KEY — the same key the app uses. It must be set in the
 * environment when this migration runs, or encryptField throws (fail-closed).
 *
 * Idempotent: already-encrypted rows (enc:v1: prefix) are skipped, so re-running
 * is safe. Irreversible by design — down() does not restore plaintext.
 */
export class EncryptPayoutAccountNumbers1788710000000
  implements MigrationInterface
{
  async up(queryRunner: QueryRunner): Promise<void> {
    const rows: Array<{ id: string; accountNumber: string | null }> =
      await queryRunner.query(
        `SELECT "id", "accountNumber" FROM "commission_payout_requests"`,
      );

    let updated = 0;
    for (const row of rows) {
      if (!row.accountNumber || isEncrypted(row.accountNumber)) continue;
      const ciphertext = encryptField(row.accountNumber);
      await queryRunner.query(
        `UPDATE "commission_payout_requests" SET "accountNumber" = $1 WHERE "id" = $2`,
        [ciphertext, row.id],
      );
      updated += 1;
    }
    // eslint-disable-next-line no-console
    console.log(
      `[EncryptPayoutAccountNumbers] encrypted ${updated} of ${rows.length} payout account numbers`,
    );
  }

  async down(): Promise<void> {
    // No-op: decrypting back to plaintext would be a security regression, and
    // the encrypted values remain readable by the app, so nothing is lost.
  }
}
