import {
  encodeCursor,
  type AcceptInvitationRequest,
  type AcceptInvitationResponse,
  type CreateInvitationRequest,
  type Invitation,
  type InvitationStatus,
  type PublicInvitation,
} from '@domusafe/contracts';
import { fromBase64Url, toBase64Url, MIN_ENVELOPE_LENGTH } from '@domusafe/crypto';
import {
  recordAudit,
  setFamilyContext,
  withContext,
  type Database,
  type DbPrincipal,
  type Transaction,
} from '@domusafe/db';
import { createHash } from 'node:crypto';
import { ProblemError, classifyDatabaseError } from '../../http/problem.js';
import type { IdentityService } from '../identity/service.js';
import type { AuthenticatedAccount, TenantContext } from '../../types.js';
import { normalizeCreateInvitation } from './policy.js';
import * as repo from './repository.js';

/** One page of a list. */
export interface Page<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

const account = (accountId: string): DbPrincipal => ({ kind: 'account', accountId });
const system: DbPrincipal = { kind: 'system' };

function invitationStatus(
  row: {
    readonly usedAt: Date | null;
    readonly revokedAt: Date | null;
    readonly expiresAt: Date;
  },
  now: Date,
): InvitationStatus {
  if (row.revokedAt !== null) {
    return 'revoked';
  }
  if (row.usedAt !== null) {
    return 'used';
  }
  if (row.expiresAt <= now) {
    return 'expired';
  }
  return 'pending';
}

