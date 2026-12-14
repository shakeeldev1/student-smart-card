import { Repository } from 'typeorm';
import { Payment } from '../../modules/payments/entities/payment.entity';
import { PaymentStatus } from '../../modules/payments/enums/payment-status.enum';

/** The payment column that links a payment to its registration. */
export type PaymentOwnerColumn = 'studentId' | 'individualId' | 'employeeId';

/** A registration row with `paymentConfirmed`: true/false for membership-only, null for plan holders. */
export type WithPaymentStatus<T> = T & { paymentConfirmed: boolean | null };

/** Ids (from `ids`) that have a confirmed payment in the given column. */
export async function confirmedPaymentOwnerIds(
  paymentsRepository: Repository<Payment>,
  column: PaymentOwnerColumn,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await paymentsRepository
    .createQueryBuilder('payment')
    .select(`payment.${column}`, 'id')
    .where(`payment.${column} IN (:...ids)`, { ids })
    .andWhere('payment.status = :status', { status: PaymentStatus.CONFIRMED })
    .getRawMany<{ id: string }>();
  return new Set(rows.map((row) => row.id));
}

/**
 * Adds `paymentConfirmed` to each row. Only membership-only rows need it: their approval waits on
 * the membership fee, so the admin list must show whether that fee is confirmed.
 */
export function withMembershipPaymentStatus<T extends { id: string; planOptIn: boolean }>(
  rows: T[],
  confirmedIds: Set<string>,
): WithPaymentStatus<T>[] {
  return rows.map((row) =>
    Object.assign(row, {
      paymentConfirmed: row.planOptIn === false ? confirmedIds.has(row.id) : null,
    }),
  );
}

/** Loads the confirmed-payment status for a list of registrations and attaches it. */
export async function attachMembershipPaymentStatus<T extends { id: string; planOptIn: boolean }>(
  paymentsRepository: Repository<Payment>,
  column: PaymentOwnerColumn,
  rows: T[],
): Promise<WithPaymentStatus<T>[]> {
  const membershipIds = rows.filter((row) => row.planOptIn === false).map((row) => row.id);
  const confirmedIds = await confirmedPaymentOwnerIds(paymentsRepository, column, membershipIds);
  return withMembershipPaymentStatus(rows, confirmedIds);
}
