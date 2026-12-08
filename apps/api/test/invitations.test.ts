import { createHash } from 'node:crypto';
import type {
  Family,
  House,
  Invitation,
  Membership,
  ProblemDetails,
  PublicInvitation,
} from '@domusafe/contracts';
import { aad, importAesKey, randomBytes, sealEnvelope, toBase64Url, utf8, uuidv7 } from '@domusafe/crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'una-password-lunga-42';

let ctx: TestApp;
let alice: Client;
let bob: Client;
let carol: Client;
let aliceId: string;
let bobId: string;
let family: Family;
let firstHouse: House;

function problem(response: LightMyRequestResponse): ProblemDetails {
  expect(String(response.headers['content-type'])).toContain('application/problem+json');
  return response.json<ProblemDetails>();
}

async function mintInvite(input: {
  readonly role: 'parent' | 'child' | 'guest';
  readonly allHouses: boolean;
  readonly houseIds: string[];
  readonly allResidents: boolean;
  readonly membershipExpiresAt: string | null;
  readonly expiresAt: string;
}): Promise<{ body: Record<string, unknown>; token: string }> {
  const id = uuidv7();
  const token = toBase64Url(randomBytes(16));
  const inviteKey = randomBytes(32);
  const tokenHash = toBase64Url(createHash('sha256').update(token).digest());
  const keyPackage = toBase64Url(
    await sealEnvelope(await importAesKey(inviteKey), utf8('{}'), aad.invitePackage(id)),
  );
  return {
    token,
    body: {
      id,
      role: input.role,
      allHouses: input.allHouses,
      houseIds: input.houseIds,
      allResidents: input.allResidents,
      residentIds: [],
      membershipExpiresAt: input.membershipExpiresAt,
      expiresAt: input.expiresAt,
      tokenHash,
      keyPackage,
      keyPackageScopes: [],
      delivery: 'link',
      email: null,
    },
  };
}

beforeAll(async () => {
  ctx = await createTestApp();
  alice = new Client(ctx.app);
  bob = new Client(ctx.app);
  carol = new Client(ctx.app);
  aliceId = await alice.signUp('Alice Rossi', 'alice-invite@example.test', PASSWORD);
  bobId = await bob.signUp('Bob Bianchi', 'bob-invite@example.test', PASSWORD);
  await carol.signUp('Carol Verdi', 'carol-invite@example.test', PASSWORD);
  const created = await alice.create('/api/v1/families', {
    name: 'Famiglia Inviti',
    firstHouse: { name: 'Casa' },
  });
  expect(created.statusCode).toBe(201);
  const body = created.json<{ family: Family; house: House }>();
  family = body.family;
  firstHouse = body.house;
  // Non-guest invitations use the administrator permission and require two-step verification.
  await alice.enableTwoFactor(PASSWORD);
});

afterAll(async () => {
  await ctx.close();
});

describe('family invitations', () => {
  it('lets an administrator create a parent invite, and the invitee accept without SQL', async () => {
    const expiresAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const minted = await mintInvite({
      role: 'parent',
      allHouses: true,
      houseIds: [],
      allResidents: true,
      membershipExpiresAt: null,
      expiresAt,
    });
    const created = await alice.create(`/api/v1/families/${family.id}/invitations`, minted.body);
    expect(created.statusCode).toBe(201);
    const invitation = created.json<Invitation>();
    expect(invitation).toMatchObject({
      role: 'parent',
      status: 'pending',
      delivery: 'link',
      keyPackageScopes: [],
    });

    const anon = new Client(ctx.app);
    const preview = await anon.request('GET', `/api/v1/public/invitations/${minted.token}`, {
      csrf: false,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json<PublicInvitation>()).toMatchObject({
      id: invitation.id,
      familyId: family.id,
      familyName: family.name,
      role: 'parent',
      status: 'pending',
    });

    const accepted = await bob.create('/api/v1/invitations/accept', {
      token: minted.token,
      grants: [],
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      familyId: family.id,
      role: 'parent',
    });

    const asBob = (await bob.request('GET', `/api/v1/families/${family.id}`)).json<Family>();
    expect(asBob.role).toBe('parent');
    const members = (await alice.request('GET', `/api/v1/families/${family.id}/members`)).json<{
      items: Membership[];
    }>().items;
    expect(members.map((member) => [member.accountId, member.role]).sort()).toEqual(
      [
        [aliceId, 'admin'],
        [bobId, 'parent'],
      ].sort(),
    );

    const reused = await carol.create('/api/v1/invitations/accept', {
      token: minted.token,
      grants: [],
    });
    expect(problem(reused).code).toBe('gone');
  });

  it('denies a parent creating a non-guest invitation', async () => {
    const expiresAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const guestExpiry = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const guestMint = await mintInvite({
      role: 'guest',
      allHouses: false,
      houseIds: [firstHouse.id],
      allResidents: false,
      membershipExpiresAt: guestExpiry,
      expiresAt,
    });
    expect((await bob.create(`/api/v1/families/${family.id}/invitations`, guestMint.body)).statusCode).toBe(
      201,
    );

    const parentMint = await mintInvite({
      role: 'child',
      allHouses: true,
      houseIds: [],
      allResidents: true,
      membershipExpiresAt: null,
      expiresAt,
    });
    expect(problem(await bob.create(`/api/v1/families/${family.id}/invitations`, parentMint.body)).code).toBe(
      'forbidden',
    );
  });

  it('denies children listing invitations and revokes pending ones', async () => {
    const expiresAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const childInvite = await mintInvite({
      role: 'child',
      allHouses: true,
      houseIds: [],
      allResidents: true,
      membershipExpiresAt: null,
      expiresAt,
    });
    expect(
      (await alice.create(`/api/v1/families/${family.id}/invitations`, childInvite.body)).statusCode,
    ).toBe(201);
    expect(
      (await carol.create('/api/v1/invitations/accept', { token: childInvite.token, grants: [] })).statusCode,
    ).toBe(200);
    expect(problem(await carol.request('GET', `/api/v1/families/${family.id}/invitations`)).code).toBe(
      'forbidden',
    );

    const minted = await mintInvite({
      role: 'child',
      allHouses: true,
      houseIds: [],
      allResidents: true,
      membershipExpiresAt: null,
      expiresAt,
    });
    const created = await alice.create(`/api/v1/families/${family.id}/invitations`, minted.body);
    const invitation = created.json<Invitation>();
    const revoked = await alice.request(
      'DELETE',
      `/api/v1/families/${family.id}/invitations/${invitation.id}`,
      { headers: { 'if-match': `"${String(invitation.version)}"` } },
    );
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json<Invitation>().status).toBe('revoked');
    expect(
      problem(
        await new Client(ctx.app).request('GET', `/api/v1/public/invitations/${minted.token}`, {
          csrf: false,
        }),
      ).code,
    ).toBe('gone');
  });

  it('rejects unknown invitation tokens', async () => {
    const token = toBase64Url(randomBytes(16));
    expect(
      problem(
        await new Client(ctx.app).request('GET', `/api/v1/public/invitations/${token}`, { csrf: false }),
      ).code,
    ).toBe('not_found');
  });
});
