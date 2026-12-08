import {
  accountSessionListSchema,
  authProvidersSchema,
  meSchema,
  reauthenticateRequestSchema,
  reauthenticateResponseSchema,
  sessionParamsSchema,
  updateProfileRequestSchema,
} from '@domusafe/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { problemResponses } from '../../http/conventions.js';
import { ProblemError } from '../../http/problem.js';
import type { AuthenticatedAccount } from '../../types.js';
import type { IdentityService } from './service.js';

function caller(request: { account: AuthenticatedAccount | null }): AuthenticatedAccount {
  if (request.account === null) {
    throw new ProblemError('unauthenticated');
  }
  return request.account;
}

/**
 * Routes of the `identity` module: public auth providers, `GET /me`, profile, sessions and
 * reauthentication (phase 3 §5.2; master prompt §1 OAuth/OIDC).
 *
 * @param app - Fastify instance with the Zod type provider.
 * @param options - Identity service.
 */
export const identityRoutes: FastifyPluginAsyncZod<{ identity: IdentityService }> = async (
  app,
  { identity },
) => {
  app.get(
    '/api/v1/auth/providers',
    {
      config: { access: 'public' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.listAuthProviders',
        summary: 'External sign-in providers configured for this deployment',
        response: { 200: authProvidersSchema },
      },
    },
    () => identity.listAuthProviders(),
  );

  app.get(
    '/api/v1/me',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.getMe',
        summary: 'Current account, profile and families',
        response: { 200: meSchema, ...problemResponses(401) },
      },
    },
    async (request) => identity.getMe(caller(request)),
  );

  app.patch(
    '/api/v1/me/profile',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.updateProfile',
        summary: 'Update display name, language, theme, last family and house',
        body: updateProfileRequestSchema,
        response: { 200: meSchema, ...problemResponses(400, 401, 403) },
      },
    },
    async (request) => identity.updateProfile(caller(request), request.body),
  );

  app.get(
    '/api/v1/me/sessions',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.listSessions',
        summary: 'Active Better Auth sessions of the current account',
        response: { 200: accountSessionListSchema, ...problemResponses(401) },
      },
    },
    async (request) => identity.listSessions(caller(request)),
  );

  app.delete(
    '/api/v1/me/sessions/:sessionId',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.revokeSession',
        summary: 'Revoke one session and close its realtime connections',
        params: sessionParamsSchema,
        response: { 204: z.null(), ...problemResponses(401, 404) },
      },
    },
    async (request, reply) => {
      await identity.revokeSession(caller(request), request.params.sessionId);
      return reply.status(204).send(null);
    },
  );

  app.delete(
    '/api/v1/me/sessions',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.revokeOtherSessions',
        summary: 'Revoke every other session, keeping the current one',
        response: { 204: z.null(), ...problemResponses(401) },
      },
    },
    async (request, reply) => {
      await identity.revokeOtherSessions(caller(request));
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/api/v1/me/reauthenticate',
    {
      config: { access: 'account' },
      schema: {
        tags: ['identity'],
        operationId: 'identity.reauthenticate',
        summary: 'Confirm identity and open a five-minute sensitive-action window',
        body: reauthenticateRequestSchema,
        response: { 200: reauthenticateResponseSchema, ...problemResponses(400, 401, 403) },
      },
    },
    async (request) => identity.reauthenticate(caller(request), request.body),
  );
};
