import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Invitation } from '@domusafe/contracts';
import { useApi } from '@/components/api-context.js';
import { Field } from '@/components/shell/page.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select.js';
import { QrMark } from '@/features/print/qr-code.js';
import { problemText, roleText } from '@/lib/copy.js';
import { invitationsQuery } from '@/lib/invitations-query.js';
import { m } from '@/paraglide/messages.js';
import { invitationUrl, mintInvitation } from './invite-crypto.js';

type InviteRole = 'parent' | 'child' | 'guest';

function defaultExpiry(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function statusText(status: Invitation['status']): string {
  switch (status) {
    case 'pending':
      return m.inviteStatusPending();
    case 'used':
      return m.inviteStatusUsed();
    case 'revoked':
      return m.inviteStatusRevoked();
    case 'expired':
      return m.inviteStatusExpired();
  }
}

/**
 * Create, show and revoke family invitations (link and code).
 *
 * Preconditions: the caller may create guest invites; admins may also invite other roles.
 * Postconditions: a successful create shows the share address once; revoke clears the package.
 * Data contract: the raw token and package key stay in the browser; the server stores only the hash.
 *
 * @param props - Family, current house (for guest scope), and whether non-guest roles are allowed.
 * @returns The panel.
 */
export function InvitationsPanel(props: {
  readonly familyId: string;
  readonly houseId: string;
  readonly canInviteMembers: boolean;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const list = useQuery(invitationsQuery(api, props.familyId));
  const [role, setRole] = useState<InviteRole>(props.canInviteMembers ? 'parent' : 'guest');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const roles: InviteRole[] = props.canInviteMembers ? ['parent', 'child', 'guest'] : ['guest'];

  async function refresh(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ['invitations', props.familyId] });
  }

  async function create(): Promise<void> {
    setPending(true);
    setError(null);
    setCopied(false);
    try {
      const guest = role === 'guest';
      const minted = await mintInvitation({
        role,
        allHouses: !guest,
        houseIds: guest ? [props.houseId] : [],
        allResidents: !guest,
        residentIds: [],
        membershipExpiresAt: guest ? defaultExpiry(30) : null,
        expiresAt: defaultExpiry(7),
        delivery: 'link',
        email: null,
      });
      await api.createInvitation(props.familyId, minted.request, crypto.randomUUID());
      setShareUrl(invitationUrl(window.location.origin, minted.token, minted.inviteKey));
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  async function revoke(item: Invitation): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.revokeInvitation(props.familyId, item.id, item.version);
      setShareUrl(null);
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <h2 className="mb-2 text-[13px] font-medium">{m.invitesTitle()}</h2>
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{m.invitesLead()}</p>

      <div className="grid gap-3">
        <Field label={m.inviteRole()} htmlFor="invite-role">
          <Select
            value={role}
            onValueChange={(value) => {
              setRole(value as InviteRole);
              setShareUrl(null);
            }}
          >
            <SelectTrigger id="invite-role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roles.map((item) => (
                <SelectItem key={item} value={item}>
                  {roleText(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button size="emergency" disabled={pending} onClick={() => void create()}>
            {m.inviteCreate()}
          </Button>
        </div>
        {error !== null ? <p className="text-[13px] text-destructive">{error}</p> : null}
        {shareUrl !== null ? (
          <div className="grid gap-3 border-y border-border py-3">
            <Field label={m.inviteLink()} htmlFor="invite-link">
              <Input id="invite-link" readOnly value={shareUrl} onFocus={(event) => event.target.select()} />
            </Field>
            <div className="flex flex-wrap items-start gap-4">
              <QrMark value={shareUrl} title={m.inviteQrTitle()} large />
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => {
                  void navigator.clipboard.writeText(shareUrl).then(() => setCopied(true));
                }}
              >
                {copied ? m.inviteCopied() : m.inviteCopy()}
              </Button>
            </div>
            <p className="text-[13px] text-muted-foreground">{m.inviteShareHint()}</p>
          </div>
        ) : null}
      </div>

      {list.isError ? <p className="mt-3 text-[13px] text-destructive">{problemText(list.error)}</p> : null}
      {list.data === undefined ? (
        <p className="mt-3 text-[13px] text-muted-foreground">{m.loading()}</p>
      ) : list.data.length === 0 ? (
        <p className="mt-3 text-[13px] text-muted-foreground">{m.inviteEmpty()}</p>
      ) : (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {list.data.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-[13px]">
              <span className="truncate">
                {roleText(item.role)}
                <span className="text-muted-foreground">
                  {' '}
                  · {statusText(item.status)} · {new Date(item.expiresAt).toLocaleString()}
                </span>
              </span>
              {item.status === 'pending' ? (
                <Button variant="ghost" size="sm" disabled={pending} onClick={() => void revoke(item)}>
                  {m.inviteRevoke()}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
