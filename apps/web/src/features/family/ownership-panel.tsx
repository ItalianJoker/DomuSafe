import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me, Membership, OwnershipTransfer } from '@domusafe/contracts';
import { useApi } from '@/components/api-context.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select.js';
import { problemText } from '@/lib/copy.js';
import { ownershipTransfersQuery } from '@/lib/ownership-transfers-query.js';
import { familyQuery, meKey, membersQuery } from '@/lib/queries.js';
import { m } from '@/paraglide/messages.js';

/**
 * Family ownership transfer controls for the owner and the destination administrator.
 *
 * Preconditions: `me` includes the open family; members are readable.
 * Postconditions: starting or accepting refreshes family, members and the account cache.
 *
 * @param props - Current account and family.
 * @returns The ownership section, or nothing when the person cannot see transfers.
 */
export function OwnershipPanel(props: { readonly me: Me; readonly familyId: string }) {
  const membership = props.me.families.find((family) => family.id === props.familyId);
  if (membership?.role !== 'admin') {
    return null;
  }
  return <OwnershipPanelBody me={props.me} familyId={props.familyId} />;
}

function OwnershipPanelBody(props: { readonly me: Me; readonly familyId: string }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const members = useQuery(membersQuery(api, props.familyId));
  const transfers = useQuery(ownershipTransfersQuery(api, props.familyId));
  const [toAccountId, setToAccountId] = useState<string>('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const family = useQuery(familyQuery(api, props.familyId));
  const ownerAccountId = family.data?.ownerAccountId ?? null;
  const isOwner = ownerAccountId === props.me.accountId;
  const pendingTransfer = transfers.data?.items.find((item) => item.status === 'pending') ?? null;
  const adminCandidates = (members.data ?? []).filter(
    (member) => member.role === 'admin' && member.status === 'active' && member.accountId !== ownerAccountId,
  );

  async function refresh(): Promise<void> {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ownership-transfers', props.familyId] }),
      queryClient.invalidateQueries({ queryKey: ['family', props.familyId] }),
      queryClient.invalidateQueries({ queryKey: ['members', props.familyId] }),
      queryClient.invalidateQueries({ queryKey: meKey }),
    ]);
  }

  async function withReauth(action: () => Promise<void>): Promise<void> {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await api.reauthenticate({ password });
      await action();
      setPassword('');
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  async function start(): Promise<void> {
    if (toAccountId.length === 0) {
      return;
    }
    await withReauth(async () => {
      await api.createOwnershipTransfer(props.familyId, { toAccountId }, crypto.randomUUID());
    });
  }

  async function accept(transfer: OwnershipTransfer): Promise<void> {
    await withReauth(async () => {
      await api.acceptOwnershipTransfer(props.familyId, transfer.id, crypto.randomUUID());
      setNotice(m.ownershipDone());
    });
  }

  async function cancel(transfer: OwnershipTransfer): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.cancelOwnershipTransfer(props.familyId, transfer.id, crypto.randomUUID());
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="grid gap-3">
      <div className="grid gap-1">
        <h2 className="text-[13px] font-medium">{m.ownershipTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.ownershipLead()}</p>
      </div>
      {pendingTransfer !== null ? (
        <PendingTransfer
          me={props.me}
          transfer={pendingTransfer}
          pending={pending}
          password={password}
          onPassword={setPassword}
          onAccept={() => void accept(pendingTransfer)}
          onCancel={() => void cancel(pendingTransfer)}
        />
      ) : null}
      {pendingTransfer === null && isOwner ? (
        <StartTransfer
          candidates={adminCandidates}
          toAccountId={toAccountId}
          password={password}
          pending={pending}
          onSelect={setToAccountId}
          onPassword={setPassword}
          onStart={() => void start()}
        />
      ) : null}
      {pendingTransfer === null && !isOwner ? (
        <p className="text-[13px] text-muted-foreground">{m.ownershipOnlyOwner()}</p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
      {notice === null ? null : <p className="text-[12px] text-muted-foreground">{notice}</p>}
    </section>
  );
}

function StartTransfer(props: {
  readonly candidates: readonly Membership[];
  readonly toAccountId: string;
  readonly password: string;
  readonly pending: boolean;
  readonly onSelect: (value: string) => void;
  readonly onPassword: (value: string) => void;
  readonly onStart: () => void;
}) {
  if (props.candidates.length === 0) {
    return <p className="text-[13px] text-muted-foreground">{m.ownershipNoAdmins()}</p>;
  }
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="ownership-target">{m.ownershipSelectLabel()}</Label>
        <Select value={props.toAccountId} onValueChange={props.onSelect}>
          <SelectTrigger id="ownership-target" aria-label={m.ownershipSelectLabel()}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {props.candidates.map((member) => (
              <SelectItem key={member.accountId} value={member.accountId}>
                {member.displayName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="ownership-password">{m.ownershipPasswordLabel()}</Label>
        <Input
          id="ownership-password"
          type="password"
          autoComplete="current-password"
          value={props.password}
          onChange={(event) => props.onPassword(event.target.value)}
        />
      </div>
      <Button
        disabled={props.pending || props.toAccountId.length === 0 || props.password.length < 12}
        onClick={props.onStart}
      >
        {m.ownershipStart()}
      </Button>
    </div>
  );
}

function PendingTransfer(props: {
  readonly me: Me;
  readonly transfer: OwnershipTransfer;
  readonly pending: boolean;
  readonly password: string;
  readonly onPassword: (value: string) => void;
  readonly onAccept: () => void;
  readonly onCancel: () => void;
}) {
  const isRecipient = props.transfer.toAccountId === props.me.accountId;
  const isParty =
    props.transfer.fromAccountId === props.me.accountId || props.transfer.toAccountId === props.me.accountId;
  return (
    <div className="grid gap-3">
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {m.ownershipPending({
          name: props.transfer.toDisplayName,
          date: formatDay(props.transfer.expiresAt),
        })}
      </p>
      {isRecipient ? (
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="ownership-accept-password">{m.ownershipPasswordLabel()}</Label>
            <Input
              id="ownership-accept-password"
              type="password"
              autoComplete="current-password"
              value={props.password}
              onChange={(event) => props.onPassword(event.target.value)}
            />
          </div>
          <Button disabled={props.pending || props.password.length < 12} onClick={props.onAccept}>
            {m.ownershipAccept()}
          </Button>
        </div>
      ) : null}
      {isParty ? (
        <Button variant="outline" disabled={props.pending} onClick={props.onCancel}>
          {m.ownershipCancel()}
        </Button>
      ) : null}
    </div>
  );
}

function formatDay(instant: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(instant));
}
