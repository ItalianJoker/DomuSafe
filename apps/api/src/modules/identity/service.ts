import type {
  AccountSession,
  AccountSessionList,
  AuthProvider,
  AuthProviders,
  Me,
  ReauthenticateRequest,
  ReauthenticateResponse,
  UpdateProfileRequest,
} from '@domusafe/contracts';
import { recordAudit, withContext, type Database, type DbPrincipal } from '@domusafe/db';
import { verify } from '@node-rs/argon2';
import { ProblemError } from '../../http/problem.js';
import type { AuthenticatedAccount } from '../../types.js';
import type { TenancyService } from '../tenancy/service.js';
import * as repo from './repository.js';

const account = (accountId: string): DbPrincipal => ({ kind: 'account', accountId });

/** Five-minute reauthentication window (phase 3 §4 / §11). */
const FRESH_WINDOW_MS = 5 * 60 * 1000;

/** Optional hooks for session revoke side effects (WebSocket close). */
export interface IdentitySessionHooks {
  /** Closes realtime sockets for a revoked Better Auth session id. */
  readonly onSessionRevoked?: (sessionId: string) => void;
}

/**
 * Identity use cases on top of Better Auth: account profile, sessions and reauthentication.
 *
 * @param db - Database bound to the `domusafe_app` pool.
 * @param tenancy - Tenancy service (families and house visibility).
 * @param vapidPublicKey - Public application-server key for browser push, or null when unset.
 * @param authProviders - External sign-in providers configured for this deployment.
 * @param hooks - Optional session revoke side effects.
 * @returns The service.
 */
