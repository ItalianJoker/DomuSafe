import {
  houses,
  invitations,
  keyScopes,
  residents,
  scopeKeyGrants,
  scopeKeyVersions,
  type InvitationScopeRef,
  type Transaction,
} from '@domusafe/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

/** Invitation row. */
export type InvitationRow = typeof invitations.$inferSelect;

/** Public lookup row from `app.invitation_by_token`. */
export interface InvitationByTokenRow {
  readonly id: string;
  readonly familyId: string;
  readonly familyName: string;
  readonly role: InvitationRow['role'];
  readonly allHouses: boolean;
  readonly allResidents: boolean;
  readonly houseIds: string[];
  readonly residentIds: string[];
  readonly membershipExpiresAt: Date | null;
  readonly expiresAt: Date;
  readonly keyPackage: Uint8Array<ArrayBuffer> | null;
  readonly keyPackageScopes: InvitationScopeRef[];
  readonly usedAt: Date | null;
  readonly revokedAt: Date | null;
}

/** Result of `app.accept_invitation`. */
export interface AcceptInvitationRow {
  readonly membershipId: string;
  readonly familyId: string;
  readonly role: InvitationRow['role'];
}

/**
 * Inserts a family invitation.
 *
 * @param tx - Transaction with an administrator or parent family context.
 * @param row - Columns to insert.
 * @returns The inserted row.
 */
export async function insertInvitation(
  tx: Transaction,
  row: typeof invitations.$inferInsert,
): Promise<InvitationRow> {
  const [created] = await tx.insert(invitations).values(row).returning();
  if (created === undefined) {
    throw new Error('insert into invitations returned no row');
  }
  return created;
}

/**
 * Lists invitations of a family, newest first, with keyset pagination on `(created_at, id)`.
 *
 * @param tx - Transaction with the family context.
 * @param familyId - Family id.
 * @param page - Limit and optional cursor position.
 * @returns Up to `limit + 1` rows.
 */
export async function listInvitations(
  tx: Transaction,
  familyId: string,
  page: { limit: number; after: readonly [string, string] | null },
): Promise<InvitationRow[]> {
  const after =
    page.after === null
      ? undefined
      : sql`(${invitations.createdAt}, ${invitations.id}) < (${page.after[0]}::timestamptz, ${page.after[1]})`;
  return tx
    .select()
    .from(invitations)
    .where(and(eq(invitations.familyId, familyId), after))
    .orderBy(sql`${invitations.createdAt} desc`, sql`${invitations.id} desc`)
    .limit(page.limit + 1);
}

/**
 * Reads one invitation of a family.
 *
 * @param tx - Transaction with the family context.
 * @param familyId - Family id.
 * @param invitationId - Invitation id.
 * @returns The row, or `null`.
 */
export async function findInvitation(
  tx: Transaction,
  familyId: string,
  invitationId: string,
): Promise<InvitationRow | null> {
  const [row] = await tx
    .select()
    .from(invitations)
    .where(and(eq(invitations.familyId, familyId), eq(invitations.id, invitationId)));
  return row ?? null;
}

/**
 * Revokes a pending invitation when its version matches.
 *
 * @param tx - Transaction with manager context.
 * @param target - Family, invitation and expected version.
 * @param accountId - Actor.
 * @returns The updated row, or `null` on version conflict / already closed.
 */
export async function revokeInvitation(
  tx: Transaction,
  target: { familyId: string; invitationId: string; expectedVersion: number },
  accountId: string,
): Promise<InvitationRow | null> {
  const [row] = await tx
    .update(invitations)
    .set({
      revokedAt: sql`now()`,
      keyPackage: null,
      updatedBy: accountId,
      version: sql`${invitations.version} + 1`,
    })
    .where(
      and(
        eq(invitations.familyId, target.familyId),
        eq(invitations.id, target.invitationId),
        eq(invitations.version, target.expectedVersion),
        isNull(invitations.revokedAt),
        isNull(invitations.usedAt),
      ),
    )
    .returning();
  return row ?? null;
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value : new Date(value);
}

function asUuidArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function asScopeRefs(value: unknown): InvitationScopeRef[] {
  if (typeof value === 'string') {
    try {
      return asScopeRefs(JSON.parse(value) as unknown);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (
      item !== null &&
      typeof item === 'object' &&
      'scopeId' in item &&
      'version' in item &&
      typeof (item as { scopeId: unknown }).scopeId === 'string' &&
      typeof (item as { version: unknown }).version === 'number'
    ) {
      return [
        { scopeId: (item as { scopeId: string }).scopeId, version: (item as { version: number }).version },
      ];
    }
    return [];
  });
}

/**
 * Resolves an invitation by SHA-256 of the raw token (no family session).
 *
 * @param tx - Transaction with any principal.
 * @param tokenHash - SHA-256 of the token.
 * @returns The public row, or `null`.
 */
