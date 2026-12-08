import {
  PAIRING_SECRET_LENGTH,
  aad,
  decodePairingQr,
  derivePairingMaterial,
  ecdhSharedSecret,
  encodePairingQr,
  exportPublicKey,
  fromBase64Url,
  generateDeviceKey,
  generateEcdhKeyPair,
  importAesKey,
  importPublicKey,
  openEnvelope,
  randomBytes,
  sealEnvelope,
  toBase64Url,
  uuidv7,
  wrapAccountKeyForDevice,
  type Bytes,
} from '@domusafe/crypto';
import type { DomusafeApi } from '@/lib/api.js';
import { browserDeviceStore, devicePlatform, type DeviceStore } from '@/features/vault/device-store.js';
import { createVaultClient, type VaultClient } from '@/features/vault/client.js';
import { loadLocalAccountKey } from '@/features/vault/crypto-flow.js';

/** Material held while the already-paired device hosts a channel. */
export interface HostPairingSession {
  readonly channelId: string;
  readonly expiresAt: string;
  readonly qrPayload: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: Bytes;
  readonly secret: Bytes;
}

/** Material held while the new device joins a channel. */
export interface JoinPairingSession {
  readonly channelId: string;
  readonly deviceId: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: Bytes;
  readonly hostPublicKey: Bytes;
  readonly secret: Bytes;
  readonly verificationWords: readonly string[];
}

/**
 * Opens a pairing channel and builds the QR payload on the already-paired device.
 *
 * Preconditions: the account password was just confirmed; this browser already holds the account key.
 * Postconditions: a five-minute channel exists; the pairing secret never leaves the browser.
 *
 * @param api - Shell API.
 * @param vault - Vault client for the local device key.
 * @param store - Device-key store.
 * @param accountId - Account id.
 * @param password - Account password for reauthentication.
 * @returns Host session with QR text.
 */
export async function startHostPairing(
  api: DomusafeApi,
  vault: VaultClient,
  store: DeviceStore,
  accountId: string,
  password: string,
): Promise<HostPairingSession> {
  const accountKey = await loadLocalAccountKey(vault, store, accountId);
  if (accountKey === null) {
    throw new Error('local_device_missing');
  }
  await api.reauthenticate({ password });
  const channel = await api.createPairingChannel(crypto.randomUUID());
  const ephemeral = await generateEcdhKeyPair();
  const publicKey = await exportPublicKey(ephemeral.publicKey);
  const secret = randomBytes(PAIRING_SECRET_LENGTH);
  const qrPayload = encodePairingQr({
    channelId: channel.id,
    publicKey,
    secret,
  });
  return {
    channelId: channel.id,
    expiresAt: channel.expiresAt,
    qrPayload,
    privateKey: ephemeral.privateKey,
    publicKey,
    secret,
  };
}

/**
 * After the joiner appears, derives verification words for the host.
 *
 * @param session - Host session.
 * @param joinerPublicKey - Joiner's ephemeral public key (base64url).
 * @returns Four Italian verification words.
 */
export async function hostVerificationWords(
  session: HostPairingSession,
  joinerPublicKey: string,
): Promise<readonly string[]> {
  const shared = await ecdhSharedSecret(
    session.privateKey,
    await importPublicKey(fromBase64Url(joinerPublicKey)),
  );
  const material = await derivePairingMaterial({
    sharedSecret: shared,
    pairingSecret: session.secret,
    existingDevicePublicKey: session.publicKey,
    newDevicePublicKey: fromBase64Url(joinerPublicKey),
  });
  return material.verificationWords;
}

/**
 * Seals the account key for the joiner and publishes it on the channel.
 *
 * Preconditions: the person confirmed the four verification words match.
 * Postconditions: the channel state is `transferred`.
 *
 * @param api - Shell API.
 * @param vault - Vault client.
 * @param store - Device-key store.
 * @param accountId - Account id.
 * @param session - Host session.
 * @param joiner - Joiner metadata from the channel.
 */
