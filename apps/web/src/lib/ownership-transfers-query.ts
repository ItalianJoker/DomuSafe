import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of family ownership transfers.
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @returns Options for TanStack Query.
 */
export function ownershipTransfersQuery(api: DomusafeApi, familyId: string) {
  return queryOptions({
    queryKey: ['ownership-transfers', familyId] as const,
    queryFn: () => api.listOwnershipTransfers(familyId),
  });
}
