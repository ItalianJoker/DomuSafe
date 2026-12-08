import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of personal bank-account metadata.
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @param residentId - Person id.
 * @returns Options for TanStack Query.
 */
export function bankAccountsQuery(api: DomusafeApi, familyId: string, residentId: string) {
  return queryOptions({
    queryKey: ['bank-accounts', familyId, residentId] as const,
    queryFn: () => api.listBankAccounts(familyId, residentId),
  });
}

/**
 * Query of the tax checklist of one year.
 *
 * @param api - Shell API.
 * @param familyId - Family id.
 * @param residentId - Person id.
 * @param year - Calendar year.
 * @returns Options for TanStack Query.
 */
export function taxQuery(api: DomusafeApi, familyId: string, residentId: string, year: number) {
  return queryOptions({
    queryKey: ['tax', familyId, residentId, year] as const,
    queryFn: () => api.listTax(familyId, residentId, year),
  });
}
