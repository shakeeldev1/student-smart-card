import { Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { User } from '../users/entities/user.entity';

/**
 * Runs one notification send. A failed email is logged and never thrown, so it
 * cannot break the review, approval or payment action that triggered it.
 */
export async function notifySafely(
  logger: Logger,
  label: string,
  send: () => Promise<void>,
): Promise<void> {
  try {
    await send();
  } catch (error) {
    logger.error(`${label} email failed: ${(error as Error).message}`);
  }
}

/**
 * Email to notify an applicant: the contact email on the record, otherwise the
 * email of the linked login account. Null when neither exists.
 */
export async function resolveContactEmail(
  manager: EntityManager,
  contactEmail: string | null | undefined,
  userId: string | null | undefined,
): Promise<string | null> {
  if (contactEmail) return contactEmail;
  if (!userId) return null;
  const user = await manager.findOne(User, {
    where: { id: userId },
    select: { email: true },
  });
  return user?.email ?? null;
}
