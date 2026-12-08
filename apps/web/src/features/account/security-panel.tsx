import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AccountSession, Me } from '@domusafe/contracts';
import { useApi, useSession } from '@/components/api-context.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { authFailureText, problemText } from '@/lib/copy.js';
import { meKey } from '@/lib/queries.js';
import { sessionsQuery } from '@/lib/sessions-query.js';
import { m } from '@/paraglide/messages.js';

/**
 * Account security: two-step verification setup and open Better Auth sessions.
 *
 * Preconditions: `me` is the signed-in account.
 * Postconditions: enabling two-step verification refreshes `me`; revoking sessions refreshes the list.
 * Data contract: sessions never expose tokens; two-step setup uses Better Auth directly.
 *
 * @param props - Current account.
 * @returns The security section.
 */
export function SecurityPanel(props: { readonly me: Me }) {
  return (
    <section className="grid gap-6">
      <div className="grid gap-1">
        <h2 className="text-[13px] font-medium">{m.securityTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.securityLead()}</p>
      </div>
      <TwoFactorBlock me={props.me} />
      <SessionsBlock />
    </section>
  );
}

function TwoFactorBlock(props: { readonly me: Me }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [totpURI, setTotpURI] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const secret = totpURI === null ? null : new URL(totpURI).searchParams.get('secret');

  async function startEnable(): Promise<void> {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await session.enableTwoFactor(password);
      if (result.status === 'error') {
        setError(authFailureText(result.reason));
        return;
      }
      setTotpURI(result.totpURI);
      setBackupCodes(result.backupCodes);
    } finally {
      setPending(false);
    }
  }

  async function confirmEnable(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const result = await session.verifyTwoFactorSetup(code.trim());
      if (result.status === 'error') {
        setError(authFailureText(result.reason));
        return;
      }
      setTotpURI(null);
      setCode('');
      setPassword('');
      setNotice(m.securityTwoFactorEnabled());
      await queryClient.invalidateQueries({ queryKey: meKey });
    } finally {
      setPending(false);
    }
  }

  async function disable(): Promise<void> {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await session.disableTwoFactor(password);
      if (result.status === 'error') {
        setError(authFailureText(result.reason));
        return;
      }
      setPassword('');
      setNotice(m.securityTwoFactorDisabled());
      await queryClient.invalidateQueries({ queryKey: meKey });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-3">
      <h3 className="text-[13px] font-medium">{m.securityTwoFactorTitle()}</h3>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        {props.me.twoFactorEnabled ? m.securityTwoFactorOn() : m.securityTwoFactorOff()}
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor="security-password">{m.securityTwoFactorPassword()}</Label>
        <Input
          id="security-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      {props.me.twoFactorEnabled ? (
        <Button disabled={pending || password.length < 12} variant="outline" onClick={() => void disable()}>
          {m.securityTwoFactorDisable()}
        </Button>
      ) : totpURI === null ? (
        <Button disabled={pending || password.length < 12} onClick={() => void startEnable()}>
          {m.securityTwoFactorStart()}
        </Button>
      ) : (
        <div className="grid gap-3">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {m.securityTwoFactorSecretHint()}
          </p>
          {secret === null ? null : (
            <div className="grid gap-1.5">
              <Label htmlFor="security-secret">{m.securityTwoFactorSecretLabel()}</Label>
              <Input id="security-secret" value={secret} readOnly />
            </div>
          )}
          {backupCodes.length === 0 ? null : (
            <div className="grid gap-1">
              <p className="text-[13px] font-medium">{m.securityTwoFactorBackupTitle()}</p>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                {m.securityTwoFactorBackupLead()}
              </p>
              <ul className="grid gap-1 font-mono text-[12px]">
                {backupCodes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="security-code">{m.securityTwoFactorCodeLabel()}</Label>
            <Input
              id="security-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <Button disabled={pending || code.trim().length < 6} onClick={() => void confirmEnable()}>
            {m.securityTwoFactorConfirm()}
          </Button>
        </div>
      )}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
      {notice === null ? null : <p className="text-[12px] text-muted-foreground">{notice}</p>}
    </div>
  );
}

function SessionsBlock() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(sessionsQuery(api));
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function revoke(session: AccountSession): Promise<void> {
    setPendingId(session.id);
    setError(null);
    try {
      await api.revokeSession(session.id);
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPendingId(null);
    }
  }

  async function revokeOthers(): Promise<void> {
    setPendingId('others');
    setError(null);
    try {
      await api.revokeOtherSessions();
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPendingId(null);
    }
  }

  const items = query.data?.items ?? [];
  const others = items.filter((item) => !item.current);

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-[13px] font-medium">{m.securitySessionsTitle()}</h3>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.securitySessionsLead()}</p>
      </div>
      {query.isPending ? <p className="text-[13px] text-muted-foreground">{m.loading()}</p> : null}
      {query.isError ? (
        <p role="alert" className="text-[12px] text-destructive">
          {problemText(query.error)}
        </p>
      ) : null}
      {!query.isPending && items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{m.securitySessionsNone()}</p>
      ) : null}
      {items.length === 0 ? null : (
        <ul className="divide-y divide-border border-y border-border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <div className="min-w-0">
                <p className="truncate">
                  {item.current ? m.securitySessionCurrent() : m.securitySessionOther()}
                </p>
                <p className="truncate text-[12px] text-muted-foreground">
                  {item.userAgent ?? formatDay(item.createdAt)}
                </p>
              </div>
              {item.current ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pendingId !== null}
                  onClick={() => void revoke(item)}
                >
                  {m.securitySessionRevoke()}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {others.length === 0 && items.length > 0 ? (
        <p className="text-[13px] text-muted-foreground">{m.securitySessionsEmpty()}</p>
      ) : null}
      {others.length > 0 ? (
        <Button variant="outline" disabled={pendingId !== null} onClick={() => void revokeOthers()}>
          {m.securitySessionsRevokeOthers()}
        </Button>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function formatDay(instant: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}
