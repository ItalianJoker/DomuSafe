import {
  aad,
  importAesKey,
  randomBytes,
  sealEnvelope,
  sha256,
  toBase64Url,
  utf8,
  uuidv7,
} from '@domusafe/crypto';
import type { CreateInvitationRequest, InvitationDelivery, MemberRole } from '@domusafe/contracts';

/** Material the browser keeps so the invitee can open the key package. */
export interface MintedInvitation {
  readonly request: CreateInvitationRequest;
  /** Raw token for the URL path. */
  readonly token: string;
  /** Invitation key for the URL fragment. */
  readonly inviteKey: string;
}

/**
 * Builds a create-invitation body and the URL secrets (`token` + `K_inv`).
 *
 * Preconditions: role and scopes already match membership rules (guest expiry, house lists).
 * Postconditions: `tokenHash` is SHA-256 of `token`; `keyPackage` is DS-ENV under `K_inv`.
 * Data contract: empty package payload when there are no scope keys to forward yet.
 *
 * @param input - Role, scopes, delivery and expiry chosen in the form.
 * @returns Body for `POST /invitations` plus secrets for the share link.
 */
export async function mintInvitation(input: {
  readonly role: Exclude<MemberRole, never>;
  readonly allHouses: boolean;
  readonly houseIds: readonly string[];
  readonly allResidents: boolean;
  readonly residentIds: readonly string[];
  readonly membershipExpiresAt: string | null;
  readonly expiresAt: string;
  readonly delivery: InvitationDelivery;
  readonly email: string | null;
}): Promise<MintedInvitation> {
  const id = uuidv7();
  const tokenBytes = randomBytes(16);
  const token = toBase64Url(tokenBytes);
  const inviteKeyBytes = randomBytes(32);
  const inviteKey = toBase64Url(inviteKeyBytes);
  const tokenHash = toBase64Url(await sha256(utf8(token)));
  const key = await importAesKey(inviteKeyBytes);
  // Empty JSON object: no scope keys yet; package still binds AAD to the invitation id.
  const keyPackage = toBase64Url(await sealEnvelope(key, utf8('{}'), aad.invitePackage(id)));
  return {
    token,
    inviteKey,
    request: {
      id,
      role: input.role,
      allHouses: input.allHouses,
      houseIds: [...input.houseIds],
      allResidents: input.allResidents,
      residentIds: [...input.residentIds],
      membershipExpiresAt: input.membershipExpiresAt,
      expiresAt: input.expiresAt,
      tokenHash,
      keyPackage,
      keyPackageScopes: [],
      delivery: input.delivery,
      email: input.email,
    },
  };
}

/**
 * Absolute invite address with the package key in the fragment.
 *
 * @param origin - Page origin.
 * @param token - Raw invitation token.
 * @param inviteKey - Base64url `K_inv`.
 * @returns Shareable URL.
 */
export function invitationUrl(origin: string, token: string, inviteKey: string): string {
  return `${new URL(`/i/${token}`, origin).toString()}#${inviteKey}`;
}

/** sessionStorage key used to resume an invite after sign-in or registration. */
export const INVITE_RESUME_KEY = 'domusafe.invite.resume';

/**
 * Remembers the current invite path (including fragment) before leaving for access screens.
 *
 * @param pathWithHash - `pathname` + `hash` of `/i/...#...`.
 */
export function rememberInviteResume(pathWithHash: string): void {
  try {
    sessionStorage.setItem(INVITE_RESUME_KEY, pathWithHash);
  } catch {
    // Private mode may block storage; the person can reopen the link.
  }
}

/**
 * Reads and clears a remembered invite resume path.
 *
 * @returns The path with hash, or `null`.
 */
export function takeInviteResume(): string | null {
  try {
    const value = sessionStorage.getItem(INVITE_RESUME_KEY);
    if (value === null || value.length === 0) {
      return null;
    }
    sessionStorage.removeItem(INVITE_RESUME_KEY);
    return value;
  } catch {
    return null;
  }
}
