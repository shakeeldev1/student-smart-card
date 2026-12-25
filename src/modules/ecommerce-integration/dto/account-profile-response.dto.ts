/**
 * Identity returned to SSC when it looks up an *account* (not a card) by email,
 * so a holder who already has an account here can be brought over to the store.
 * Read-only and intentionally minimal: no password, no tokens. When the holder
 * has an active card, its number is included so SSC can also pull the full card
 * profile via the existing card endpoint.
 */
export class AccountProfileResponseDto {
  email: string;
  fullName: string;
  holderType: 'student' | 'individual' | 'employee';
  contactNumber: string | null;
  /** One of the standard blood-group values ('A+', …, 'not_confirmed'); null when unknown. */
  bloodGroup: string | null;
  /** The holder's currently-active card number, or null when they have none. */
  activeCardNumber: string | null;
}
