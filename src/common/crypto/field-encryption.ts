import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { ValueTransformer } from 'typeorm';

/**
 * Transparent field-level encryption for sensitive columns (currently a
 * partner's bank account number on payout requests). Uses AES-256-GCM, which
 * is authenticated — any tampering with the stored ciphertext is detected on
 * decrypt.
 *
 * Stored format: `enc:v1:<base64 iv>:<base64 authTag>:<base64 ciphertext>`.
 * The version prefix lets us rotate the scheme later and, crucially, lets
 * decrypt pass through legacy PLAINTEXT values unchanged — so existing rows
 * keep working with no data migration, and new rows are encrypted at rest.
 *
 * Key: PAYOUT_ENCRYPTION_KEY env var, 64 hex characters (32 bytes).
 *   Generate with: openssl rand -hex 32
 */
const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // GCM standard nonce length

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function encryptionKey(): Buffer {
  // Trim stray whitespace/newlines that often ride along on a copied .env value.
  const raw = (process.env.PAYOUT_ENCRYPTION_KEY ?? '').trim();
  if (!raw) {
    throw new Error(
      'PAYOUT_ENCRYPTION_KEY is not configured — cannot store bank details securely. ' +
        'Set it to 64 hex characters (generate with: openssl rand -hex 32).',
    );
  }
  if (!HEX_64.test(raw)) {
    // Buffer.from(..., 'hex') silently truncates at the first non-hex char, so a
    // "64 character" key with any letter outside 0-9a-f would fail confusingly.
    const hasNonHex = /[^0-9a-fA-F]/.test(raw);
    throw new Error(
      `PAYOUT_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (0-9, a-f) = 32 bytes. ` +
        `Got ${raw.length} character(s)${hasNonHex ? ', including non-hex characters' : ''}. ` +
        `Generate a valid key with: openssl rand -hex 32`,
    );
  }
  return Buffer.from(raw, 'hex');
}

/** Returns true if a stored value is in our encrypted envelope (not legacy plaintext). */
export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptField(
  plain: string | null | undefined,
): string | null {
  if (plain === null || plain === undefined || plain === '') {
    return plain === undefined ? null : plain ?? null;
  }
  if (isEncrypted(plain)) return plain; // already encrypted — never double-wrap
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(plain), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptField(
  stored: string | null | undefined,
): string | null {
  if (stored === null || stored === undefined) return null;
  if (!isEncrypted(stored)) return stored; // legacy plaintext — pass through
  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted value.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(
    ALGORITHM,
    encryptionKey(),
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

/**
 * TypeORM column transformer: encrypts on write, decrypts on read. Attach to a
 * column with `{ transformer: encryptedColumnTransformer }`.
 */
export const encryptedColumnTransformer: ValueTransformer = {
  to: (value: string | null) => encryptField(value),
  from: (value: string | null) => decryptField(value),
};