export async function completeHostTransfer(
  api: DomusafeApi,
  vault: VaultClient,
  store: DeviceStore,
  accountId: string,
  session: HostPairingSession,
  joiner: { readonly devicePublicKey: string; readonly deviceId: string },
): Promise<void> {
  const accountKey = await loadLocalAccountKey(vault, store, accountId);
  if (accountKey === null) {
    throw new Error('local_device_missing');
  }
  const shared = await ecdhSharedSecret(
    session.privateKey,
    await importPublicKey(fromBase64Url(joiner.devicePublicKey)),
  );
  const material = await derivePairingMaterial({
    sharedSecret: shared,
    pairingSecret: session.secret,
    existingDevicePublicKey: session.publicKey,
    newDevicePublicKey: fromBase64Url(joiner.devicePublicKey),
  });
  const transfer = await sealEnvelope(
    await importAesKey(material.transferKey),
    accountKey,
    aad.pairing(session.channelId, joiner.deviceId),
  );
  await api.putPairingTransfer(session.channelId, { transfer: toBase64Url(transfer) }, crypto.randomUUID());
}

/**
 * Parses a pairing code and publishes this device as joiner.
 *
 * Preconditions: the person is signed in on the new device with the same account.
 * Postconditions: the channel is `waiting_confirmation` and verification words are ready.
 *
 * @param api - Shell API.
 * @param qrOrCode - Scanned or pasted pairing payload.
 * @param label - Name for this device.
 * @returns Join session with verification words.
 */
export async function startJoinPairing(
  api: DomusafeApi,
  qrOrCode: string,
  label: string,
): Promise<JoinPairingSession> {
  const qr = decodePairingQr(qrOrCode.trim());
  const ephemeral = await generateEcdhKeyPair();
  const publicKey = await exportPublicKey(ephemeral.publicKey);
  const deviceId = uuidv7();
  await api.putPairingJoiner(
    qr.channelId,
    {
      devicePublicKey: toBase64Url(publicKey),
      deviceId,
      label,
      platform: devicePlatform(),
    },
    crypto.randomUUID(),
  );
  const shared = await ecdhSharedSecret(ephemeral.privateKey, await importPublicKey(qr.publicKey));
  const material = await derivePairingMaterial({
    sharedSecret: shared,
    pairingSecret: qr.secret,
    existingDevicePublicKey: qr.publicKey,
    newDevicePublicKey: publicKey,
  });
  return {
    channelId: qr.channelId,
    deviceId,
    privateKey: ephemeral.privateKey,
    publicKey,
    hostPublicKey: qr.publicKey,
    secret: qr.secret,
    verificationWords: material.verificationWords,
  };
}

/**
 * Opens the sealed transfer and registers this browser as a paired device.
 *
 * Preconditions: the channel has a `transfer` envelope.
 * Postconditions: this browser stores a device key and can open the account key.
 *
 * @param api - Shell API.
 * @param vault - Vault client.
 * @param store - Device-key store.
 * @param accountId - Account id.
 * @param session - Join session.
 * @param transfer - Sealed account key from the channel.
 * @param label - Device label.
 */
export async function completeJoinTransfer(
  api: DomusafeApi,
  vault: VaultClient,
  store: DeviceStore,
  accountId: string,
  session: JoinPairingSession,
  transfer: string,
  label: string,
): Promise<void> {
  const shared = await ecdhSharedSecret(session.privateKey, await importPublicKey(session.hostPublicKey));
  const material = await derivePairingMaterial({
    sharedSecret: shared,
    pairingSecret: session.secret,
    existingDevicePublicKey: session.hostPublicKey,
    newDevicePublicKey: session.publicKey,
  });
  const accountKey = await openEnvelope(
    await importAesKey(material.transferKey),
    fromBase64Url(transfer),
    aad.pairing(session.channelId, session.deviceId),
  );
  const deviceKey = await generateDeviceKey();
  const wrappedAccountKey = await wrapAccountKeyForDevice(deviceKey, accountKey, accountId, session.deviceId);
  await vault.registerDevice(
    {
      id: session.deviceId,
      label,
      platform: devicePlatform(),
      wrappedAccountKey: toBase64Url(wrappedAccountKey),
      pairedVia: 'pairing',
    },
    crypto.randomUUID(),
  );
  await store.save({ deviceId: session.deviceId, key: deviceKey });
  await api.deletePairingChannel(session.channelId);
}

/**
 * Default vault client and device store for the Account devices panel.
 *
 * @returns Clients used only inside the lazy-loaded panel.
 */
export function pairingClients(): { readonly vault: VaultClient; readonly store: DeviceStore } {
  return { vault: createVaultClient(), store: browserDeviceStore() };
}
