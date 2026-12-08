import { PLAN_FEATURES } from '@domusafe/plans';
import { z } from 'zod';
import { instantSchema, uuidSchema } from './common.js';
import { effectivePlanSchema, planTierSchema } from './tenancy.js';

/** How the paid family plan was set. */
export const planSourceSchema = z.enum(['default', 'stripe', 'operator']).meta({ id: 'PlanSource' });
/** How the paid family plan was set. */
export type PlanSource = z.infer<typeof planSourceSchema>;

/** Plan-gated feature name shared with `@domusafe/plans`. */
export const planFeatureSchema = z.enum(PLAN_FEATURES).meta({ id: 'PlanFeature' });

/** Count-limited resources reported by billing status. */
const limitedCountSchema = z.int().min(0).nullable();

/** Premium trial of the caller, when they already started one. */
export const billingTrialSchema = z
  .object({
    familyId: uuidSchema,
    startedAt: instantSchema,
    endsAt: instantSchema,
    /** True when the trial is running and applied to the family of this response. */
    activeOnThisFamily: z.boolean(),
  })
  .strict()
  .meta({ id: 'BillingTrial' });
/** Premium trial of the caller. */
export type BillingTrial = z.infer<typeof billingTrialSchema>;

/**
 * Response of `GET /families/{familyId}/billing`.
 *
 * Paid plan, effective plan (including an active Premium trial), usage against limits, unlocked
 * features, and whether the caller may start the one-time thirty-day trial.
 */
export const billingStatusSchema = z
  .object({
    familyId: uuidSchema,
    paidPlan: planTierSchema,
    planSource: planSourceSchema,
    effectivePlan: effectivePlanSchema,
    trial: billingTrialSchema.nullable(),
    canStartTrial: z.boolean(),
    limits: z
      .object({
        houses: limitedCountSchema,
        residents: limitedCountSchema,
        pets: limitedCountSchema,
      })
      .strict(),
    usage: z
      .object({
        houses: z.int().min(0),
        residents: z.int().min(0),
        pets: z.int().min(0),
      })
      .strict(),
    features: z.array(planFeatureSchema),
  })
  .strict()
  .meta({ id: 'BillingStatus' });
/** Response of `GET /families/{familyId}/billing`. */
export type BillingStatus = z.infer<typeof billingStatusSchema>;

/**
 * Response of `POST /families/{familyId}/billing/trial`.
 *
 * Preconditions: the caller is the family owner and has never started a trial.
 * Postconditions: `premium_trials` holds one row for the account; the effective plan is Premium.
 */
export const startTrialResponseSchema = z
  .object({
    familyId: uuidSchema,
    startedAt: instantSchema,
    endsAt: instantSchema,
    effectivePlan: z.literal('premium'),
  })
  .strict()
  .meta({ id: 'StartTrialResponse' });
/** Response of `POST /families/{familyId}/billing/trial`. */
export type StartTrialResponse = z.infer<typeof startTrialResponseSchema>;
