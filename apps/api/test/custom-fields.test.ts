import type { CustomFieldDefinition, ProblemDetails, Room } from '@domusafe/contracts';
import { formatEtag } from '@domusafe/contracts';
import { uuidv7 } from '@domusafe/crypto';
import type { LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'una-password-lunga-42';

let ctx: TestApp;
let admin: pg.Pool;
let alice: Client;
let parent: Client;
let child: Client;
let familyId: string;
let houseId: string;

function problem(response: LightMyRequestResponse): ProblemDetails {
  return response.json<ProblemDetails>();
}

function definitionsUrl(): string {
  return `/api/v1/families/${familyId}/custom-fields`;
}

beforeAll(async () => {
  ctx = await createTestApp();
  admin = new pg.Pool({ connectionString: ctx.database.adminUrl, max: 2 });
  alice = new Client(ctx.app);
  parent = new Client(ctx.app);
  child = new Client(ctx.app);
  await alice.signUp('Alice Campi', 'alice-campi@example.test', PASSWORD);
  const parentId = await parent.signUp('Paolo Campi', 'paolo-campi@example.test', PASSWORD);
  const childId = await child.signUp('Chiara Campi', 'chiara-campi@example.test', PASSWORD);
  const created = await alice.create('/api/v1/families', {
    name: 'Famiglia Campi',
    firstHouse: { name: 'Casa di prova' },
  });
  expect(created.statusCode).toBe(201);
  const body = created.json<{ family: { id: string }; house: { id: string } }>();
  familyId = body.family.id;
  houseId = body.house.id;
  await admin.query(`insert into memberships (family_id, account_id, role) values ($1, $2, 'parent')`, [
    familyId,
    parentId,
  ]);
  await admin.query(`insert into memberships (family_id, account_id, role) values ($1, $2, 'child')`, [
    familyId,
    childId,
  ]);
});

afterAll(async () => {
  await admin.end();
  await ctx.close();
});

describe('custom field definitions and room values', () => {
  it('requires Premium and manager role for definitions', async () => {
    await alice.enableTwoFactor(PASSWORD);
    const planBlocked = await alice.request('GET', definitionsUrl());
    expect(planBlocked.statusCode).toBe(403);
    expect(problem(planBlocked).code).toBe('plan_required');
    expect(problem(planBlocked).requiredPlan).toBe('premium');

    await admin.query(`update families set plan = 'premium' where id = $1`, [familyId]);

    expect(problem(await child.request('GET', definitionsUrl())).code).toBe('forbidden');

    const listed = await parent.request('GET', definitionsUrl());
    expect(listed.statusCode).toBe(200);
    expect(listed.json<{ items: unknown[] }>().items).toEqual([]);
  });

  it('creates a definition and validates room custom field values', async () => {
    const definitionId = uuidv7();
    const created = await alice.create(definitionsUrl(), {
      id: definitionId,
      module: 'rooms',
      fieldKey: 'alarm_code',
      fieldType: 'text',
      dataClass: 'C',
      label: 'Codice allarme',
      required: true,
      sortOrder: 0,
    });
    expect(created.statusCode).toBe(201);
    const definition = created.json<CustomFieldDefinition>();
    expect(definition).toMatchObject({
      id: definitionId,
      module: 'rooms',
      fieldKey: 'alarm_code',
      label: 'Codice allarme',
      required: true,
      dataClass: 'C',
    });

    const roomsUrl = `/api/v1/families/${familyId}/houses/${houseId}/rooms`;
    const missingRequired = await alice.create(roomsUrl, {
      name: 'Cucina',
      kind: 'kitchen',
      customFields: {},
    });
    expect(missingRequired.statusCode).toBe(400);
    expect(problem(missingRequired).code).toBe('validation_failed');

    const unknownKey = await alice.create(roomsUrl, {
      name: 'Cucina',
      kind: 'kitchen',
      customFields: { alarm_code: '1234', extra: 'no' },
    });
    expect(unknownKey.statusCode).toBe(400);
    expect(problem(unknownKey).code).toBe('validation_failed');

    const room = await alice.create(roomsUrl, {
      name: 'Cucina',
      kind: 'kitchen',
      customFields: { alarm_code: '1234' },
    });
    expect(room.statusCode).toBe(201);
    const body = room.json<Room>();
    expect(body.customFields).toEqual({ alarm_code: '1234' });

    const patched = await alice.request('PATCH', `${roomsUrl}/${body.id}`, {
      headers: { 'if-match': formatEtag(body.version) },
      body: { customFields: { alarm_code: '5678' } },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json<Room>().customFields).toEqual({ alarm_code: '5678' });

    const archived = await alice.request('PATCH', `${definitionsUrl()}/${definitionId}`, {
      headers: { 'if-match': formatEtag(definition.version), 'idempotency-key': crypto.randomUUID() },
      body: { archived: true },
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json<CustomFieldDefinition>().archivedAt).not.toBeNull();
  });

  it('rejects custom field writes when the plan no longer includes them', async () => {
    await admin.query(`update families set plan = 'basic' where id = $1`, [familyId]);
    const roomsUrl = `/api/v1/families/${familyId}/houses/${houseId}/rooms`;
    const blocked = await alice.create(roomsUrl, {
      name: 'Salotto',
      kind: 'living',
      customFields: { alarm_code: '9999' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(problem(blocked).code).toBe('plan_required');
  });
});
