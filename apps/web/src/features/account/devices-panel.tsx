import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { DeviceSummary, Me, PairingChannel } from '@domusafe/contracts';
import { useApi } from '@/components/api-context.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { QrMark } from '@/features/print/qr-code.js';
import { problemText } from '@/lib/copy.js';
import { devicesQuery } from '@/lib/devices-query.js';
import { m } from '@/paraglide/messages.js';
import {
  completeHostTransfer,
  completeJoinTransfer,
  hostVerificationWords,
  pairingClients,
  startHostPairing,
  startJoinPairing,
  type HostPairingSession,
  type JoinPairingSession,
} from './pairing-flow.js';

/**
 * Account devices: list paired browsers, show a short-lived code to add another, or join with a code.
 *
 * Preconditions: `me` is the signed-in account.
 * Postconditions: hosting requires a local device key; joining registers this browser via pairing.
 * Data contract: the pairing secret and account key never leave the browser; the panel is lazy-loaded.
 *
 * @param props - Current account.
 * @returns The devices section.
 */
export function DevicesPanel(props: { readonly me: Me }) {
  return (
    <section className="grid gap-6">
      <div className="grid gap-1">
        <h2 className="text-[13px] font-medium">{m.devicesTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesLead()}</p>
      </div>
      <DeviceListBlock />
      <HostPairingBlock accountId={props.me.accountId} />
      <JoinPairingBlock accountId={props.me.accountId} />
    </section>
  );
}

