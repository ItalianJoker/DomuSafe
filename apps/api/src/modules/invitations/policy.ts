import { can, type CreateInvitationRequest, type MemberRole } from '@domusafe/contracts';
import { ProblemError } from '../../http/problem.js';
import type { TenantContext } from '../../types.js';

const MAX_INVITE_TTL_MS = 14 * 86_400_000;

/**
 * Normalises and validates an invitation create body against role permissions and membership rules.
 *
 * Preconditions: `input` passed the Zod schema; `tenant` is the caller's membership.
 * Postconditions: guest/caregiver scopes are restricted; parents may only invite guests.
 * Data contract: returned fields are ready to persist.
 *
 * @param input - Validated create body.
 * @param tenant - Caller tenancy.
 * @param now - Current time.
 * @returns The normalised create payload.
 */
export function normalizeCreateInvitation(
  input: CreateInvitationRequest,
  tenant: TenantContext,
  now: Date,
): CreateInvitationRequest {
  if (input.role !== 'guest') {
    if (
      !can(
        { role: tenant.role, isOwner: tenant.isOwner, vaultFamilyConcession: tenant.vaultFamily },
        'invitations.create',
      )
    ) {
      throw new ProblemError('forbidden');
    }
  }
  const expiresAt = new Date(input.expiresAt);
  if (!(expiresAt > now) || expiresAt.getTime() - now.getTime() > MAX_INVITE_TTL_MS) {
    throw new ProblemError('domain_rule_violated', {
      detail: 'An invitation must expire within 14 days from now',
    });
  }
  if (input.role === 'guest' || input.role === 'caregiver') {
    if (input.allHouses || input.allResidents) {
      throw new ProblemError('domain_rule_violated', {
        detail: 'Guests and caregivers must be limited to specific houses and residents',
      });
    }
  }
  if (input.role === 'guest') {
    const membershipExpiresAt =
      input.membershipExpiresAt === null ? null : new Date(input.membershipExpiresAt);
    if (membershipExpiresAt === null || membershipExpiresAt <= now) {
      throw new ProblemError('domain_rule_violated', {
        detail: 'Guests need a membership expiry date in the future',
      });
    }
  }
  return {
    ...input,
    allHouses: input.role === 'guest' || input.role === 'caregiver' ? false : input.allHouses,
    allResidents: input.role === 'guest' || input.role === 'caregiver' ? false : input.allResidents,
  };
}

/**
 * Whether the caller's role may manage invitations at all (`create` or `create_guest`).
 *
 * @param role - Family role.
 * @param isOwner - Whether the caller owns the family.
 * @param vaultFamily - Family-vault concession (unused for invite permissions).
 * @returns True when list/create/revoke are reachable.
 */
export function canManageInvitations(role: MemberRole, isOwner: boolean, vaultFamily: boolean): boolean {
  const subject = { role, isOwner, vaultFamilyConcession: vaultFamily };
  return can(subject, 'invitations.create') || can(subject, 'invitations.create_guest');
}
