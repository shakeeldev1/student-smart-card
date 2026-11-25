import { ValueTransformer } from 'typeorm';

/** Postgres numeric comes back as a string; the app works in PKR numbers with two decimals. */
export const moneyTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
