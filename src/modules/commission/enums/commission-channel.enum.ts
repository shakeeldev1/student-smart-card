/**
 * The three channels that earn a per-registration commission. Stored as a plain
 * string on commission rows (no PG enum) so adding a channel later needs no
 * enum migration.
 */
export enum CommissionChannel {
  FRANCHISE = 'franchise', // area-manager franchise → individual registrations
  SCHOOL = 'school', // institution → student registrations
  CORPORATE = 'corporate', // company → employee registrations
  AREA = 'area', // district area-manager override on students/employees in their area
}

export const COMMISSION_CHANNELS: CommissionChannel[] = [
  CommissionChannel.FRANCHISE,
  CommissionChannel.SCHOOL,
  CommissionChannel.CORPORATE,
  CommissionChannel.AREA,
];

/**
 * Rate keys used to look up a commission amount (flat default + per-variant
 * override). The area override pays a district manager a separate amount for
 * school students vs corporate employees, so it has two keys.
 */
export const RATE_KEYS = [
  'franchise',
  'school',
  'corporate',
  'area_student',
  'area_employee',
] as const;
export type RateKey = (typeof RATE_KEYS)[number];