export async function findByToken(
  tx: Transaction,
  tokenHash: Uint8Array<ArrayBuffer>,
): Promise<InvitationByTokenRow | null> {
  const result = await tx.execute<{
    id: string;
    family_id: string;
    family_name: string;
    role: InvitationRow['role'];
    all_houses: boolean;
    all_residents: boolean;
    house_ids: unknown;
    resident_ids: unknown;
    membership_expires_at: Date | string | null;
    expires_at: Date | string;
    key_package: Buffer | null;
    key_package_scopes: unknown;
    used_at: Date | string | null;
    revoked_at: Date | string | null;
  }>(sql`
    select id, family_id, family_name, role, all_houses, all_residents, house_ids, resident_ids,
           membership_expires_at, expires_at, key_package, key_package_scopes, used_at, revoked_at
    from app.invitation_by_token(${Buffer.from(tokenHash)})
  `);
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  const keyPackage =
    row.key_package === null
      ? null
      : (() => {
          const out = new Uint8Array(row.key_package.length);
          out.set(row.key_package);
          return out;
        })();
  const expiresAt = asDate(row.expires_at);
  if (expiresAt === null) {
    throw new Error('invitation_by_token returned a row without expires_at');
  }
  return {
    id: row.id,
    familyId: row.family_id,
    familyName: row.family_name,
    role: row.role,
    allHouses: row.all_houses,
    allResidents: row.all_residents,
    houseIds: asUuidArray(row.house_ids),
    residentIds: asUuidArray(row.resident_ids),
    membershipExpiresAt: asDate(row.membership_expires_at),
    expiresAt,
    keyPackage,
    keyPackageScopes: asScopeRefs(row.key_package_scopes),
    usedAt: asDate(row.used_at),
    revokedAt: asDate(row.revoked_at),
  };
}

/**
 * Accepts a pending invitation for the calling account.
 *
 * @param tx - Transaction with the account principal (no family context required).
 * @param tokenHash - SHA-256 of the token.
 * @returns The new membership, or `null` when missing / no longer pending.
 */
export async function acceptInvitation(
  tx: Transaction,
  tokenHash: Uint8Array<ArrayBuffer>,
): Promise<AcceptInvitationRow | null> {
  const result = await tx.execute<{
    membership_id: string;
    family_id: string;
    role: InvitationRow['role'];
  }>(sql`select membership_id, family_id, role from app.accept_invitation(${Buffer.from(tokenHash)})`);
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return { membershipId: row.membership_id, familyId: row.family_id, role: row.role };
}

/**
 * Whether every house id belongs to the family and is not trashed.
 *
 * @param tx - Transaction with family context.
 * @param familyId - Family id.
 * @param houseIds - House ids to verify.
 * @returns True when all exist.
 */
export async function housesExist(
  tx: Transaction,
  familyId: string,
  houseIds: readonly string[],
): Promise<boolean> {
  if (houseIds.length === 0) {
    return true;
  }
  const rows = await tx
    .select({ id: houses.id })
    .from(houses)
    .where(and(eq(houses.familyId, familyId), inArray(houses.id, [...houseIds]), isNull(houses.deletedAt)));
  return rows.length === new Set(houseIds).size;
}

/**
 * Whether every resident id belongs to the family and is not trashed.
 *
 * @param tx - Transaction with family context.
 * @param familyId - Family id.
 * @param residentIds - Resident ids to verify.
 * @returns True when all exist.
 */
export async function residentsExist(
  tx: Transaction,
  familyId: string,
  residentIds: readonly string[],
): Promise<boolean> {
  if (residentIds.length === 0) {
    return true;
  }
  const rows = await tx
    .select({ id: residents.id })
    .from(residents)
    .where(
      and(
        eq(residents.familyId, familyId),
        inArray(residents.id, [...residentIds]),
        isNull(residents.deletedAt),
      ),
    );
  return rows.length === new Set(residentIds).size;
}

/**
 * Loads key scopes of a family by id.
 *
 * @param tx - Transaction with family context.
 * @param familyId - Family id.
 * @param scopeIds - Scope ids.
 * @returns Matching scopes.
 */
export async function findScopes(
  tx: Transaction,
  familyId: string,
  scopeIds: readonly string[],
): Promise<(typeof keyScopes.$inferSelect)[]> {
  if (scopeIds.length === 0) {
    return [];
  }
  return tx
    .select()
    .from(keyScopes)
    .where(and(eq(keyScopes.familyId, familyId), inArray(keyScopes.id, [...scopeIds])))
    .orderBy(asc(keyScopes.id));
}

/**
 * Whether a scope version exists.
 *
 * @param tx - Transaction.
 * @param scopeId - Scope id.
 * @param version - Version number.
 * @returns True when the version row exists.
 */
export async function scopeVersionExists(
  tx: Transaction,
  scopeId: string,
  version: number,
): Promise<boolean> {
  const [row] = await tx
    .select({ scopeId: scopeKeyVersions.scopeId })
    .from(scopeKeyVersions)
    .where(and(eq(scopeKeyVersions.scopeId, scopeId), eq(scopeKeyVersions.version, version)));
  return row !== undefined;
}

/**
 * Inserts account grants for the accepted invitation.
 *
 * @param tx - Transaction with family context.
 * @param input - Family, grantee, grantor and grant blobs.
 */
export async function insertGrants(
  tx: Transaction,
  input: {
    readonly familyId: string;
    readonly accountId: string;
    readonly grantedBy: string | null;
    readonly grants: readonly {
      readonly scopeId: string;
      readonly version: number;
      readonly grantBlob: Uint8Array<ArrayBuffer>;
    }[];
  },
): Promise<void> {
  if (input.grants.length === 0) {
    return;
  }
  await tx.insert(scopeKeyGrants).values(
    input.grants.map((grant) => ({
      familyId: input.familyId,
      scopeId: grant.scopeId,
      version: grant.version,
      grantee: 'account' as const,
      granteeAccountId: input.accountId,
      grantBlob: grant.grantBlob,
      grantedBy: input.grantedBy,
    })),
  );
}
