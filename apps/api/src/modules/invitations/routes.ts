import {
  acceptInvitationRequestSchema,
  acceptInvitationResponseSchema,
  createInvitationRequestSchema,
  familyParamsSchema,
  formatEtag,
  invitationPageSchema,
  invitationParamsSchema,
  invitationSchema,
  pageQuerySchema,
  publicInvitationSchema,
  publicInvitationTokenParamsSchema,
} from '@domusafe/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  idempotencyHeaders,
  ifMatchHeaders,
  instantCursor,
  problemResponses,
  requireIfMatch,
} from '../../http/conventions.js';
import { ProblemError } from '../../http/problem.js';
import type { AuthenticatedAccount, TenantContext } from '../../types.js';
import type { InvitationsService } from './service.js';

function caller(request: { account: AuthenticatedAccount | null }): AuthenticatedAccount {
  if (request.account === null) {
    throw new ProblemError('unauthenticated');
  }
  return request.account;
}

function tenantOf(request: { tenant: TenantContext | null }): TenantContext {
  if (request.tenant === null) {
    throw new ProblemError('not_found');
  }
  return request.tenant;
}

/**
 * Routes of the `invitations` module: family create/list/revoke, public open, accept (phase 3 §5.4 / §6.1).
 *
 * @param app - Fastify instance with the Zod type provider.
 * @param options - Invitations service.
 */
export const invitationRoutes: FastifyPluginAsyncZod<{ invitations: InvitationsService }> = async (
  app,
  { invitations },
) => {
  app.get(
    '/api/v1/families/:familyId/invitations',
    {
      config: { access: 'family', permission: 'invitations.create_guest' },
      schema: {
        tags: ['invitations'],
        operationId: 'invitations.list',
        summary: 'Invitations of the family',
        params: familyParamsSchema,
        querystring: pageQuerySchema,
        response: { 200: invitationPageSchema, ...problemResponses(400, 401, 403, 404) },
      },
    },
    async (request) =>
      invitations.list(tenantOf(request), {
        limit: request.query.limit,
        after: instantCursor(request.query.cursor),
      }),
  );

  app.post(
    '/api/v1/families/:familyId/invitations',
    {
      config: {
        access: 'family',
        permission: 'invitations.create_guest',
        idempotent: true,
        rateLimit: { max: 30, timeWindow: '1 hour' },
      },
      schema: {
        tags: ['invitations'],
        operationId: 'invitations.create',
        summary: 'Create a single-use family invitation (link, QR or email)',
        params: familyParamsSchema,
        headers: idempotencyHeaders,
        body: createInvitationRequestSchema,
        response: { 201: invitationSchema, ...problemResponses(400, 401, 403, 404, 409, 422) },
      },
    },
    async (request, reply) => {
      const created = await invitations.create(tenantOf(request), caller(request), request.body);
      void reply
        .status(201)
        .header('location', `/api/v1/families/${created.familyId}/invitations/${created.id}`)
        .header('etag', formatEtag(created.version));
      return created;
    },
  );

  app.delete(
    '/api/v1/families/:familyId/invitations/:invitationId',
    {
      config: { access: 'family', permission: 'invitations.create_guest' },
      schema: {
        tags: ['invitations'],
        operationId: 'invitations.revoke',
        summary: 'Revoke a pending invitation',
        params: invitationParamsSchema,
        headers: ifMatchHeaders,
        response: { 200: invitationSchema, ...problemResponses(401, 403, 404, 409, 410, 428) },
      },
    },
    async (request, reply) => {
      const revoked = await invitations.revoke(
        tenantOf(request),
        request.params.invitationId,
        requireIfMatch(request),
      );
      void reply.header('etag', formatEtag(revoked.version));
      return revoked;
    },
  );

  app.get(
    '/api/v1/public/invitations/:token',
    {
      config: {
        access: 'public',
        rateLimit: { max: 30, timeWindow: '1 minute' },
      },
      schema: {
        tags: ['invitations'],
        operationId: 'invitations.getPublic',
        summary: 'Public invitation preview and key package, without a sign-in',
        params: publicInvitationTokenParamsSchema,
        response: { 200: publicInvitationSchema, ...problemResponses(400, 404, 410, 429) },
      },
    },
    async (request) => invitations.getPublic(request.params.token),
  );

  app.post(
    '/api/v1/invitations/accept',
    {
      config: {
        access: 'account',
        idempotent: true,
        rateLimit: { max: 30, timeWindow: '1 minute' },
      },
      schema: {
        tags: ['invitations'],
        operationId: 'invitations.accept',
        summary: 'Accept a family invitation for the current account',
        headers: idempotencyHeaders,
        body: acceptInvitationRequestSchema,
        response: {
          200: acceptInvitationResponseSchema,
          ...problemResponses(400, 401, 404, 409, 410, 422),
        },
      },
    },
    async (request) => invitations.accept(caller(request), request.body),
  );
};
