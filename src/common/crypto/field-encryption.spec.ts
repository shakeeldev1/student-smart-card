import {
  decryptField,
  encryptField,
  isEncrypted,
} from './field-encryption';

// A deterministic 32-byte test key (64 hex chars).
const TEST_KEY = 'a'.repeat(64);

describe('field-encryption', () => {
  const original = process.env.PAYOUT_ENCRYPTION_KEY;
  beforeAll(() => {
    process.env.PAYOUT_ENCRYPTION_KEY = TEST_KEY;
  });
  afterAll(() => {
    process.env.PAYOUT_ENCRYPTION_KEY = original;
  });

  it('round-trips a value through encrypt/decrypt', () => {
    const plain = 'PK36SCBL0000001123456702';
    const enc = encryptField(plain);
    expect(enc).not.toBeNull();
    expect(enc).not.toContain(plain); // ciphertext does not leak the number
    expect(isEncrypted(enc)).toBe(true);
    expect(decryptField(enc)).toBe(plain);
  });

  it('produces a different ciphertext each time (random IV)', () => {
    const a = encryptField('1234567890');
    const b = encryptField('1234567890');
    expect(a).not.toEqual(b);
    expect(decryptField(a)).toBe('1234567890');
    expect(decryptField(b)).toBe('1234567890');
  });

  it('passes legacy plaintext through unchanged (backward compatible)', () => {
    expect(decryptField('0001234567')).toBe('0001234567');
    expect(isEncrypted('0001234567')).toBe(false);
  });

  it('handles null and empty values', () => {
    expect(encryptField(null)).toBeNull();
    expect(encryptField(undefined)).toBeNull();
    expect(encryptField('')).toBe('');
    expect(decryptField(null)).toBeNull();
  });

  it('never double-wraps an already-encrypted value', () => {
    const once = encryptField('999');
    const twice = encryptField(once);
    expect(twice).toBe(once);
    expect(decryptField(twice)).toBe('999');
  });

  it('detects tampering (GCM auth tag)', () => {
    const enc = encryptField('555')!;
    // Flip a character in the ciphertext segment.
    const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'B' : 'A') + '=';
    expect(() => decryptField(tampered)).toThrow();
  });

  it('refuses to encrypt without a configured key', () => {
    process.env.PAYOUT_ENCRYPTION_KEY = '';
    expect(() => encryptField('123')).toThrow(/not configured/);
    process.env.PAYOUT_ENCRYPTION_KEY = TEST_KEY;
  });

  it('rejects a 64-char key that is not valid hex', () => {
    process.env.PAYOUT_ENCRYPTION_KEY = 'z'.repeat(64); // 64 chars, not hex
    expect(() => encryptField('123')).toThrow(/64 hexadecimal/);
    process.env.PAYOUT_ENCRYPTION_KEY = TEST_KEY;
  });

  it('tolerates surrounding whitespace on the key', () => {
    process.env.PAYOUT_ENCRYPTION_KEY = `  ${TEST_KEY}\n`;
    const enc = encryptField('42');
    expect(decryptField(enc)).toBe('42');
    process.env.PAYOUT_ENCRYPTION_KEY = TEST_KEY;
  });
});