export function createIdentityService(
  db: Database,
  tenancy: TenancyService,
  vapidPublicKey: string | null = null,
  authProviders: readonly AuthProvider[] = [],
  hooks: IdentitySessionHooks = {},
) {
  async function getMe(caller: AuthenticatedAccount): Promise<Me> {
    const profile = await withContext(db, { principal: account(caller.id) }, async (tx) => {
      await repo.ensureProfile(tx, caller.id, caller.name);
      return repo.findProfile(tx, caller.id);
    });
    if (profile === null) {
      throw new Error('Profile missing after ensureProfile');
    }
    const families = await tenancy.listFamilies(caller.id);
    return {
      accountId: caller.id,
      email: caller.email,
      emailVerified: caller.emailVerified,
      displayName: profile.displayName,
      locale: profile.locale,
      theme: profile.theme,
      twoFactorEnabled: caller.twoFactorEnabled,
      primaryFamilyId: profile.primaryFamilyId,
      lastFamilyId: profile.lastFamilyId,
      lastHouseId: profile.lastHouseId,
      vapidPublicKey,
      families: families.map((family) => ({
        id: family.id,
        name: family.name,
        role: family.role,
        plan: family.plan.tier,
        vaultFamily: family.vaultFamily,
      })),
    };
  }

  function sessionView(row: repo.SessionMetaRow, currentSessionId: string): AccountSession {
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      userAgent: row.userAgent,
      current: row.id === currentSessionId,
    };
  }

  return {
    /**
     * Creates the profile of a newly registered account (Better Auth `user.create.after` hook).
     *
     * @param accountId - New account id.
     * @param name - Name given at registration.
     */
    async onAccountCreated(accountId: string, name: string): Promise<void> {
      await withContext(db, { principal: account(accountId) }, (tx) =>
        repo.ensureProfile(tx, accountId, name),
      );
    },

    /**
     * Whether the account can sign in with a password.
     *
     * @param accountId - Account id.
     * @returns `true` when a password credential exists.
     */
    hasPasswordCredential(accountId: string): Promise<boolean> {
      return repo.hasPasswordCredential(db, accountId);
    },

    /**
     * Whether the caller's session still has a valid reauthentication window.
     *
     * @param sessionId - Better Auth session id.
     * @returns `true` when `fresh_until` is in the future.
     */
    isSessionFresh(sessionId: string): Promise<boolean> {
      return repo.isSessionFresh(db, sessionId);
    },

    /**
     * Builds the `GET /me` response.
     *
     * @param caller - Authenticated account.
     * @returns Profile, security state and families.
     */
    getMe,

    /**
     * Lists external sign-in providers configured for this deployment (no secrets).
     *
     * Preconditions: none (public).
     * Postconditions: the list matches the Better Auth providers enabled at process start.
     *
     * @returns Configured providers for the login and Account screens.
     */
    listAuthProviders(): AuthProviders {
      return { providers: [...authProviders] };
    },

    /**
     * Lists active Better Auth sessions of the caller (phase 3 §5.2).
     *
     * Preconditions: authenticated.
     * Postconditions: session tokens are never returned; `current` marks this request's session.
     *
     * @param caller - Authenticated account.
     * @returns Active sessions, oldest first.
     */
    async listSessions(caller: AuthenticatedAccount): Promise<AccountSessionList> {
      const rows = await repo.listActiveSessions(db, caller.id);
      return { items: rows.map((row) => sessionView(row, caller.sessionId)) };
    },

    /**
     * Revokes one Better Auth session of the caller and closes its WebSockets.
     *
     * Preconditions: the session belongs to the caller.
     * Postconditions: the row is deleted; realtime sockets for that session receive `session_revoked`.
     *
     * @param caller - Authenticated account.
     * @param sessionId - Session id to revoke.
     */
    async revokeSession(caller: AuthenticatedAccount, sessionId: string): Promise<void> {
      const existing = await repo.findActiveSession(db, caller.id, sessionId);
      if (existing === null) {
        throw new ProblemError('not_found');
      }
      const deleted = await repo.deleteSession(db, caller.id, sessionId);
      if (deleted === null) {
        throw new ProblemError('not_found');
      }
      await withContext(db, { principal: account(caller.id) }, (tx) =>
        repo.recordSecurityEvent(tx, caller.id, 'session_revoked'),
      );
      hooks.onSessionRevoked?.(sessionId);
    },

    /**
     * Revokes every other Better Auth session of the caller (keeps the current one).
     *
     * Preconditions: authenticated.
     * Postconditions: other session rows are deleted and their WebSockets are closed.
     *
     * @param caller - Authenticated account.
     */
    async revokeOtherSessions(caller: AuthenticatedAccount): Promise<void> {
      const deleted = await repo.deleteOtherSessions(db, caller.id, caller.sessionId);
      if (deleted.length > 0) {
        await withContext(db, { principal: account(caller.id) }, (tx) =>
          repo.recordSecurityEvent(tx, caller.id, 'session_revoked', null),
        );
        for (const sessionId of deleted) {
          hooks.onSessionRevoked?.(sessionId);
        }
      }
    },

    /**
     * Confirms identity and opens a five-minute reauthentication window on the current session.
     *
     * Preconditions: password accounts must send the password; external-only accounts may send `{}`.
     * Postconditions: `auth_sessions.fresh_until` is set to now + 5 minutes.
     *
     * @param caller - Authenticated account.
     * @param body - Password when the account has a credential.
     * @returns The new freshness deadline.
     */
    async reauthenticate(
      caller: AuthenticatedAccount,
      body: ReauthenticateRequest,
    ): Promise<ReauthenticateResponse> {
      const credential = await repo.findPasswordCredential(db, caller.id);
      if (credential !== null) {
        if (body.password === undefined) {
          throw new ProblemError('validation_failed', {
            errors: [
              {
                path: 'body.password',
                code: 'required',
                message: 'Password is required to confirm identity',
              },
            ],
          });
        }
        const ok = await verify(credential.password, body.password);
        if (!ok) {
          throw new ProblemError('forbidden', {
            detail: 'The password is not correct',
          });
        }
      }
      const freshUntil = new Date(Date.now() + FRESH_WINDOW_MS);
      const stored = await repo.setSessionFreshUntil(db, caller.sessionId, freshUntil);
      if (stored === null) {
        throw new ProblemError('unauthenticated');
      }
      await withContext(db, { principal: account(caller.id) }, (tx) =>
        repo.recordSecurityEvent(tx, caller.id, 'reauthenticated'),
      );
      return { freshUntil: stored.toISOString() };
    },

    /**
     * Updates display name, language, theme and the last family and house used (quick house switch).
     *
     * @param caller - Authenticated account.
     * @param patch - Validated request body.
     * @returns The updated `GET /me` response.
     * @throws ProblemError `validation_failed` when the family or house is not accessible to the caller.
     */
    async updateProfile(caller: AuthenticatedAccount, patch: UpdateProfileRequest): Promise<Me> {
      const current = await withContext(db, { principal: account(caller.id) }, async (tx) => {
        await repo.ensureProfile(tx, caller.id, caller.name);
        return repo.findProfile(tx, caller.id);
      });
      const familyId =
        patch.lastFamilyId === undefined ? (current?.lastFamilyId ?? null) : patch.lastFamilyId;
      if (patch.lastFamilyId !== undefined && patch.lastFamilyId !== null) {
        if ((await tenancy.resolveTenant(caller.id, patch.lastFamilyId)) === null) {
          throw new ProblemError('validation_failed', {
            errors: [{ path: 'body.lastFamilyId', code: 'not_accessible', message: 'Family not accessible' }],
          });
        }
      }
      if (patch.lastHouseId !== undefined && patch.lastHouseId !== null) {
        if (familyId === null || !(await tenancy.houseVisible(caller.id, familyId, patch.lastHouseId))) {
          throw new ProblemError('validation_failed', {
            errors: [
              {
                path: 'body.lastHouseId',
                code: 'not_accessible',
                message: 'House not accessible in the family',
              },
            ],
          });
        }
      }
      await withContext(db, { principal: account(caller.id) }, async (tx) => {
        await repo.updateProfile(tx, caller.id, {
          ...(patch.displayName === undefined ? {} : { displayName: patch.displayName }),
          ...(patch.locale === undefined ? {} : { locale: patch.locale }),
          ...(patch.theme === undefined ? {} : { theme: patch.theme }),
          ...(patch.lastFamilyId === undefined ? {} : { lastFamilyId: patch.lastFamilyId }),
          ...(patch.lastHouseId === undefined ? {} : { lastHouseId: patch.lastHouseId }),
          ...(patch.lastFamilyId !== undefined && patch.lastHouseId === undefined
            ? { lastHouseId: null }
            : {}),
        });
        await recordAudit(tx, {
          familyId: null,
          actor: { kind: 'account', id: caller.id },
          action: 'identity.profile.updated',
          outcome: 'success',
        });
      });
      return getMe(caller);
    },
  };
}

/** Identity service interface. */
export type IdentityService = ReturnType<typeof createIdentityService>;
