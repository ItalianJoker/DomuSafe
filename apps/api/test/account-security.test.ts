import type {
  AccountSessionList,
  OwnershipTransfer,
  ProblemDetails,
  ReauthenticateResponse,
} from '@domusafe/contracts';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'una-password-lunga-42';

let ctx: TestApp;
let admin: pg.Pool;
let owner: Client;
let otherAdmin: Client;
let ownerId: string;
let otherAdminId: string;
let familyId: string;

function problem(response: LightMyRequestResponse): ProblemDetails {
  return response.json<ProblemDetails>();
}

beforeAll(async () => {
  ctx = await createTestApp();
  admin = new pg.Pool({ connectionString: ctx.database.adminUrl, max: 2 });
  owner = new Client(ctx.app);
  otherAdmin = new Client(ctx.app);
  ownerId = await owner.signUp('Alice Sicura', 'alice-sicura@example.test', PASSWORD);
  otherAdminId = await otherAdmin.signUp('Bruno Sicuro', 'bruno-sicuro@example.test', PASSWORD);

  const created = await owner.create('/api/v1/families', {
    name: 'Famiglia Sicura',
    firstHouse: { name: 'Casa principale' },
  });
  expect(created.statusCode).toBe(201);
  familyId = created.json<{ family: { id: string } }>().family.id;

  await admin.query(`insert into memberships (family_id, account_id, role) values ($1, $2, 'admin')`, [
    familyId,
    otherAdminId,
  ]);
});

afterAll(async () => {
  await admin.end();
  await ctx.close();
});

describe('account sessions and reauthentication', () => {
  it('lists the current session and revokes other sessions', async () => {
    const second = new Client(ctx.app);
    const signedIn = await second.request('POST', '/api/auth/sign-in/email', {
      body: { email: 'alice-sicura@example.test', password: PASSWORD },
    });
    expect(signedIn.statusCode).toBe(200);

    const listed = await owner.request('GET', '/api/v1/me/sessions');
    expect(listed.statusCode).toBe(200);
    const body = listed.json<AccountSessionList>();
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    expect(body.items.some((item) => item.current)).toBe(true);
    expect(body.items.every((item) => !('token' in item))).toBe(true);

    const revokeOthers = await owner.request('DELETE', '/api/v1/me/sessions');
    expect(revokeOthers.statusCode).toBe(204);

    const after = await owner.request('GET', '/api/v1/me/sessions');
    expect(after.json<AccountSessionList>().items).toHaveLength(1);
    expect(after.json<AccountSessionList>().items[0]?.current).toBe(true);

    const dead = await second.request('GET', '/api/v1/me');
    expect(dead.statusCode).toBe(401);
  });

  it('revokes a single session by id', async () => {
    const extra = new Client(ctx.app);
    expect(
      (
        await extra.request('POST', '/api/auth/sign-in/email', {
          body: { email: 'alice-sicura@example.test', password: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);

    const listed = await owner.request('GET', '/api/v1/me/sessions');
    const other = listed.json<AccountSessionList>().items.find((item) => !item.current);
    expect(other).toBeDefined();
    const revoked = await owner.request('DELETE', `/api/v1/me/sessions/${other!.id}`);
    expect(revoked.statusCode).toBe(204);
    expect((await extra.request('GET', '/api/v1/me')).statusCode).toBe(401);
  });

  it('opens a reauthentication window with the password', async () => {
    const missing = await owner.request('POST', '/api/v1/me/reauthenticate', { body: {} });
    expect(missing.statusCode).toBe(400);
    expect(problem(missing).code).toBe('validation_failed');

    const wrong = await owner.request('POST', '/api/v1/me/reauthenticate', {
      body: { password: 'password-sbagliata-99' },
    });
    expect(wrong.statusCode).toBe(403);

    const ok = await owner.request('POST', '/api/v1/me/reauthenticate', {
      body: { password: PASSWORD },
    });
    expect(ok.statusCode).toBe(200);
    const body = ok.json<ReauthenticateResponse>();
    expect(Date.parse(body.freshUntil)).toBeGreaterThan(Date.now());
  });
});

describe('ownership transfer', () => {
  it('requires two-factor, reauthentication, and moves ownership on accept', async () => {
    const blocked = await owner.create(`/api/v1/families/${familyId}/ownership-transfers`, {
      toAccountId: otherAdminId,
    });
    expect(blocked.statusCode).toBe(403);
    expect(problem(blocked).code).toBe('two_factor_setup_required');

    await owner.enableTwoFactor(PASSWORD);
    await otherAdmin.enableTwoFactor(PASSWORD);

    const needsFresh = await owner.create(`/api/v1/families/${familyId}/ownership-transfers`, {
      toAccountId: otherAdminId,
    });
    expect(needsFresh.statusCode).toBe(403);
    expect(problem(needsFresh).code).toBe('reauthentication_required');

    expect(
      (
        await owner.request('POST', '/api/v1/me/reauthenticate', {
          body: { password: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);

    const created = await owner.create(`/api/v1/families/${familyId}/ownership-transfers`, {
      toAccountId: otherAdminId,
    });
    expect(created.statusCode).toBe(201);
    const transfer = created.json<OwnershipTransfer>();
    expect(transfer).toMatchObject({
      familyId,
      fromAccountId: ownerId,
      toAccountId: otherAdminId,
      status: 'pending',
    });

    const listed = await owner.request('GET', `/api/v1/families/${familyId}/ownership-transfers`);
    expect(listed.statusCode).toBe(200);
    expect(listed.json<{ items: OwnershipTransfer[] }>().items.some((item) => item.id === transfer.id)).toBe(
      true,
    );

    const acceptBlocked = await otherAdmin.create(
      `/api/v1/families/${familyId}/ownership-transfers/${transfer.id}/accept`,
      {},
    );
    expect(acceptBlocked.statusCode).toBe(403);
    expect(problem(acceptBlocked).code).toBe('reauthentication_required');

    expect(
      (
        await otherAdmin.request('POST', '/api/v1/me/reauthenticate', {
          body: { password: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);

    const accepted = await otherAdmin.create(
      `/api/v1/families/${familyId}/ownership-transfers/${transfer.id}/accept`,
      {},
    );
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json<OwnershipTransfer>().status).toBe('accepted');

    const family = await otherAdmin.request('GET', `/api/v1/families/${familyId}`);
    expect(family.statusCode).toBe(200);
    expect(family.json<{ ownerAccountId: string }>().ownerAccountId).toBe(otherAdminId);

    const owned = await admin.query<{ owner_account_id: string }>(
      `select owner_account_id from families where id = $1`,
      [familyId],
    );
    expect(owned.rows[0]?.owner_account_id).toBe(otherAdminId);
  });
});
