import {
  createCustomFieldDefinitionRequestSchema,
  customFieldDefinitionListQuerySchema,
  customFieldDefinitionParamsSchema,
  customFieldDefinitionSchema,
  customFieldDefinitionPageSchema,
  familyParamsSchema,
  formatEtag,
  updateCustomFieldDefinitionRequestSchema,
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
import type { TenantContext } from '../../types.js';
import type { CustomFieldsService } from './service.js';

function tenantOf(request: { tenant: TenantContext | null }): TenantContext {
  if (request.tenant === null) {
    throw new ProblemError('not_found');
  }
  return request.tenant;
}

/**
 * Routes of Premium custom field definitions (phase 3 §5.13).
 *
 * Reading and writing require `custom_fields.manage` and the `custom_fields` plan feature.
 * Values on domain rows are validated in each entity service against these definitions.
 *
 * @param app - Fastify instance with the Zod type provider.
 * @param options - Custom fields service.
 */
export const customFieldRoutes: FastifyPluginAsyncZod<{ customFields: CustomFieldsService }> = async (
  app,
  { customFields },
) => {
  app.get(
    '/api/v1/families/:familyId/custom-fields',
    {
      config: { access: 'family', permission: 'custom_fields.manage', planFeature: 'custom_fields' },
      schema: {
        tags: ['custom-fields'],
        operationId: 'customFields.list',
        summary: 'Custom field definitions of the family',
        params: familyParamsSchema,
        querystring: customFieldDefinitionListQuerySchema,
        response: { 200: customFieldDefinitionPageSchema, ...problemResponses(400, 401, 403, 404) },
      },
    },
    async (request) =>
      customFields.list(tenantOf(request), {
        module: request.query.module,
        includeArchived: request.query.includeArchived,
        limit: request.query.limit,
        after: instantCursor(request.query.cursor),
      }),
  );

  app.post(
    '/api/v1/families/:familyId/custom-fields',
    {
      config: {
        access: 'family',
        permission: 'custom_fields.manage',
        planFeature: 'custom_fields',
        idempotent: true,
      },
      schema: {
        tags: ['custom-fields'],
        operationId: 'customFields.create',
        summary: 'Create a custom field definition',
        params: familyParamsSchema,
        headers: idempotencyHeaders,
        body: createCustomFieldDefinitionRequestSchema,
        response: {
          201: customFieldDefinitionSchema,
          ...problemResponses(400, 401, 403, 404, 409, 422),
        },
      },
    },
    async (request, reply) => {
      const created = await customFields.create(tenantOf(request), request.body);
      void reply
        .status(201)
        .header('location', `/api/v1/families/${created.familyId}/custom-fields/${created.id}`)
        .header('etag', formatEtag(created.version));
      return created;
    },
  );

  app.patch(
    '/api/v1/families/:familyId/custom-fields/:definitionId',
    {
      config: {
        access: 'family',
        permission: 'custom_fields.manage',
        planFeature: 'custom_fields',
        idempotent: true,
      },
      schema: {
        tags: ['custom-fields'],
        operationId: 'customFields.update',
        summary: 'Update or archive a custom field definition',
        params: customFieldDefinitionParamsSchema,
        headers: idempotencyHeaders.and(ifMatchHeaders),
        body: updateCustomFieldDefinitionRequestSchema,
        response: {
          200: customFieldDefinitionSchema,
          ...problemResponses(400, 401, 403, 404, 409, 422, 428),
        },
      },
    },
    async (request, reply) => {
      const updated = await customFields.update(
        tenantOf(request),
        request.params.definitionId,
        requireIfMatch(request),
        request.body,
      );
      void reply.header('etag', formatEtag(updated.version));
      return updated;
    },
  );
};
