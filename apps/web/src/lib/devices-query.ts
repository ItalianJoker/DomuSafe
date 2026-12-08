import { queryOptions } from '@tanstack/react-query';
import type { DomusafeApi } from './api.js';

/**
 * Query of the signed-in account's paired devices.
 *
 * @param api - Shell API.
 * @returns Options for TanStack Query.
 */
export function devicesQuery(api: DomusafeApi) {
  return queryOptions({
    queryKey: ['devices'] as const,
    queryFn: () => api.listDevices(),
  });
}
