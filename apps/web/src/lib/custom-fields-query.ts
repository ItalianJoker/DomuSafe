import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of Premium custom field definitions for the family.
 *
 * Preconditions: the plan includes custom fields; otherwise keep the query disabled.
 * Postconditions: active and archived definitions when the API returns them.
 * Data contract: class C labels and options in clear text.
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @returns Options for TanStack Query.
 */
export function customFieldsQuery(api: DomusafeApi, familyId: string) {
  return queryOptions({
    queryKey: ['custom-fields', familyId] as const,
    queryFn: () => api.listCustomFields(familyId),
  });
}