function invitationView(row: repo.InvitationRow, now: Date): Invitation {
  return {
    id: row.id,
    familyId: row.familyId,
    role: row.role,
    allHouses: row.allHouses,
    houseIds: row.houseIds,
    allResidents: row.allResidents,
    residentIds: row.residentIds,
    membershipExpiresAt: row.membershipExpiresAt?.toISOString() ?? null,
    keyPackageScopes: row.keyPackageScopes,
    delivery: row.delivery,
    email: row.email,
    expiresAt: row.expiresAt.toISOString(),
    status: invitationStatus(row, now),
    usedAt: row.usedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function hashToken(token: string): Uint8Array<ArrayBuffer> {
  const digest = createHash('sha256').update(token).digest();
  const tokenHash = new Uint8Array(digest.byteLength);
  tokenHash.set(digest);
  return tokenHash;
}

function decodeTokenHash(value: string): Uint8Array<ArrayBuffer> {
  const bytes = fromBase64Url(value);
  if (bytes.length !== 32) {
    throw new ProblemError('validation_failed', {
      detail: 'tokenHash must be the SHA-256 of the invitation token',
    });
  }
  return bytes;
}

function decodeKeyPackage(value: string): Uint8Array<ArrayBuffer> {
  const bytes = fromBase64Url(value);
  if (bytes.length < MIN_ENVELOPE_LENGTH || bytes[0] !== 0x01) {
    throw new ProblemError('validation_failed', {
      detail: 'keyPackage must be a DS-ENV v1 envelope',
    });
  }
  return bytes;
}

function decodeGrantBlob(value: string): Uint8Array<ArrayBuffer> {
  const bytes = fromBase64Url(value);
  if (bytes.length < 95 || bytes[0] !== 0x01) {
    throw new ProblemError('validation_failed', {
      detail: 'grantBlob must be a DS-GRANT v1 blob',
    });
  }
  return bytes;
}

function sameScopeSet(
  expected: readonly { scopeId: string; version: number }[],
  actual: readonly { scopeId: string; version: number }[],
): boolean {
  if (expected.length !== actual.length) {
    return false;
  }
  const key = (item: { scopeId: string; version: number }): string =>
    `${item.scopeId}:${String(item.version)}`;
  const left = [...expected].map(key).sort();
  const right = [...actual].map(key).sort();
  return left.every((value, index) => value === right[index]);
}

function rethrowDatabaseError(error: unknown): never {
  if (error instanceof ProblemError) {
    throw error;
  }
  const failure = classifyDatabaseError(error);
  switch (failure.kind) {
    case 'rls_denied':
      throw new ProblemError('forbidden');
    case 'unique':
      throw new ProblemError('duplicate');
    case 'foreign_key':
      throw new ProblemError('validation_failed', {
        detail: 'A referenced item does not exist in this family',
      });
    case 'check':
      throw new ProblemError('domain_rule_violated', {
        detail: `Constraint ${failure.constraint ?? 'check'} violated`,
      });
    case 'other':
      throw error;
  }
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrowDatabaseError(error);
  }
}

/**
 * Family invitation use cases (create, list, revoke, public open, accept).
 *
 * @param db - Database bound to the `domusafe_app` pool.
 * @param identity - Identity service for password/2FA checks on administrator invites.
 * @param now - Clock, injectable for tests.
 * @returns The service.
 */
export function createInvitationsService(
  db: Database,
  identity: IdentityService,
  now: () => Date = () => new Date(),
) {
  async function assertScopePackage(
    tx: Transaction,
    familyId: string,
    input: CreateInvitationRequest,
  ): Promise<void> {
    const scopeIds = input.keyPackageScopes.map((item) => item.scopeId);
    if (new Set(scopeIds).size !== scopeIds.length) {
      throw new ProblemError('domain_rule_violated', { detail: 'keyPackageScopes must be unique' });
    }
    const scopes = await repo.findScopes(tx, familyId, scopeIds);
    if (scopes.length !== scopeIds.length) {
      throw new ProblemError('domain_rule_violated', {
        detail: 'keyPackageScopes must refer to scopes of this family',
      });
    }
    for (const scope of scopes) {
      if (scope.kind === 'vault_family' || scope.kind === 'vault_personal') {
        throw new ProblemError('domain_rule_violated', {
          detail: 'Vault scopes cannot be included in an invitation',
        });
      }
      if (scope.kind === 'house_technical' || scope.kind === 'house_guest') {
        if (!input.allHouses && (scope.houseId === null || !input.houseIds.includes(scope.houseId))) {
          throw new ProblemError('domain_rule_violated', {
            detail: 'House scopes in the package must match the invitation houses',
          });
        }
      }
      if (scope.kind === 'resident') {
        if (
          !input.allResidents &&
          (scope.residentId === null || !input.residentIds.includes(scope.residentId))
        ) {
          throw new ProblemError('domain_rule_violated', {
            detail: 'Resident scopes in the package must match the invitation residents',
          });
        }
      }
    }
    for (const ref of input.keyPackageScopes) {
      if (!(await repo.scopeVersionExists(tx, ref.scopeId, ref.version))) {
        throw new ProblemError('domain_rule_violated', {
          detail: 'keyPackageScopes must refer to existing scope versions',
        });
      }
    }
  }

  return {
    /**
     * Lists invitations of a family (managers only via route permission).
     *
     * @param tenant - Caller tenancy.
     * @param page - Pagination.
     * @returns A page of invitations without key packages.
     */
    async list(
      tenant: TenantContext,
      page: { limit: number; after: readonly [string, string] | null },
    ): Promise<Page<Invitation>> {
      return guarded(() =>
        withContext(db, { principal: account(tenant.accountId), familyId: tenant.familyId }, async (tx) => {
          const rows = await repo.listInvitations(tx, tenant.familyId, page);
          const hasMore = rows.length > page.limit;
          const items = (hasMore ? rows.slice(0, page.limit) : rows).map((row) => invitationView(row, now()));
          const last = items.at(-1);
          return {
            items,
            nextCursor: hasMore && last !== undefined ? encodeCursor([last.createdAt, last.id]) : null,
          };
        }),
      );
    },

    /**
     * Creates a single-use invitation. The raw token never reaches the server.
     *
     * @param tenant - Caller tenancy.
     * @param caller - Authenticated account.
     * @param input - Validated create body.
     * @returns The stored invitation metadata.
     */
    async create(
      tenant: TenantContext,
      caller: AuthenticatedAccount,
      input: CreateInvitationRequest,
    ): Promise<Invitation> {
      const normalised = normalizeCreateInvitation(input, tenant, now());
      if (
        normalised.role !== 'guest' &&
        !caller.twoFactorEnabled &&
        (await identity.hasPasswordCredential(caller.id))
      ) {
        throw new ProblemError('two_factor_setup_required');
      }
      return guarded(() =>
        withContext(db, { principal: account(caller.id), familyId: tenant.familyId }, async (tx) => {
          if (!(await repo.housesExist(tx, tenant.familyId, normalised.houseIds))) {
            throw new ProblemError('domain_rule_violated', {
              detail: 'One or more houses do not exist in this family',
            });
          }
          if (!(await repo.residentsExist(tx, tenant.familyId, normalised.residentIds))) {
            throw new ProblemError('domain_rule_violated', {
              detail: 'One or more residents do not exist in this family',
            });
          }
          await assertScopePackage(tx, tenant.familyId, normalised);
          const created = await repo.insertInvitation(tx, {
            id: normalised.id,
            familyId: tenant.familyId,
            role: normalised.role,
            allHouses: normalised.allHouses,
            allResidents: normalised.allResidents,
            houseIds: normalised.houseIds,
            residentIds: normalised.residentIds,
            membershipExpiresAt:
              normalised.membershipExpiresAt === null ? null : new Date(normalised.membershipExpiresAt),
            tokenHash: decodeTokenHash(normalised.tokenHash),
            keyPackage: decodeKeyPackage(normalised.keyPackage),
            keyPackageScopes: normalised.keyPackageScopes,
            delivery: normalised.delivery,
            email: normalised.email,
            expiresAt: new Date(normalised.expiresAt),
            createdBy: caller.id,
            updatedBy: caller.id,
          });
          await recordAudit(tx, {
            familyId: tenant.familyId,
            actor: { kind: 'account', id: caller.id },
            action: 'tenancy.invitation.created',
            resourceType: 'invitations',
            resourceId: created.id,
            outcome: 'success',
            metadata: { role: created.role, delivery: created.delivery },
          });
          return invitationView(created, now());
        }),
      );
    },

    /**
     * Revokes a pending invitation.
     *
     * @param tenant - Caller tenancy.
     * @param invitationId - Invitation id.
     * @param expectedVersion - `If-Match` version.
     * @returns The revoked invitation.
     */
    async revoke(tenant: TenantContext, invitationId: string, expectedVersion: number): Promise<Invitation> {
      return guarded(() =>
        withContext(db, { principal: account(tenant.accountId), familyId: tenant.familyId }, async (tx) => {
          const current = await repo.findInvitation(tx, tenant.familyId, invitationId);
          if (current === null) {
            throw new ProblemError('not_found');
          }
          if (current.usedAt !== null || current.revokedAt !== null || current.expiresAt <= now()) {
            throw new ProblemError('gone');
          }
          const revoked = await repo.revokeInvitation(
            tx,
            { familyId: tenant.familyId, invitationId, expectedVersion },
            tenant.accountId,
          );
          if (revoked === null) {
            const again = await repo.findInvitation(tx, tenant.familyId, invitationId);
            throw new ProblemError('version_conflict', {
              currentVersion: again?.version ?? current.version,
            });
          }
          await recordAudit(tx, {
            familyId: tenant.familyId,
            actor: { kind: 'account', id: tenant.accountId },
            action: 'tenancy.invitation.revoked',
            resourceType: 'invitations',
            resourceId: revoked.id,
            outcome: 'success',
          });
          return invitationView(revoked, now());
        }),
      );
    },

    /**
     * Public preview of a pending invitation, including the key package.
     *
     * @param token - Raw base64url token from the URL.
     * @returns The public invitation.
     */
    async getPublic(token: string): Promise<PublicInvitation> {
      return guarded(async () => {
        const hit = await withContext(db, { principal: system }, (tx) =>
          repo.findByToken(tx, hashToken(token)),
        );
        if (hit === null) {
          throw new ProblemError('not_found');
        }
        const status = invitationStatus(hit, now());
        if (status !== 'pending' || hit.keyPackage === null) {
          throw new ProblemError('gone');
        }
        return {
          id: hit.id,
          familyId: hit.familyId,
          familyName: hit.familyName,
          role: hit.role,
          allHouses: hit.allHouses,
          houseIds: hit.houseIds,
          allResidents: hit.allResidents,
          residentIds: hit.residentIds,
          membershipExpiresAt: hit.membershipExpiresAt?.toISOString() ?? null,
          expiresAt: hit.expiresAt.toISOString(),
          status: 'pending',
          keyPackage: toBase64Url(hit.keyPackage),
          keyPackageScopes: hit.keyPackageScopes,
        };
      });
    },

    /**
     * Accepts an invitation for the signed-in account and stores the provided scope grants.
     *
     * @param caller - Authenticated account.
     * @param input - Token and grants matching the invitation package scopes.
     * @returns Family, membership and role.
     */
    async accept(
      caller: AuthenticatedAccount,
      input: AcceptInvitationRequest,
    ): Promise<AcceptInvitationResponse> {
      return guarded(() =>
        withContext(db, { principal: account(caller.id) }, async (tx) => {
          const tokenHash = hashToken(input.token);
          const preview = await repo.findByToken(tx, tokenHash);
          if (preview === null) {
            throw new ProblemError('not_found');
          }
          const status = invitationStatus(preview, now());
          if (status !== 'pending') {
            throw new ProblemError('gone');
          }
          if (
            !sameScopeSet(
              preview.keyPackageScopes,
              input.grants.map((grant) => ({ scopeId: grant.scopeId, version: grant.version })),
            )
          ) {
            throw new ProblemError('domain_rule_violated', {
              detail: 'grants must match the invitation key package scopes',
            });
          }
          const accepted = await repo.acceptInvitation(tx, tokenHash);
          if (accepted === null) {
            throw new ProblemError('gone');
          }
          await setFamilyContext(tx, account(caller.id), accepted.familyId);
          await repo.insertGrants(tx, {
            familyId: accepted.familyId,
            accountId: caller.id,
            grantedBy: caller.id,
            grants: input.grants.map((grant) => ({
              scopeId: grant.scopeId,
              version: grant.version,
              grantBlob: decodeGrantBlob(grant.grantBlob),
            })),
          });
          await recordAudit(tx, {
            familyId: accepted.familyId,
            actor: { kind: 'account', id: caller.id },
            action: 'tenancy.invitation.accepted',
            resourceType: 'memberships',
            resourceId: accepted.membershipId,
            outcome: 'success',
            metadata: { role: accepted.role, invitationId: preview.id },
          });
          return {
            familyId: accepted.familyId,
            membershipId: accepted.membershipId,
            role: accepted.role,
          };
        }),
      );
    },
  };
}

/** Invitations service type. */
export type InvitationsService = ReturnType<typeof createInvitationsService>;
