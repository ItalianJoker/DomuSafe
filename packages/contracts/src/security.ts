import { z } from 'zod';
import { instantSchema, uuidSchema } from './common.js';

/**
 * One Better Auth browser session of the signed-in account (`GET /me/sessions`).
 *
 * Preconditions: the caller is authenticated.
 * Postconditions: `token` is never returned; `current` marks the session of this request.
 */
export const accountSessionSchema = z
  .object({
    id: uuidSchema,
    createdAt: instantSchema,
    expiresAt: instantSchema,
    userAgent: z.string().max(512).nullable(),
    current: z.boolean(),
  })
  .strict()
  .meta({ id: 'AccountSession' });
/** One Better Auth browser session of the signed-in account. */
export type AccountSession = z.infer<typeof accountSessionSchema>;

/** Response of `GET /me/sessions`. */
export const accountSessionListSchema = z
  .object({ items: z.array(accountSessionSchema) })
  .strict()
  .meta({ id: 'AccountSessionList' });
/** Response of `GET /me/sessions`. */
export type AccountSessionList = z.infer<typeof accountSessionListSchema>;

/** Path parameters with a session id. */
export const sessionParamsSchema = z.object({ sessionId: uuidSchema }).strict();

/**
 * Body of `POST /me/reauthenticate`.
 *
 * Provide the account password when the account signs in with email and password.
 * Accounts that only use an external provider may send an empty body.
 */
export const reauthenticateRequestSchema = z
  .object({
    password: z.string().min(1).max(128).optional(),
  })
  .strict()
  .meta({ id: 'ReauthenticateRequest' });
/** Body of `POST /me/reauthenticate`. */
export type ReauthenticateRequest = z.infer<typeof reauthenticateRequestSchema>;

/** Response of `POST /me/reauthenticate`. */
export const reauthenticateResponseSchema = z
  .object({
    freshUntil: instantSchema,
  })
  .strict()
  .meta({ id: 'ReauthenticateResponse' });
/** Response of `POST /me/reauthenticate`. */
export type ReauthenticateResponse = z.infer<typeof reauthenticateResponseSchema>;

/** Lifecycle of a family ownership transfer. */
export const ownershipTransferStatusSchema = z
  .enum(['pending', 'accepted', 'cancelled', 'expired'])
  .meta({ id: 'OwnershipTransferStatus' });
/** Lifecycle of a family ownership transfer. */
export type OwnershipTransferStatus = z.infer<typeof ownershipTransferStatusSchema>;

/**
 * An ownership transfer as returned by the API (phase 3 §6.3).
 *
 * Preconditions: create requires the owner, recent reauthentication and two-step verification.
 * Postconditions: accept moves `families.owner_account_id` in one transaction.
 */
export const ownershipTransferSchema = z
  .object({
    id: uuidSchema,
    familyId: uuidSchema,
    fromAccountId: uuidSchema,
    toAccountId: uuidSchema,
    toDisplayName: z.string(),
    fromDisplayName: z.string(),
    status: ownershipTransferStatusSchema,
    expiresAt: instantSchema,
    decidedAt: instantSchema.nullable(),
    createdAt: instantSchema,
  })
  .strict()
  .meta({ id: 'OwnershipTransfer' });
/** An ownership transfer as returned by the API. */
export type OwnershipTransfer = z.infer<typeof ownershipTransferSchema>;

/** Response of `GET /families/{familyId}/ownership-transfers`. */
export const ownershipTransferListSchema = z
  .object({ items: z.array(ownershipTransferSchema) })
  .strict()
  .meta({ id: 'OwnershipTransferList' });
/** Response of `GET /families/{familyId}/ownership-transfers`. */
export type OwnershipTransferList = z.infer<typeof ownershipTransferListSchema>;

/** Body of `POST /families/{familyId}/ownership-transfers`. */
export const createOwnershipTransferRequestSchema = z
  .object({
    toAccountId: uuidSchema,
  })
  .strict()
  .meta({ id: 'CreateOwnershipTransferRequest' });
/** Body of `POST /families/{familyId}/ownership-transfers`. */
export type CreateOwnershipTransferRequest = z.infer<typeof createOwnershipTransferRequestSchema>;

/** Path parameters with a family and an ownership transfer id. */
export const ownershipTransferParamsSchema = z
  .object({
    familyId: uuidSchema,
    transferId: uuidSchema,
  })
  .strict();