function DeviceListBlock() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(devicesQuery(api));
  const [password, setPassword] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function revoke(device: DeviceSummary): Promise<void> {
    setPendingId(device.id);
    setError(null);
    try {
      await api.reauthenticate({ password });
      await api.revokeDevice(device.id);
      setPassword('');
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPendingId(null);
    }
  }

  const items = query.data?.items ?? [];

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-[13px] font-medium">{m.devicesListTitle()}</h3>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesListLead()}</p>
      </div>
      {query.isPending ? <p className="text-[13px] text-muted-foreground">{m.loading()}</p> : null}
      {query.isError ? (
        <p role="alert" className="text-[12px] text-destructive">
          {problemText(query.error)}
        </p>
      ) : null}
      {!query.isPending && items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{m.devicesEmpty()}</p>
      ) : null}
      {items.length === 0 ? null : (
        <ul className="divide-y divide-border border-y border-border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <div className="min-w-0">
                <p className="truncate">{item.label}</p>
                <p className="truncate text-[12px] text-muted-foreground">
                  {pairedViaText(item.pairedVia)} · {formatDay(item.createdAt)}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={pendingId !== null || password.length < 12}
                onClick={() => void revoke(item)}
              >
                {m.devicesRevoke()}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 ? null : (
        <div className="grid gap-1.5">
          <Label htmlFor="devices-revoke-password">{m.devicesPassword()}</Label>
          <Input
            id="devices-revoke-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
      )}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function HostPairingBlock(props: { readonly accountId: string }) {
  const api = useApi();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<HostPairingSession | null>(null);
  const [channel, setChannel] = useState<PairingChannel | null>(null);
  const [words, setWords] = useState<readonly string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (session === null || done) {
      return;
    }
    const abort = new AbortController();
    const stopped = (): boolean => abort.signal.aborted;
    let sawJoiner = false;
    const active = session;
    async function poll(): Promise<void> {
      while (!stopped()) {
        try {
          const next = await api.getPairingChannel(active.channelId, 25);
          if (stopped()) {
            return;
          }
          setChannel(next);
          if (!sawJoiner && next.state === 'waiting_confirmation' && next.joiner !== null) {
            sawJoiner = true;
            const derived = await hostVerificationWords(active, next.joiner.devicePublicKey);
            if (stopped()) {
              return;
            }
            setWords(derived);
          }
          if (next.state === 'transferred') {
            return;
          }
        } catch (caught) {
          if (!stopped()) {
            setError(problemText(caught));
          }
          return;
        }
      }
    }
    void poll();
    return () => {
      abort.abort();
    };
  }, [api, done, session]);

  async function start(): Promise<void> {
    setPending(true);
    setError(null);
    setDone(false);
    setWords(null);
    setChannel(null);
    setCopied(false);
    try {
      const { vault, store } = pairingClients();
      const next = await startHostPairing(api, vault, store, props.accountId, password);
      setSession(next);
      setPassword('');
    } catch (caught) {
      if (caught instanceof Error && caught.message === 'local_device_missing') {
        setError(m.devicesNeedLocalKey());
      } else {
        setError(problemText(caught));
      }
    } finally {
      setPending(false);
    }
  }

  async function confirmTransfer(): Promise<void> {
    if (session === null || channel?.joiner === null || channel?.joiner === undefined) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const { vault, store } = pairingClients();
      await completeHostTransfer(api, vault, store, props.accountId, session, channel.joiner);
      setDone(true);
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  async function cancel(): Promise<void> {
    if (session === null) {
      return;
    }
    setPending(true);
    try {
      await api.deletePairingChannel(session.channelId);
    } catch {
      // Channel may already be gone.
    } finally {
      setSession(null);
      setChannel(null);
      setWords(null);
      setPending(false);
    }
  }

  async function copyCode(): Promise<void> {
    if (session === null) {
      return;
    }
    await navigator.clipboard.writeText(session.qrPayload);
    setCopied(true);
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-[13px] font-medium">{m.devicesHostTitle()}</h3>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesHostLead()}</p>
      </div>
      {session === null ? (
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="devices-host-password">{m.devicesPassword()}</Label>
            <Input
              id="devices-host-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <Button disabled={pending || password.length < 12} onClick={() => void start()}>
            {m.devicesHostStart()}
          </Button>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {m.devicesHostWaiting({ time: formatDay(session.expiresAt) })}
          </p>
          <QrMark value={session.qrPayload} title={m.devicesQrTitle()} large />
          <div className="grid gap-1.5">
            <Label htmlFor="devices-host-code">{m.devicesCodeLabel()}</Label>
            <Input id="devices-host-code" value={session.qrPayload} readOnly />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void copyCode()}>
              {copied ? m.devicesCopied() : m.devicesCopy()}
            </Button>
            <Button variant="outline" disabled={pending} onClick={() => void cancel()}>
              {m.devicesCancel()}
            </Button>
          </div>
          {words === null ? (
            <p className="text-[13px] text-muted-foreground">{m.devicesHostScanHint()}</p>
          ) : (
            <div className="grid gap-2">
              <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesWordsLead()}</p>
              <p className="font-medium tracking-wide">{words.join(' · ')}</p>
              <Button disabled={pending || done} onClick={() => void confirmTransfer()}>
                {done ? m.devicesHostDone() : m.devicesHostConfirm()}
              </Button>
            </div>
          )}
        </div>
      )}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function JoinPairingBlock(props: { readonly accountId: string }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState(() => m.devicesDefaultLabel() as string);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<JoinPairingSession | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (session === null || done) {
      return;
    }
    const abort = new AbortController();
    const stopped = (): boolean => abort.signal.aborted;
    const active = session;
    async function poll(): Promise<void> {
      while (!stopped()) {
        try {
          const next = await api.getPairingChannel(active.channelId, 25);
          if (stopped()) {
            return;
          }
          if (next.state === 'transferred' && next.transfer !== null) {
            const { vault, store } = pairingClients();
            await completeJoinTransfer(
              api,
              vault,
              store,
              props.accountId,
              active,
              next.transfer,
              label.trim() || m.devicesDefaultLabel(),
            );
            if (stopped()) {
              return;
            }
            setDone(true);
            await queryClient.invalidateQueries({ queryKey: ['devices'] });
            return;
          }
        } catch (caught) {
          if (!stopped()) {
            setError(problemText(caught));
          }
          return;
        }
      }
    }
    void poll();
    return () => {
      abort.abort();
    };
  }, [api, done, label, props.accountId, queryClient, session]);

  async function join(): Promise<void> {
    setPending(true);
    setError(null);
    setDone(false);
    try {
      const next = await startJoinPairing(api, code, label.trim() || m.devicesDefaultLabel());
      setSession(next);
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-[13px] font-medium">{m.devicesJoinTitle()}</h3>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesJoinLead()}</p>
      </div>
      {session === null ? (
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="devices-join-label">{m.devicesLabel()}</Label>
            <Input id="devices-join-label" value={label} onChange={(event) => setLabel(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="devices-join-code">{m.devicesJoinCode()}</Label>
            <Input id="devices-join-code" value={code} onChange={(event) => setCode(event.target.value)} />
          </div>
          <Button disabled={pending || code.trim().length === 0} onClick={() => void join()}>
            {m.devicesJoinStart()}
          </Button>
        </div>
      ) : done ? (
        <p className="text-[13px] text-muted-foreground">{m.devicesJoinDone()}</p>
      ) : (
        <div className="grid gap-2">
          <p className="text-[13px] leading-relaxed text-muted-foreground">{m.devicesWordsJoinLead()}</p>
          <p className="font-medium tracking-wide">{session.verificationWords.join(' · ')}</p>
          <p className="text-[13px] text-muted-foreground">{m.devicesJoinWaiting()}</p>
        </div>
      )}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function pairedViaText(value: DeviceSummary['pairedVia']): string {
  switch (value) {
    case 'signup':
      return m.devicesViaSignup();
    case 'pairing':
      return m.devicesViaPairing();
    case 'recovery':
      return m.devicesViaRecovery();
  }
}

function formatDay(instant: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}
