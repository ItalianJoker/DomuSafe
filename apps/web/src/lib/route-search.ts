/**
 * Keeps non-empty string values from a route search object.
 *
 * Preconditions: `keys` lists the search names the route accepts.
 * Postconditions: omitted keys are absent; empty strings are dropped.
 * Data contract: only string values are copied.
 *
 * @param search - Raw search bag from the router.
 * @param keys - Names to keep when present and non-empty.
 * @returns A partial record of those keys.
 */
export function stringSearchParams<const K extends string>(
  search: Record<string, unknown>,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const next: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = search[key];
    if (typeof value === 'string' && value.length > 0) {
      next[key] = value;
    }
  }
  return next;
}
