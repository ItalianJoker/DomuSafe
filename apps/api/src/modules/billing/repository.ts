import { and, count, eq, isNull } from 'drizzle-orm';
import { families, houses, pets, premiumTrials, residents, type Transaction } from '@domusafe/db';

/** Family columns needed for billing status. */
export interface FamilyBillingRow {
  readonly id: string;
  readonly plan: (typeof families.$inferSelect)['plan'];
  readonly planSource: (typeof families.$inferSelect)['planSource'];
  readonly ownerAccountId: string;
}

/** Premium trial row. */
export interface TrialRow {
  readonly accountId: string;
  readonly familyId: string;
  readonly startedAt: Date;
  readonly endsAt: Date;
}

/**
 * Locks the family row for the rest of the transaction.
 *
 * @param tx - Transaction with the family context.
 * @param familyId - Family id.
 * @returns The locked row, or `null` when not visible.
 */
export async function lockFamily(tx: Transaction, familyId: string): Promise<FamilyBillingRow | null> {
  const [row] = await tx
    .select({
      id: families.id,
      plan: families.plan,
      planSource: families.planSource,
      ownerAccountId: families.ownerAccountId,
    })
    .from(families)
    .where(eq(families.id, familyId))
    .for('update');
  return row ?? null;
}

/**
 * Reads the family without locking.
 *
 * @param tx - Transaction with the family context.
 * @param familyId - Family id.
 * @returns The row, or `null`.
 */
export async function findFamily(tx: Transaction, familyId: string): Promise<FamilyBillingRow | null> {
  const [row] = await tx
    .select({
      id: families.id,
      plan: families.plan,
      planSource: families.planSource,
      ownerAccountId: families.ownerAccountId,
    })
    .from(families)
    .where(eq(families.id, familyId));
  return row ?? null;
}

/**
 * Reads the Premium trial of an account (at most one row, primary key on `account_id`).
 *
 * @param tx - Transaction with the account principal.
 * @param accountId - Account id.
 * @returns The trial, or `null` when the account has never started one.
 */
export async function findTrialByAccount(tx: Transaction, accountId: string): Promise<TrialRow | null> {
  const [row] = await tx
    .select({
      accountId: premiumTrials.accountId,
      familyId: premiumTrials.familyId,
      startedAt: premiumTrials.startedAt,
      endsAt: premiumTrials.endsAt,
    })
    .from(premiumTrials)
    .where(eq(premiumTrials.accountId, accountId));
  return row ?? null;
}

/**
 * Reads the trial of the family owner applied to this family.
 *
 * @param tx - Transaction with the family context.
 * @param familyId - Family id.
 * @param ownerAccountId - Current owner.
 * @returns The trial window, or `null`.
 */
export async function findOwnerTrialOnFamily(
  tx: Transaction,
  familyId: string,
  ownerAccountId: string,
): Promise<Pick<TrialRow, 'startedAt' | 'endsAt'> | null> {
  const [row] = await tx
    .select({ startedAt: premiumTrials.startedAt, endsAt: premiumTrials.endsAt })
    .from(premiumTrials)
    .where(and(eq(premiumTrials.familyId, familyId), eq(premiumTrials.accountId, ownerAccountId)));
  return row ?? null;
}

/**
 * Inserts the one-time Premium trial for an account on a family.
 *
 * Preconditions: no trial row exists for `accountId`; the caller is the family owner (RLS).
 * Postconditions: `ends_at = started_at + 30 days` is enforced by the database check.
 *
 * @param tx - Transaction with the account principal and family context.
 * @param values - Account, family and window.
 * @returns The inserted row.
 */
export async function insertTrial(
  tx: Transaction,
  values: {
    readonly accountId: string;
    readonly familyId: string;
    readonly startedAt: Date;
    readonly endsAt: Date;
  },
): Promise<TrialRow> {
  const [row] = await tx
    .insert(premiumTrials)
    .values({
      accountId: values.accountId,
      familyId: values.familyId,
      startedAt: values.startedAt,
      endsAt: values.endsAt,
    })
    .returning({
      accountId: premiumTrials.accountId,
      familyId: premiumTrials.familyId,
      startedAt: premiumTrials.startedAt,
      endsAt: premiumTrials.endsAt,
    });
  if (row === undefined) {
    throw new Error('Premium trial insert returned no row');
  }
  return row;
}

/**
 * Counts houses that count against the plan limit.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @returns Number of active, unlocked houses.
 */
export async function countActiveHouses(tx: Transaction, familyId: string): Promise<number> {
  const [row] = await tx
    .select({ value: count() })
    .from(houses)
    .where(and(eq(houses.familyId, familyId), isNull(houses.deletedAt), isNull(houses.planLockedAt)));
  return row?.value ?? 0;
}

/**
 * Counts residents that count against the plan limit.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @returns Number of active, unlocked residents.
 */
export async function countActiveResidents(tx: Transaction, familyId: string): Promise<number> {
  const [row] = await tx
    .select({ value: count() })
    .from(residents)
    .where(
      and(eq(residents.familyId, familyId), isNull(residents.deletedAt), isNull(residents.planLockedAt)),
    );
  return row?.value ?? 0;
}

/**
 * Counts pets that count against the plan limit.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @returns Number of active, unlocked pets.
 */
export async function countActivePets(tx: Transaction, familyId: string): Promise<number> {
  const [row] = await tx
    .select({ value: count() })
    .from(pets)
    .where(and(eq(pets.familyId, familyId), isNull(pets.deletedAt), isNull(pets.planLockedAt)));
  return row?.value ?? 0;
}
