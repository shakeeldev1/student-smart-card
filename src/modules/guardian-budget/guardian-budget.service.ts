import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

/** Total plan variants one guardian (by CNIC) may hold across all registrations. */
export const GUARDIAN_VARIANT_BUDGET = 10;

export interface GuardianOrderRow {
  id: string;
  guardianCnic?: string | null;
  guardianOrder?: number | null;
}

@Injectable()
export class GuardianBudgetService {
  constructor(private readonly dataSource: DataSource) {}

  /** Sum of variants already used under a guardian CNIC, ignoring rejected rows. */
  async usedVariants(
    manager: EntityManager,
    guardianCnic: string,
    excludeId: string | null = null,
  ): Promise<number> {
    const rows = await manager.query(
      `SELECT COALESCE(SUM(v), 0) AS used FROM (
         SELECT "productVariant" AS v FROM students
           WHERE "guardianCnic" = $1 AND status <> 'rejected' AND "planOptIn" = true AND ($2::uuid IS NULL OR id <> $2::uuid)
         UNION ALL
         SELECT "productVariant" AS v FROM individuals
           WHERE "guardianCnic" = $1 AND status <> 'rejected' AND "planOptIn" = true AND ($2::uuid IS NULL OR id <> $2::uuid)
         UNION ALL
         SELECT "productVariant" AS v FROM employees
           WHERE "guardianCnic" = $1 AND status <> 'rejected' AND "planOptIn" = true AND ($2::uuid IS NULL OR id <> $2::uuid)
       ) t`,
      [guardianCnic, excludeId],
    );
    return Number(rows[0]?.used ?? 0);
  }

  /** Remaining variants for a guardian CNIC (used by the registration forms). */
  async summary(guardianCnic: string) {
    const used = await this.usedVariants(this.dataSource.manager, guardianCnic);
    return {
      max: GUARDIAN_VARIANT_BUDGET,
      used,
      remaining: Math.max(0, GUARDIAN_VARIANT_BUDGET - used),
    };
  }

  /**
   * Runs `work` only if `variant` still fits the guardian's budget. The check and
   * the write share one transaction, guarded by a per-guardian advisory lock, so
   * two simultaneous registrations under the same guardian cannot both pass.
   */
  async withinBudget<T>(
    guardianCnic: string,
    variant: number,
    excludeId: string | null,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `guardian:${guardianCnic}`,
      ]);
      const used = await this.usedVariants(manager, guardianCnic, excludeId);
      const remaining = GUARDIAN_VARIANT_BUDGET - used;
      if (variant > remaining) {
        throw new BadRequestException(
          remaining <= 0
            ? `This guardian CNIC has already used all ${GUARDIAN_VARIANT_BUDGET} plan variants. No further registrations can be added under it.`
            : `This guardian CNIC has ${remaining} plan variant${remaining === 1 ? '' : 's'} left. Choose a variant of ${remaining} or lower.`,
        );
      }
      return work(manager);
    });
  }

  /**
   * Sets `guardianOrder` on each row: 1 for the first active registration under
   * that guardian CNIC, 2 for the second, and so on. Null when no CNIC is set or
   * the row itself is rejected.
   */
  async annotateOrder<T extends GuardianOrderRow>(rows: T[]): Promise<T[]> {
    const cnics = [...new Set(rows.map((r) => r.guardianCnic).filter((c): c is string => Boolean(c)))];
    if (cnics.length === 0) return rows;

    const all: Array<{ cnic: string; id: string; createdAt: Date | string }> = await this.dataSource.query(
      `SELECT "guardianCnic" AS cnic, id, "createdAt" AS "createdAt" FROM students
         WHERE "guardianCnic" = ANY($1) AND status <> 'rejected'
       UNION ALL
       SELECT "guardianCnic" AS cnic, id, "createdAt" AS "createdAt" FROM individuals
         WHERE "guardianCnic" = ANY($1) AND status <> 'rejected'
       UNION ALL
       SELECT "guardianCnic" AS cnic, id, "createdAt" AS "createdAt" FROM employees
         WHERE "guardianCnic" = ANY($1) AND status <> 'rejected'`,
      [cnics],
    );

    const orderById = new Map<string, number>();
    const grouped = new Map<string, Array<{ id: string; time: number }>>();
    for (const row of all) {
      const list = grouped.get(row.cnic) ?? [];
      list.push({ id: row.id, time: new Date(row.createdAt).getTime() });
      grouped.set(row.cnic, list);
    }
    for (const list of grouped.values()) {
      list.sort((a, b) => a.time - b.time);
      list.forEach((item, index) => orderById.set(item.id, index + 1));
    }

    for (const row of rows) {
      row.guardianOrder = row.guardianCnic ? (orderById.get(row.id) ?? null) : null;
    }
    return rows;
  }
}
