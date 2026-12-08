import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { PublicInvitation } from '@domusafe/contracts';
import { useApi } from '@/components/api-context.js';
import { Brand, PageHeader } from '@/components/shell/page.js';
import { Button } from '@/components/ui/button.js';
import { problemText, roleText } from '@/lib/copy.js';
import { meKey } from '@/lib/queries.js';
import { m } from '@/paraglide/messages.js';
import { rememberInviteResume } from './invite-crypto.js';

/**
 * Public accept screen for `/i/$token#key`.
 *
 * Preconditions: the path token is 22 characters; the fragment holds `K_inv` when the package must open.
 * Postconditions: a signed-in accept joins the family and opens its first house; guests are asked to sign in.
 * Data contract: the fragment never leaves the browser; the API receives only the path token and grants.
 *
 * @param props - Token from the path.
 * @returns The screen.
 */
export function AcceptInvitationPage(props: { readonly token: string }) {
  const api = useApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<PublicInvitation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const inviteKey = typeof window === 'undefined' ? '' : window.location.hash.replace(/^#/u, '');

  useEffect(() => {
    const state = { cancelled: false };
    void (async () => {
      try {
        const me = await api.getMe().catch(() => null);
        if (!state.cancelled) {
          setSignedIn(me !== null);
        }
        const publicInvite = await api.getPublicInvitation(props.token);
        if (!state.cancelled) {
          setPreview(publicInvite);
        }
      } catch (caught) {
        if (!state.cancelled) {
          setError(problemText(caught));
        }
      }
    })();
    return () => {
      state.cancelled = true;
    };
  }, [api, props.token]);

  async function accept(): Promise<void> {
    if (preview === null) {
      return;
    }
    if (inviteKey.length === 0) {
      setError(m.inviteMissingKey());
      return;
    }
    setPending(true);
    setError(null);
    try {
      // Empty package scopes: accept with no grants. Opening the package is left to a later key-rotation step.
      const accepted = await api.acceptInvitation({ token: props.token, grants: [] }, crypto.randomUUID());
      const me = await api.getMe();
      queryClient.setQueryData(meKey, me);
      const houses = await api.listHouses(accepted.familyId);
      const houseId = houses[0]?.id;
      if (houseId === undefined) {
        await navigate({ to: '/famiglia/nuova' });
        return;
      }
      await navigate({
        to: '/f/$familyId/c/$houseId',
        params: { familyId: accepted.familyId, houseId },
      });
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  function goAccess(path: '/accesso' | '/registrazione'): void {
    rememberInviteResume(`${window.location.pathname}${window.location.hash}`);
    void navigate({ to: path });
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-4 py-10">
      <Brand />
      <div className="mt-8">
        <PageHeader title={m.inviteAcceptTitle()} lead={m.inviteAcceptLead()} />
      </div>
      {preview === null && error === null ? (
        <p className="mt-4 text-[13px] text-muted-foreground">{m.loading()}</p>
      ) : null}
      {preview !== null ? (
        <div className="mt-4 grid gap-3 text-[13px]">
          <p>
            <span className="font-medium">{preview.familyName}</span>
            <span className="text-muted-foreground"> · {roleText(preview.role)}</span>
          </p>
          <p className="text-muted-foreground">
            {m.inviteExpires({ when: new Date(preview.expiresAt).toLocaleString() })}
          </p>
        </div>
      ) : null}
      {error !== null ? <p className="mt-4 text-[13px] text-destructive">{error}</p> : null}
      <div className="mt-6 flex flex-col gap-3">
        {signedIn === true && preview !== null ? (
          <Button size="emergency" disabled={pending} onClick={() => void accept()}>
            {m.inviteAccept()}
          </Button>
        ) : null}
        {signedIn === false && preview !== null ? (
          <>
            <Button size="emergency" onClick={() => goAccess('/accesso')}>
              {m.loginTitle()}
            </Button>
            <Button variant="outline" onClick={() => goAccess('/registrazione')}>
              {m.signupTitle()}
            </Button>
          </>
        ) : null}
        <Button variant="ghost" asChild>
          <Link to="/">{m.backToHouse()}</Link>
        </Button>
      </div>
    </div>
  );
}
