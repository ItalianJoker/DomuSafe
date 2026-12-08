import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of family billing status (plan, trial, limits and usage).
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @returns Options for TanStack Query.
 */
export function billingQuery(api: DomusafeApi, familyId: string) {
  return queryOptions({
    queryKey: ['billing', familyId] as const,
    queryFn: () => api.getBillingStatus(familyId),
  });
}
