import {
  accountProfiles,
  authAccounts,
  authSessions,
  securityEvents,
  type Database,
  type Transaction,
} from '@domusafe/db';
import { and, asc, eq, gt, ne, sql } from 'drizzle-orm';

/** Account profile row. */
export type ProfileRow = typeof accountProfiles.$inferSelect;
/** Better Auth session row without the secret token. */
export interface SessionMetaRow {
  readonly id: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly userAgent: string | null;
  readonly token: string;
}
/** Credential password hash for the account, when present. */
export interface PasswordCredentialRow {
  readonly id: string;
  readonly password: string;
}

/**
 * Creates the profile of an account when missing.
 *
 * @param tx - Transaction with the account principal.
 * @param accountId - Account id.
 * @param displayName - Initial display name (the name given at registration).
 */
export async function ensureProfile(tx: Transaction, accountId: string, displayName: string): Promise<void> {
  await tx
    .insert(accountProfiles)
    .values({ accountId, displayName: displayName.slice(0, 80) })
    .onConflictDoNothing({ target: accountProfiles.accountId });
}

/**
 * Reads the profile of the transaction's account.
 *
 * @param tx - Transaction with the account principal.
 * @param accountId - Account id.
 * @returns The profile, or `null`.
 */
export async function findProfile(tx: Transaction, accountId: string): Promise<ProfileRow | null> {
  const [row] = await tx.select().from(accountProfiles).where(eq(accountProfiles.accountId, accountId));
  return row ?? null;
}

/**
 * Updates profile columns.
 *
 * @param tx - Transaction with the account principal.
 * @param accountId - Account id.
 * @param patch - Columns to change.
 * @returns The updated profile.
 */
export async function updateProfile(
  tx: Transaction,
  accountId: string,
  patch: Partial<Pick<ProfileRow, 'displayName' | 'locale' | 'theme' | 'lastFamilyId' | 'lastHouseId'>>,
): Promise<ProfileRow | null> {
  const [row] = await tx
    .update(accountProfiles)
    .set(patch)
    .where(eq(accountProfiles.accountId, accountId))
    .returning();
  return row ?? null;
}

/**
 * Whether the account can sign in with a password (two-factor authentication is then mandatory for
 * administration; OIDC sign-ins delegate the second factor to the identity provider).
 *
 * @param db - Database (identity tables have no RLS).
 * @param accountId - Account id.
 * @returns `true` when a `credential` provider link exists.
 */
export async function hasPasswordCredential(db: Database, accountId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: authAccounts.id })
    .from(authAccounts)
    .where(and(eq(authAccounts.userId, accountId), eq(authAccounts.providerId, 'credential')))
    .limit(1);
  return row !== undefined;
}

/**
 * Reads the password credential hash of an account.
 *
 * @param db - Database (identity tables have no RLS).
 * @param accountId - Account id.
 * @returns The credential id and Argon2id hash, or `null`.
 */
export async function findPasswordCredential(
  db: Database,
  accountId: string,
): Promise<PasswordCredentialRow | null> {
  const [row] = await db
    .select({ id: authAccounts.id, password: authAccounts.password })
    .from(authAccounts)
    .where(and(eq(authAccounts.userId, accountId), eq(authAccounts.providerId, 'credential')))
    .limit(1);
  if (row === undefined || row.password === null) {
    return null;
  }
  return { id: row.id, password: row.password };
}

/**
 * Lists active Better Auth sessions of an account, oldest first.
 *
 * @param db - Database.
 * @param accountId - Account id.
 * @returns Sessions that have not expired (includes the secret token for revoke).
 */
export async function listActiveSessions(db: Database, accountId: string): Promise<SessionMetaRow[]> {
  return db
    .select({
      id: authSessions.id,
      createdAt: authSessions.createdAt,
      expiresAt: authSessions.expiresAt,
      userAgent: authSessions.userAgent,
      token: authSessions.token,
    })
    .from(authSessions)
    .where(and(eq(authSessions.userId, accountId), gt(authSessions.expiresAt, sql`now()`)))
    .orderBy(asc(authSessions.createdAt), asc(authSessions.id));
}

