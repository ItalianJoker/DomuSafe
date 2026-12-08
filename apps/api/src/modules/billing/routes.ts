import { billingStatusSchema, familyParamsSchema, startTrialResponseSchema } from '@domusafe/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { idempotencyHeaders, problemResponses } from '../../http/conventions.js';
import { ProblemError } from '../../http/problem.js';
import type { TenantContext } from '../../types.js';
import type { BillingService } from './service.js';

function tenantOf(request: { tenant: TenantContext | null }): TenantContext {
  if (request.tenant === null) {
    throw new ProblemError('not_found');
  }
  return request.tenant;
}

/**
 * Routes of family billing: plan status and the one-time Premium trial.
 *
 * Stripe checkout and the customer portal are deferred. Reading requires an administrator;
 * starting the trial requires the family owner. Both permissions require two-factor when the
 * account signs in with a password.
 *
 * @param app - Fastify instance with the Zod type provider.
 * @param options - Billing service.
 */
export const billingRoutes: FastifyPluginAsyncZod<{ billing: BillingService }> = async (app, { billing }) => {
  app.get(
    '/api/v1/families/:familyId/billing',
    {
      config: { access: 'family', permission: 'billing.read' },
      schema: {
        tags: ['billing'],
        operationId: 'billing.getStatus',
        summary: 'Paid and effective plan, trial, limits, usage and features',
        params: familyParamsSchema,
        response: { 200: billingStatusSchema, ...problemResponses(401, 403, 404) },
      },
    },
    async (request) => billing.getStatus(tenantOf(request)),
  );

  app.post(
    '/api/v1/families/:familyId/billing/trial',
    {
      config: { access: 'family', permission: 'billing.manage', idempotent: true },
      schema: {
        tags: ['billing'],
        operationId: 'billing.startTrial',
        summary: 'Start the one-time thirty-day Premium trial for the family owner',
        params: familyParamsSchema,
        headers: idempotencyHeaders,
        response: {
          201: startTrialResponseSchema,
          ...problemResponses(401, 403, 404, 409, 422),
        },
      },
    },
    async (request, reply) => {
      const started = await billing.startTrial(tenantOf(request));
      return reply.code(201).send(started);
    },
  );
};
