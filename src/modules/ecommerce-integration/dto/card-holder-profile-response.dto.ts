import { CardStatus } from '../../cards/enums/card-status.enum';
import { Gender } from '../../students/enums/gender.enum';

export type CardHolderType = 'student' | 'individual' | 'employee';

/**
 * Response shape for GET /integrations/ecommerce/cards/:cardNumber/profile.
 * Consumed by the e-commerce platform (SSC) to sync a local account when a
 * holder activates their card there. See EXTERNAL_INTEGRATION_SPEC.md in
 * this repo for the full contract this implements.
 *
 * Fields after `issuedAt` were added later; consumers must treat them as
 * optional. School-only fields are always null for individual holders.
 */
export class CardHolderProfileResponseDto {
  cardNumber: string;
  /**
   * Stable ID of the holder's record in the card system (student, individual or
   * employee). Unlike the card number, it does not change on a reissue or a
   * golden-number assignment. Added 2026-11-18.
   */
  holderId: string;
  /** Administrative area of the holder, for targeting offers. Added 2026-11-18. */
  province?: string | null;
  district?: string | null;
  cardStatus: CardStatus;
  holderType: CardHolderType;
  fullName: string;
  email: string | null;
  contactNumber: string | null;
  dateOfBirth: string;
  gender: Gender;
  photoUrl: string | null;
  institutionName: string | null;
  className: string | null;
  issuedAt: Date;
  expiresAt: Date | null;
  /** True only when the student belongs to a registered partner institution. */
  institutionVerified: boolean;
  institutionLogoUrl: string | null;
  sectionName: string | null;
  rollNumber: string | null;
  /** EFU takaful product variant (1–10), or null if unset. */
  productVariant: number | null;
  /** Derived coverage in PKR (variant × 100,000), or null if no variant. */
  coverageAmount: number | null;
  /** True for a membership-only card (no takaful plan). Store discounts are managed separately. */
  membership: boolean;

  // --- Extended cardholder details (added later; consumers must treat all as
  // optional). These let the e-commerce platform render the full physical card
  // face identically to this system. School-only fields are null for
  // individuals and vice-versa.
  /** Father's name (both holder types). */
  fatherName: string | null;
  /** Student B-Form number (school-linked students only). */
  bFormNumber: string | null;
  /** CNIC number (individual holders only). */
  cnicNumber: string | null;
  /** Holder's address line — guardian's address for students, own for individuals. */
  address: string | null;
  /** Holder's city — guardian's city for students, own for individuals. */
  city: string | null;
  // Emergency contact: guardian (students) / nominee (individuals).
  guardianName: string | null;
  /** Raw relationship enum value, e.g. "father" | "mother" | "legal_guardian". */
  guardianRelationship: string | null;
  guardianMobile: string | null;
  nomineeName: string | null;
  /** Raw relationship enum value, e.g. "spouse" | "parent" | "sibling" | "child" | "other". */
  nomineeRelationship: string | null;
  nomineeMobile: string | null;
  // Issuing institution contact (school-linked students only), for the
  // "If found, please return to" footer.
  institutionAddress: string | null;
  institutionCity: string | null;
  institutionContact: string | null;

  // --- Attribution (added 2026-11-24, additive). Consumers must treat them as optional.
  /** The holder's school id. Students only; null for individuals and employees. */
  institutionId: string | null;
  /**
   * The holder's franchise (district) for commission attribution: a student's school
   * franchise, an individual's root franchise, null for employees.
   */
  franchiseId: string | null;

  // --- Employee cards only (added 2026-11-18; null for student and individual holders).
  /** Employer's name, for corporate (employee) cards. */
  companyName?: string | null;
  /** Employee ID printed on the corporate card. */
  employeeCode?: string | null;
  /** Employee's job title (employee cards only). Added 2026-12-25. */
  designation?: string | null;
  /** Employee's department (employee cards only). Added 2026-12-25. */
  department?: string | null;
  /** Employee's branch/office location (employee cards only). Added 2026-12-25. */
  branchLocation?: string | null;
}