/**
 * Reads one active session of an account.
 *
 * @param db - Database.
 * @param accountId - Account id.
 * @param sessionId - Session id.
 * @returns The session, or `null`.
 */
export async function findActiveSession(
  db: Database,
  accountId: string,
  sessionId: string,
): Promise<SessionMetaRow | null> {
  const [row] = await db
    .select({
      id: authSessions.id,
      createdAt: authSessions.createdAt,
      expiresAt: authSessions.expiresAt,
      userAgent: authSessions.userAgent,
      token: authSessions.token,
    })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.userId, accountId),
        eq(authSessions.id, sessionId),
        gt(authSessions.expiresAt, sql`now()`),
      ),
    );
  return row ?? null;
}

/**
 * Deletes one session of an account by id.
 *
 * @param db - Database.
 * @param accountId - Account id.
 * @param sessionId - Session id.
 * @returns The deleted session id, or `null` when absent.
 */
export async function deleteSession(
  db: Database,
  accountId: string,
  sessionId: string,
): Promise<string | null> {
  const [row] = await db
    .delete(authSessions)
    .where(and(eq(authSessions.userId, accountId), eq(authSessions.id, sessionId)))
    .returning({ id: authSessions.id });
  return row?.id ?? null;
}

/**
 * Deletes every session of an account except the current one.
 *
 * @param db - Database.
 * @param accountId - Account id.
 * @param currentSessionId - Session to keep.
 * @returns Ids of the deleted sessions.
 */
export async function deleteOtherSessions(
  db: Database,
  accountId: string,
  currentSessionId: string,
): Promise<string[]> {
  const rows = await db
    .delete(authSessions)
    .where(and(eq(authSessions.userId, accountId), ne(authSessions.id, currentSessionId)))
    .returning({ id: authSessions.id });
  return rows.map((row) => row.id);
}

/**
 * Sets the recent-reauthentication window on a session (`fresh_until`).
 *
 * @param db - Database.
 * @param sessionId - Session id.
 * @param freshUntil - Instant until which sensitive actions are allowed.
 * @returns The updated `freshUntil`, or `null` when the session is gone.
 */
export async function setSessionFreshUntil(
  db: Database,
  sessionId: string,
  freshUntil: Date,
): Promise<Date | null> {
  const [row] = await db
    .update(authSessions)
    .set({ freshUntil })
    .where(eq(authSessions.id, sessionId))
    .returning({ freshUntil: authSessions.freshUntil });
  return row?.freshUntil ?? null;
}

/**
 * Reads whether a session still has a valid reauthentication window.
 *
 * @param db - Database.
 * @param sessionId - Session id.
 * @returns `true` when `fresh_until` is in the future.
 */
export async function isSessionFresh(db: Database, sessionId: string): Promise<boolean> {
  const [row] = await db
    .select({ freshUntil: authSessions.freshUntil })
    .from(authSessions)
    .where(eq(authSessions.id, sessionId));
  return row?.freshUntil !== undefined && row.freshUntil !== null && row.freshUntil.getTime() > Date.now();
}

/**
 * Appends a security event for the account (IP stays null; only security_events may store it).
 *
 * @param tx - Transaction with the account principal.
 * @param accountId - Account id.
 * @param kind - Closed catalogue kind.
 * @param userAgent - Optional user agent string.
 */
export async function recordSecurityEvent(
  tx: Transaction,
  accountId: string,
  kind: typeof securityEvents.$inferInsert.kind,
  userAgent: string | null = null,
): Promise<void> {
  await tx.insert(securityEvents).values({
    accountId,
    kind,
    ...(userAgent === null ? {} : { userAgent }),
  });
}
