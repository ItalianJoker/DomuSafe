import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of family invitations.
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @returns Options for TanStack Query.
 */
export function invitationsQuery(api: DomusafeApi, familyId: string) {
  return queryOptions({
    queryKey: ['invitations', familyId] as const,
    queryFn: () => api.listInvitations(familyId),
  });
}
