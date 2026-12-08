import type { BillingStatus, StartTrialResponse } from '@domusafe/contracts';
import { recordAudit, withContext, type Database, type Transaction } from '@domusafe/db';
import {
  PLAN_DEFINITIONS,
  effectivePlan,
  planRank,
  trialEndsAt,
  type EffectivePlan,
  type PlanFeature,
  type PlanTier,
} from '@domusafe/plans';
import { ProblemError, classifyDatabaseError } from '../../http/problem.js';
import type { TenantContext } from '../../types.js';
import * as repo from './repository.js';

const account = (accountId: string): { kind: 'account'; accountId: string } => ({
  kind: 'account',
  accountId,
});

function rethrowDatabaseError(error: unknown): never {
  if (error instanceof ProblemError) {
    throw error;
  }
  const failure = classifyDatabaseError(error);
  switch (failure.kind) {
    case 'rls_denied':
      throw new ProblemError('forbidden');
    case 'unique':
      throw new ProblemError('duplicate');
    case 'foreign_key':
      throw new ProblemError('validation_failed', {
        detail: 'A referenced item does not exist in this family',
      });
    case 'check':
      throw new ProblemError('domain_rule_violated', {
        detail: `Constraint ${failure.constraint ?? 'check'} violated`,
      });
    case 'other':
      throw error;
  }
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrowDatabaseError(error);
  }
}

function planView(plan: EffectivePlan): BillingStatus['effectivePlan'] {
  return {
    tier: plan.tier,
    source: plan.source,
    trialEndsAt: plan.trialEndsAt?.toISOString() ?? null,
    watermark: PLAN_DEFINITIONS[plan.tier].watermark,
  };
}

function featuresOf(tier: PlanTier): PlanFeature[] {
  return [...PLAN_DEFINITIONS[tier].features].sort();
}

function limitsOf(tier: PlanTier): BillingStatus['limits'] {
  const limits = PLAN_DEFINITIONS[tier].limits;
  return {
    houses: limits.houses,
    residents: limits.residents,
    pets: limits.pets,
  };
}

/**
 * Billing use cases: plan status and the one-time Premium trial.
 *
 * Stripe checkout and the customer portal are deferred; the trial works without a payment provider.
 * The module never imports another module's repository.
 */
export interface BillingService {
  /**
   * Reads paid plan, effective plan, usage, features and trial eligibility.
   *
   * Preconditions: the route already required `billing.read`.
   * Postconditions: usage counts only active, unlocked houses, residents and pets.
   * Data contract: no payment-provider secrets; trial dates are RFC 3339 instants.
   *
   * @param tenant - Resolved tenant.
   * @returns Billing status for the family.
   */
  getStatus(tenant: TenantContext): Promise<BillingStatus>;

  /**
   * Starts the thirty-day Premium trial for the caller on this family.
   *
   * Preconditions: the caller is the family owner (`billing.manage`) and has never started a trial.
   * Postconditions: one `premium_trials` row for the account; effective plan is Premium until `endsAt`.
   * Data contract: response matches phase 3 §6.4.
   *
   * @param tenant - Resolved tenant (owner).
   * @returns The started trial window.
   */
  startTrial(tenant: TenantContext): Promise<StartTrialResponse>;
}

/**
 * Builds the billing service.
 *
 * @param db - Database bound to the `domusafe_app` pool.
 * @param now - Clock, injectable for tests.
 * @returns The service.
 */
export function createBillingService(db: Database, now: () => Date = () => new Date()): BillingService {
  async function statusInTx(tx: Transaction, tenant: TenantContext): Promise<BillingStatus> {
    const family = await repo.findFamily(tx, tenant.familyId);
    if (family === null) {
      throw new ProblemError('not_found');
    }
    const ownerTrial = await repo.findOwnerTrialOnFamily(tx, family.id, family.ownerAccountId);
    const plan = effectivePlan(family.plan, ownerTrial, now());
    const callerTrial = await repo.findTrialByAccount(tx, tenant.accountId);
    const instant = now();
    const trial =
      callerTrial === null
        ? null
        : {
            familyId: callerTrial.familyId,
            startedAt: callerTrial.startedAt.toISOString(),
            endsAt: callerTrial.endsAt.toISOString(),
            activeOnThisFamily:
              callerTrial.familyId === tenant.familyId &&
              callerTrial.startedAt <= instant &&
              instant < callerTrial.endsAt,
          };
    const canStartTrial =
      tenant.isOwner && callerTrial === null && planRank(family.plan) < planRank('premium');
    const [housesUsage, residentsUsage, petsUsage] = await Promise.all([
      repo.countActiveHouses(tx, tenant.familyId),
      repo.countActiveResidents(tx, tenant.familyId),
      repo.countActivePets(tx, tenant.familyId),
    ]);
    return {
      familyId: tenant.familyId,
      paidPlan: family.plan,
      planSource: family.planSource,
      effectivePlan: planView(plan),
      trial,
      canStartTrial,
      limits: limitsOf(plan.tier),
      usage: {
        houses: housesUsage,
        residents: residentsUsage,
        pets: petsUsage,
      },
      features: featuresOf(plan.tier),
    };
  }

  return {
    async getStatus(tenant) {
      return guarded(() =>
        withContext(db, { principal: account(tenant.accountId), familyId: tenant.familyId }, (tx) =>
          statusInTx(tx, tenant),
        ),
      );
    },

    async startTrial(tenant) {
      return guarded(() =>
        withContext(db, { principal: account(tenant.accountId), familyId: tenant.familyId }, async (tx) => {
          if (!tenant.isOwner) {
            throw new ProblemError('forbidden');
          }
          const family = await repo.lockFamily(tx, tenant.familyId);
          if (family === null) {
            throw new ProblemError('not_found');
          }
          if (family.ownerAccountId !== tenant.accountId) {
            throw new ProblemError('forbidden');
          }
          if (planRank(family.plan) >= planRank('premium')) {
            throw new ProblemError('domain_rule_violated', {
              detail: 'The family already has Premium',
            });
          }
          const existing = await repo.findTrialByAccount(tx, tenant.accountId);
          if (existing !== null) {
            throw new ProblemError('duplicate');
          }
          const startedAt = now();
          const endsAt = trialEndsAt(startedAt);
          const row = await repo.insertTrial(tx, {
            accountId: tenant.accountId,
            familyId: tenant.familyId,
            startedAt,
            endsAt,
          });
          await recordAudit(tx, {
            familyId: tenant.familyId,
            actor: { kind: 'account', id: tenant.accountId },
            action: 'billing.trial.started',
            resourceType: 'premium_trials',
            resourceId: tenant.accountId,
            outcome: 'success',
            metadata: {
              startedAt: row.startedAt.toISOString(),
              endsAt: row.endsAt.toISOString(),
            },
          });
          return {
            familyId: tenant.familyId,
            startedAt: row.startedAt.toISOString(),
            endsAt: row.endsAt.toISOString(),
            effectivePlan: 'premium' as const,
          };
        }),
      );
    },
  };
}
