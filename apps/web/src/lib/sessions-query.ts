import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of the signed-in account's active sessions.
 *
 * @param api - Shell API.
 * @returns Options for TanStack Query.
 */
export function sessionsQuery(api: DomusafeApi) {
  return queryOptions({
    queryKey: ['sessions'] as const,
    queryFn: () => api.listSessions(),
  });
}
