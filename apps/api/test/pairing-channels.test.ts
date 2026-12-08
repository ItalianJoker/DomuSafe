import type { DeviceList, PairingChannel, ProblemDetails } from '@domusafe/contracts';
import {
  ENVELOPE_VERSION,
  exportPublicKey,
  generateEcdhKeyPair,
  toBase64Url,
  uuidv7,
} from '@domusafe/crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'una-password-lunga-42';

let ctx: TestApp;
let host: Client;
let joiner: Client;

function problem(response: LightMyRequestResponse): ProblemDetails {
  return response.json<ProblemDetails>();
}

async function reauth(client: Client): Promise<void> {
  const fresh = await client.request('POST', '/api/v1/me/reauthenticate', {
    body: { password: PASSWORD },
  });
  expect(fresh.statusCode).toBe(200);
}

beforeAll(async () => {
  ctx = await createTestApp();
  host = new Client(ctx.app);
  joiner = new Client(ctx.app);
  await host.signUp('Alice Pair', 'alice-pair@example.test', PASSWORD);
  expect(
    (
      await joiner.request('POST', '/api/auth/sign-in/email', {
        body: { email: 'alice-pair@example.test', password: PASSWORD },
      })
    ).statusCode,
  ).toBe(200);
});

afterAll(async () => {
  await ctx.close();
});

describe('device pairing channels', () => {
  it('requires reauthentication to create a channel', async () => {
    const denied = await host.create('/api/v1/me/pairing-channels', undefined);
    expect(denied.statusCode).toBe(403);
    expect(problem(denied).code).toBe('reauthentication_required');
  });

  it('creates, joins, transfers and cancels a five-minute channel', async () => {
    await reauth(host);
    const created = await host.create('/api/v1/me/pairing-channels', undefined);
    expect(created.statusCode).toBe(201);
    const channel = created.json<PairingChannel>();
    expect(channel.state).toBe('waiting_joiner');
    expect(channel.joiner).toBeNull();
    expect(channel.transfer).toBeNull();
    expect(Date.parse(channel.expiresAt)).toBeGreaterThan(Date.now());

    const listed = await host.request('GET', `/api/v1/me/pairing-channels/${channel.id}`);
    expect(listed.statusCode).toBe(200);
    expect(listed.json<PairingChannel>().state).toBe('waiting_joiner');

    const pair = await generateEcdhKeyPair();
    const devicePublicKey = toBase64Url(await exportPublicKey(pair.publicKey));
    const deviceId = uuidv7();
    const joined = await joiner.request('PUT', `/api/v1/me/pairing-channels/${channel.id}/joiner`, {
      body: {
        devicePublicKey,
        deviceId,
        label: 'Telefono nuovo',
        platform: 'android',
      },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(joined.statusCode).toBe(200);
    const afterJoin = joined.json<PairingChannel>();
    expect(afterJoin.state).toBe('waiting_confirmation');
    expect(afterJoin.joiner?.deviceId).toBe(deviceId);
    expect(afterJoin.joiner?.label).toBe('Telefono nuovo');

    const transferBytes = Uint8Array.of(ENVELOPE_VERSION, ...new Uint8Array(40));
    const transferred = await host.request('PUT', `/api/v1/me/pairing-channels/${channel.id}/transfer`, {
      body: { transfer: toBase64Url(transferBytes) },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(transferred.statusCode).toBe(200);
    expect(transferred.json<PairingChannel>().state).toBe('transferred');
    expect(transferred.json<PairingChannel>().transfer).toBe(toBase64Url(transferBytes));

    const cancelled = await host.request('DELETE', `/api/v1/me/pairing-channels/${channel.id}`);
    expect(cancelled.statusCode).toBe(204);
    const gone = await host.request('GET', `/api/v1/me/pairing-channels/${channel.id}`);
    expect(gone.statusCode).toBe(410);
    expect(problem(gone).code).toBe('gone');
  });

  it('rejects a second joiner and transfer out of order', async () => {
    await reauth(host);
    const created = await host.create('/api/v1/me/pairing-channels', undefined);
    const channelId = created.json<PairingChannel>().id;

    const earlyTransfer = await host.request('PUT', `/api/v1/me/pairing-channels/${channelId}/transfer`, {
      body: { transfer: toBase64Url(Uint8Array.of(ENVELOPE_VERSION, ...new Uint8Array(40))) },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(earlyTransfer.statusCode).toBe(422);
    expect(problem(earlyTransfer).code).toBe('domain_rule_violated');

    const pair = await generateEcdhKeyPair();
    const first = await joiner.request('PUT', `/api/v1/me/pairing-channels/${channelId}/joiner`, {
      body: {
        devicePublicKey: toBase64Url(await exportPublicKey(pair.publicKey)),
        deviceId: uuidv7(),
        label: 'Primo',
        platform: 'linux',
      },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(first.statusCode).toBe(200);

    const second = await joiner.request('PUT', `/api/v1/me/pairing-channels/${channelId}/joiner`, {
      body: {
        devicePublicKey: toBase64Url(await exportPublicKey((await generateEcdhKeyPair()).publicKey)),
        deviceId: uuidv7(),
        label: 'Secondo',
        platform: 'linux',
      },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(second.statusCode).toBe(422);
    expect(problem(second).code).toBe('domain_rule_violated');
  });

  it('lists and revokes paired devices', async () => {
    const deviceId = uuidv7();
    const registered = await host.create('/api/v1/me/devices', {
      id: deviceId,
      label: 'Browser di prova',
      platform: 'linux',
      wrappedAccountKey: toBase64Url(Uint8Array.of(ENVELOPE_VERSION, ...new Uint8Array(40))),
      pairedVia: 'signup',
    });
    expect(registered.statusCode).toBe(201);

    const listed = await host.request('GET', '/api/v1/me/devices');
    expect(listed.statusCode).toBe(200);
    const body = listed.json<DeviceList>();
    expect(body.items.some((item) => item.id === deviceId)).toBe(true);
    expect(body.items.every((item) => !('wrappedAccountKey' in item))).toBe(true);

    const stranger = new Client(ctx.app);
    expect(
      (
        await stranger.request('POST', '/api/auth/sign-in/email', {
          body: { email: 'alice-pair@example.test', password: PASSWORD },
        })
      ).statusCode,
    ).toBe(200);
    const needsFresh = await stranger.request('DELETE', `/api/v1/me/devices/${deviceId}`);
    expect(needsFresh.statusCode).toBe(403);
    expect(problem(needsFresh).code).toBe('reauthentication_required');

    await reauth(stranger);
    const revoked = await stranger.request('DELETE', `/api/v1/me/devices/${deviceId}`);
    expect(revoked.statusCode).toBe(204);

    const after = await host.request('GET', '/api/v1/me/devices');
    expect(after.json<DeviceList>().items.some((item) => item.id === deviceId)).toBe(false);
  });
});
