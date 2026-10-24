/**
 * Commission channels. Stored as a plain string on commission rows (no PG enum)
 * so adding a channel later needs no enum migration.
 */
export enum CommissionChannel {
  FRANCHISE = 'franchise', // area-manager franchise → individual registrations
  SCHOOL = 'school', // institution → student registrations
  CORPORATE = 'corporate', // company → employee registrations
  AREA = 'area', // district area-manager override on students/employees in their area
  REFERRAL_INDIVIDUAL = 'referral_individual', // individual referrer earning on referred registrations
  REFERRAL_DISTRICT = 'referral_district', // district manager earning on referrals from individuals
  REFERRAL_STUDENT = 'referral_student', // student referrer earning on referred registrations
}

export const COMMISSION_CHANNELS: CommissionChannel[] = [
  CommissionChannel.FRANCHISE,
  CommissionChannel.SCHOOL,
  CommissionChannel.CORPORATE,
  CommissionChannel.AREA,
  CommissionChannel.REFERRAL_INDIVIDUAL,
  CommissionChannel.REFERRAL_DISTRICT,
  CommissionChannel.REFERRAL_STUDENT,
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
  'referral_individual',
  'referral_district',
  'referral_student',
] as const;
export type RateKey = (typeof RATE_KEYS)[number];
