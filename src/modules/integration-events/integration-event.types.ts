import type { CardStatus } from '../cards/enums/card-status.enum';

/** Which kind of card a status change belongs to. */
export type CardHolderKind = 'student' | 'individual' | 'employee';

export interface CardStatusChange {
  holderType: CardHolderKind;
  cardNumber: string;
  /** The status before the change, or null for a card that did not exist yet. */
  previousStatus: CardStatus | null;
  status: CardStatus;
  expiresAt: Date | null;
}

/**
 * The fields that are signed, in this order, joined with "|". The partner
 * rebuilds the same string from the request and headers to verify the signature.
 * Keep this in step with SSC's card event verification (see EXTERNAL_INTEGRATION_SPEC.md).
 */
export function canonicalEventString(input: {
  timestamp: string;
  eventId: string;
  eventType: string;
  cardNumber: string;
  previousCardNumber: string | null;
  holderType: string;
  cardStatus: string;
  expiresAt: Date | null;
}): string {
  return [
    input.timestamp,
    input.eventId,
    input.eventType,
    input.cardNumber,
    input.previousCardNumber ?? '',
    input.holderType,
    input.cardStatus,
    input.expiresAt ? input.expiresAt.toISOString() : '',
  ].join('|');
}
