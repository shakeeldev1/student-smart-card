/** Holder blood group, shown on the card and kept on every person's record. */
export enum BloodGroup {
  A_POSITIVE = 'A+',
  A_NEGATIVE = 'A-',
  B_POSITIVE = 'B+',
  B_NEGATIVE = 'B-',
  AB_POSITIVE = 'AB+',
  AB_NEGATIVE = 'AB-',
  O_POSITIVE = 'O+',
  O_NEGATIVE = 'O-',
  NOT_CONFIRMED = 'not_confirmed',
}

export const BLOOD_GROUP_VALUES: string[] = Object.values(BloodGroup);
