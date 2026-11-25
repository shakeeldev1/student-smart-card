export enum CommissionBeneficiaryType {
  SCHOOL = 'school',
  FRANCHISE = 'franchise',
}

export enum CommissionEventType {
  ACCRUED = 'commission.accrued',
  REVERSED = 'commission.reversed',
}

export enum EcommerceSourceType {
  PARTNER_TRANSACTION = 'partner_transaction',
  ORDER_ITEM = 'order_item',
}

export enum EcommercePayoutStatus {
  REQUESTED = 'requested',
  APPROVED = 'approved',
  PAID = 'paid',
  REJECTED = 'rejected',
}

/** Delivery state of the paid notice sent to SSC after a payout is marked paid (design 16.3). */
export enum PaidNoticeStatus {
  NONE = 'none',
  PENDING = 'pending',
  /** Claimed by one sender; a crash while sending leaves it here for manual review. */
  SENDING = 'sending',
  SENT = 'sent',
}
