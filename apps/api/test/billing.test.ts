import type { BillingStatus, ProblemDetails, StartTrialResponse } from '@domusafe/contracts';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'una-password-lunga-42';

let ctx: TestApp;
let admin: pg.Pool;
let owner: Client;
let otherOwner: Client;
let parent: Client;
let ownerId: string;
let familyId: string;
let secondFamilyId: string;

function problem(response: LightMyRequestResponse): ProblemDetails {
  return response.json<ProblemDetails>();
}

function billingUrl(id: string = familyId): string {
  return `/api/v1/families/${id}/billing`;
}

function trialUrl(id: string = familyId): string {
  return `${billingUrl(id)}/trial`;
}

beforeAll(async () => {
  ctx = await createTestApp();
  admin = new pg.Pool({ connectionString: ctx.database.adminUrl, max: 2 });
  owner = new Client(ctx.app);
  otherOwner = new Client(ctx.app);
  parent = new Client(ctx.app);
  ownerId = await owner.signUp('Alice Piano', 'alice-piano@example.test', PASSWORD);
  const parentId = await parent.signUp('Paolo Piano', 'paolo-piano@example.test', PASSWORD);
  await otherOwner.signUp('Bruno Piano', 'bruno-piano@example.test', PASSWORD);

  const created = await owner.create('/api/v1/families', {
    name: 'Famiglia Piano',
    firstHouse: { name: 'Casa principale' },
  });
  expect(created.statusCode).toBe(201);
  familyId = created.json<{ family: { id: string } }>().family.id;

  await admin.query(`insert into memberships (family_id, account_id, role) values ($1, $2, 'parent')`, [
    familyId,
    parentId,
  ]);

  const second = await otherOwner.create('/api/v1/families', {
    name: 'Altra famiglia',
    firstHouse: { name: 'Altra casa' },
  });
  expect(second.statusCode).toBe(201);
  secondFamilyId = second.json<{ family: { id: string } }>().family.id;
});

afterAll(async () => {
  await admin.end();
  await ctx.close();
});

describe('billing status and Premium trial', () => {
  it('requires two-factor for administrators before reading billing', async () => {
    const blocked = await owner.request('GET', billingUrl());
    expect(blocked.statusCode).toBe(403);
    expect(problem(blocked).code).toBe('two_factor_setup_required');
    expect(problem(await parent.request('GET', billingUrl())).code).toBe('forbidden');
  });

  it('shows Free plan with trial eligible for the owner after two-factor setup', async () => {
    await owner.enableTwoFactor(PASSWORD);
    const status = await owner.request('GET', billingUrl());
    expect(status.statusCode).toBe(200);
    const body = status.json<BillingStatus>();
    expect(body).toMatchObject({
      familyId,
      paidPlan: 'free',
      planSource: 'default',
      canStartTrial: true,
      trial: null,
      effectivePlan: { tier: 'free', source: 'paid', watermark: true },
      limits: { houses: 1, residents: 1, pets: 1 },
      usage: { houses: 1, residents: 0, pets: 0 },
    });
    expect(body.features).toEqual([]);
  });

  it('starts the trial once, unlocks Premium features, and rejects a second start', async () => {
    const brandingBefore = await owner.request('GET', `/api/v1/families/${familyId}/branding`);
    expect(brandingBefore.statusCode).toBe(403);
    expect(problem(brandingBefore).code).toBe('plan_required');
    expect(problem(brandingBefore).requiredPlan).toBe('premium');

    const started = await owner.create(trialUrl(), undefined);
    expect(started.statusCode).toBe(201);
    const trial = started.json<StartTrialResponse>();
    expect(trial.familyId).toBe(familyId);
    expect(trial.effectivePlan).toBe('premium');
    expect(Date.parse(trial.endsAt) - Date.parse(trial.startedAt)).toBe(30 * 86_400_000);

    const status = await owner.request('GET', billingUrl());
    expect(status.statusCode).toBe(200);
    const body = status.json<BillingStatus>();
    expect(body.canStartTrial).toBe(false);
    expect(body.paidPlan).toBe('free');
    expect(body.effectivePlan).toMatchObject({
      tier: 'premium',
      source: 'trial',
      watermark: false,
    });
    expect(body.trial).toMatchObject({
      familyId,
      activeOnThisFamily: true,
      startedAt: trial.startedAt,
      endsAt: trial.endsAt,
    });
    expect(body.features).toContain('branding');
    expect(body.features).toContain('taxes');
    expect(body.limits).toEqual({ houses: null, residents: null, pets: null });

    const branding = await owner.request('GET', `/api/v1/families/${familyId}/branding`);
    expect(branding.statusCode).toBe(200);

    const family = await owner.request('GET', `/api/v1/families/${familyId}`);
    expect(family.statusCode).toBe(200);
    expect(family.json<{ plan: { tier: string; source: string } }>().plan).toMatchObject({
      tier: 'premium',
      source: 'trial',
    });

    const again = await owner.create(trialUrl(), undefined);
    expect(again.statusCode).toBe(409);
    expect(problem(again).code).toBe('duplicate');

    const parentTrial = await parent.create(trialUrl(), undefined);
    expect(parentTrial.statusCode).toBe(403);
  });

  it('keeps the trial bound to the account across families', async () => {
    await admin.query(`insert into memberships (family_id, account_id, role) values ($1, $2, 'admin')`, [
      secondFamilyId,
      ownerId,
    ]);
    await admin.query(`update families set owner_account_id = $1 where id = $2`, [ownerId, secondFamilyId]);

    const status = await owner.request('GET', billingUrl(secondFamilyId));
    expect(status.statusCode).toBe(200);
    const body = status.json<BillingStatus>();
    expect(body.canStartTrial).toBe(false);
    expect(body.effectivePlan.tier).toBe('free');
    expect(body.trial).toMatchObject({
      familyId,
      activeOnThisFamily: false,
    });

    const rejected = await owner.create(trialUrl(secondFamilyId), undefined);
    expect(rejected.statusCode).toBe(409);
    expect(problem(rejected).code).toBe('duplicate');
  });

  it('shows ended trial after the window expires', async () => {
    await admin.query(
      `update premium_trials
       set started_at = now() - interval '40 days',
           ends_at = now() - interval '10 days'
       where account_id = $1`,
      [ownerId],
    );
    const status = await owner.request('GET', billingUrl());
    expect(status.statusCode).toBe(200);
    const body = status.json<BillingStatus>();
    expect(body.canStartTrial).toBe(false);
    expect(body.effectivePlan).toMatchObject({ tier: 'free', source: 'paid' });
    expect(body.trial?.activeOnThisFamily).toBe(false);

    const branding = await owner.request('GET', `/api/v1/families/${familyId}/branding`);
    expect(branding.statusCode).toBe(403);
    expect(problem(branding).code).toBe('plan_required');
  });
});
