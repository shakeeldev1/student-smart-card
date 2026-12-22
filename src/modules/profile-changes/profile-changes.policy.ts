/**
 * Who may change which profile fields, and how changes are described. Pure
 * functions and constants only, so the rules are easy to test and easy to read.
 *
 * Split (agreed for the platform):
 * - The holder changes contact details directly.
 * - The holder asks for identity or coverage fields and a photo change; an admin approves.
 * - A school (students) or company (employees) changes its people's details directly. Every
 *   change is logged and the holder is emailed.
 * - Card number, status and expiry are changed by an admin only.
 */

export type ProfileEntityType = 'student' | 'individual' | 'employee';

export type FieldChange = { from: unknown; to: unknown };
export type ChangeSet = Record<string, FieldChange>;

/** Fields a holder may change directly. Every change is logged. */
export const HOLDER_DIRECT_FIELDS: Record<ProfileEntityType, readonly string[]> = {
  student: [
    'contactNumber',
    'guardianMobile',
    'guardianEmail',
    'guardianAddress',
    'guardianCity',
    'bloodGroup',
  ],
  individual: ['contactNumber', 'email', 'address', 'city'],
  employee: ['contactNumber', 'email'],
};

/** Identity and coverage fields. A holder asks for these; an admin approves. */
export const HOLDER_REQUEST_FIELDS: Record<ProfileEntityType, readonly string[]> = {
  student: ['fullName', 'fatherName', 'motherName', 'dateOfBirth', 'gender', 'bFormNumber'],
  individual: [
    'fullName',
    'fatherName',
    'dateOfBirth',
    'gender',
    'bloodGroup',
    'province',
    'region',
    'district',
    'tehsil',
    'nomineeName',
    'nomineeRelationship',
    'nomineeCnic',
    'nomineeMobile',
    'nomineeEmail',
    'nomineeAddress',
    'nomineeCity',
  ],
  employee: [
    'fullName',
    'fatherOrHusbandName',
    'dateOfBirth',
    'gender',
    'bloodGroup',
    'cnicNumber',
    'province',
    'region',
    'district',
    'tehsil',
    'nomineeName',
    'nomineeRelationship',
    'nomineeCnic',
    'nomineeMobile',
  ],
};

/** Photo fields carried by a photo change request. */
export const PHOTO_FIELDS = ['photoUrl', 'photoPublicId'] as const;

/** Keys that exist only to clean up the old upload; never shown as a change. */
const NON_DIFF_KEYS = new Set<string>(['photoPublicId']);

/**
 * A plain view of an entity for diffing. Class instances are not assignable to
 * `Record<string, unknown>` without this cast; the values themselves are not copied.
 */
export function asRecord(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

/** A readable label for a field key, e.g. `contactNumber` -> `Contact number`. */
export function fieldLabel(key: string): string {
  const spaced = key.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Only the keys that were actually sent (not undefined). */
export function pickDefined(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * The fields among `keys` that are present in `after` and differ from `before`.
 * Null and missing count as the same value, so an unchanged field is never reported.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: readonly string[],
): ChangeSet {
  const changes: ChangeSet = {};
  for (const key of keys) {
    if (NON_DIFF_KEYS.has(key) || after[key] === undefined) continue;
    if (!sameValue(before[key], after[key])) {
      changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
    }
  }
  return changes;
}

/** Keys in `dto` that differ from the current record and are not in `allowed`. */
export function blockedChanges(
  current: Record<string, unknown>,
  dto: Record<string, unknown>,
  allowed: readonly string[],
): string[] {
  return Object.keys(dto).filter(
    (key) =>
      dto[key] !== undefined &&
      !allowed.includes(key) &&
      !sameValue(current[key], dto[key]),
  );
}

/** Names of changed fields for a notification, e.g. `Contact number, Email`. */
export function describeChangedFields(changes: ChangeSet): string {
  return Object.keys(changes).map(fieldLabel).join(', ');
}
