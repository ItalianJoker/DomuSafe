import { z } from 'zod';
import { MEMBER_ROLES } from './access.js';
import { base64UrlSchema, instantSchema, pageSchema, uuidSchema, uuidV7Schema } from './common.js';
import { PUBLIC_TOKEN } from './print.js';
import { memberRoleSchema } from './tenancy.js';

/** How an invitation is shared with the invitee. */
export const INVITATION_DELIVERIES = ['link', 'qr', 'email'] as const;
/** Delivery channel of an invitation. */
export type InvitationDelivery = (typeof INVITATION_DELIVERIES)[number];

/** Derived lifecycle of an invitation. */
export const INVITATION_STATUSES = ['pending', 'used', 'revoked', 'expired'] as const;
/** Lifecycle status of an invitation. */
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** Roles that may be offered through an invitation (owner is never invited). */
export const INVITABLE_ROLES = MEMBER_ROLES.filter((role) => role !== 'admin') as unknown as [
  'parent',
  'child',
  'caregiver',
  'guest',
];
/** A role that may appear on an invitation. Design also allows `admin`; kept for contract parity. */
export const invitableRoleSchema = z
  .enum(['admin', 'parent', 'child', 'caregiver', 'guest'])
  .meta({ id: 'InvitableRole' });

const invitationDeliverySchema = z.enum(INVITATION_DELIVERIES);
const invitationStatusSchema = z.enum(INVITATION_STATUSES);

/** One scope version sealed into the invitation key package. */
export const invitationScopeRefSchema = z
  .object({
    scopeId: uuidSchema,
    version: z.int().min(1),
  })
  .strict()
  .meta({ id: 'InvitationScopeRef' });
/** One scope version sealed into the invitation key package. */
export type InvitationScopeRef = z.infer<typeof invitationScopeRefSchema>;

/** Invitation as returned to family managers (no key package). */
export const invitationSchema = z
  .object({
    id: uuidV7Schema,
    familyId: uuidSchema,
    role: invitableRoleSchema,
    allHouses: z.boolean(),
    houseIds: z.array(uuidSchema),
    allResidents: z.boolean(),
    residentIds: z.array(uuidSchema),
    membershipExpiresAt: instantSchema.nullable(),
    keyPackageScopes: z.array(invitationScopeRefSchema),
    delivery: invitationDeliverySchema,
    email: z.email().nullable(),
    expiresAt: instantSchema,
    status: invitationStatusSchema,
    usedAt: instantSchema.nullable(),
    revokedAt: instantSchema.nullable(),
    version: z.int().min(1),
    createdAt: instantSchema,
    updatedAt: instantSchema,
  })
  .strict()
  .meta({ id: 'Invitation' });
/** Invitation as returned to family managers. */
export type Invitation = z.infer<typeof invitationSchema>;

/** Paginated list of invitations. */
export const invitationPageSchema = pageSchema(invitationSchema).meta({ id: 'InvitationPage' });

/** Body of `POST /families/{familyId}/invitations`. */
export const createInvitationRequestSchema = z
  .object({
    id: uuidV7Schema,
    role: invitableRoleSchema,
    allHouses: z.boolean(),
    houseIds: z.array(uuidSchema).max(500),
    allResidents: z.boolean(),
    residentIds: z.array(uuidSchema).max(500),
    membershipExpiresAt: instantSchema.nullable(),
    expiresAt: instantSchema,
    tokenHash: base64UrlSchema,
    keyPackage: base64UrlSchema,
    keyPackageScopes: z.array(invitationScopeRefSchema).max(200),
    delivery: invitationDeliverySchema,
    email: z.email().nullable(),
  })
  .strict()
  .refine(
    (value) =>
      (value.allHouses && value.houseIds.length === 0) || (!value.allHouses && value.houseIds.length > 0),
    'House scope must be either all houses or a non-empty list',
  )
  .refine(
    (value) => !value.allResidents || value.residentIds.length === 0,
    'All-residents invitations must not list specific residents',
  )
  .refine(
    (value) =>
      value.role !== 'caregiver' || (!value.allHouses && !value.allResidents && value.residentIds.length > 0),
    'Caregivers need specific houses and residents',
  )
  .refine(
    (value) => value.role !== 'guest' || value.membershipExpiresAt !== null,
    'Guests need a membership expiry',
  )
  .refine((value) => value.delivery !== 'email' || value.email !== null, 'Email delivery requires an address')
  .refine(
    (value) => value.delivery === 'email' || value.email === null,
    'Email is only set for email delivery',
  )
  .meta({ id: 'CreateInvitationRequest' });
/** Body of `POST /families/{familyId}/invitations`. */
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

/** Path parameters of a family invitation. */
export const invitationParamsSchema = z.object({ familyId: uuidSchema, invitationId: uuidV7Schema }).strict();

/** Public invitation token in the path (same shape as printed codes). */
export const publicInvitationTokenParamsSchema = z.object({ token: z.string().regex(PUBLIC_TOKEN) }).strict();

/** Public preview and key package for `GET /public/invitations/{token}`. */
export const publicInvitationSchema = z
  .object({
    id: uuidV7Schema,
    familyId: uuidSchema,
    familyName: z.string().min(1).max(120),
    role: invitableRoleSchema,
    allHouses: z.boolean(),
    houseIds: z.array(uuidSchema),
    allResidents: z.boolean(),
    residentIds: z.array(uuidSchema),
    membershipExpiresAt: instantSchema.nullable(),
    expiresAt: instantSchema,
    status: z.literal('pending'),
    keyPackage: base64UrlSchema,
    keyPackageScopes: z.array(invitationScopeRefSchema),
  })
  .strict()
  .meta({ id: 'PublicInvitation' });
/** Public invitation preview. */
export type PublicInvitation = z.infer<typeof publicInvitationSchema>;

/** One grant the invitee creates for their own public key. */
export const acceptInvitationGrantSchema = z
  .object({
    scopeId: uuidSchema,
    version: z.int().min(1),
    grantBlob: base64UrlSchema,
  })
  .strict()
  .meta({ id: 'AcceptInvitationGrant' });

/** Body of `POST /invitations/accept`. */
export const acceptInvitationRequestSchema = z
  .object({
    token: z.string().regex(PUBLIC_TOKEN),
    grants: z.array(acceptInvitationGrantSchema).max(200),
  })
  .strict()
  .meta({ id: 'AcceptInvitationRequest' });
/** Body of `POST /invitations/accept`. */
export type AcceptInvitationRequest = z.infer<typeof acceptInvitationRequestSchema>;

/** Response of `POST /invitations/accept`. */
export const acceptInvitationResponseSchema = z
  .object({
    familyId: uuidSchema,
    membershipId: uuidSchema,
    role: memberRoleSchema,
  })
  .strict()
  .meta({ id: 'AcceptInvitationResponse' });
/** Response of `POST /invitations/accept`. */
export type AcceptInvitationResponse = z.infer<typeof acceptInvitationResponseSchema>;
