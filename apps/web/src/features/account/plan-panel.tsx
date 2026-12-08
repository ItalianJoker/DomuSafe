import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BillingStatus, Me } from '@domusafe/contracts';
import { useApi } from '@/components/api-context.js';
import { Button } from '@/components/ui/button.js';
import { planText, problemText } from '@/lib/copy.js';
import { billingQuery } from '@/lib/billing-query.js';
import { meKey } from '@/lib/queries.js';
import { roleAllows } from '@/lib/permissions.js';
import { m } from '@/paraglide/messages.js';

/**
 * Family plan, limits and the one-time Premium trial on the account page.
 *
 * Preconditions: `me` includes the open family; only administrators load billing details.
 * Postconditions: starting the trial refreshes billing, the family and the account cache.
 * Data contract: paid plan, effective plan, usage and trial flags from `GET …/billing`.
 *
 * @param props - Current account and the open family.
 * @returns The plan section, or nothing when the person cannot read billing.
 */
export function PlanPanel(props: { readonly me: Me; readonly familyId: string }) {
  const membership = props.me.families.find((family) => family.id === props.familyId);
  if (membership === undefined || !roleAllows(membership.role, 'billing.read')) {
    return null;
  }
  return <PlanPanelBody me={props.me} familyId={props.familyId} paidHint={membership.plan} />;
}

function PlanPanelBody(props: {
  readonly me: Me;
  readonly familyId: string;
  readonly paidHint: BillingStatus['paidPlan'];
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery(billingQuery(api, props.familyId));

  async function startTrial(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.startBillingTrial(props.familyId, crypto.randomUUID());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['billing', props.familyId] }),
        queryClient.invalidateQueries({ queryKey: ['family', props.familyId] }),
        queryClient.invalidateQueries({ queryKey: meKey }),
      ]);
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  if (query.isError) {
    return (
      <section className="grid gap-2">
        <h2 className="text-[13px] font-medium">{m.planTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {m.planCurrent({ plan: planText(props.paidHint) })}
        </p>
        <p role="alert" className="text-[13px] text-destructive">
          {problemText(query.error)}
        </p>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.planSecurityHint()}</p>
      </section>
    );
  }

  if (query.isPending) {
    return (
      <section className="grid gap-2">
        <h2 className="text-[13px] font-medium">{m.planTitle()}</h2>
        <p className="text-[13px] text-muted-foreground">{m.loading()}</p>
      </section>
    );
  }

  return (
    <PlanDetails status={query.data} pending={pending} error={error} onStart={() => void startTrial()} />
  );
}

function PlanDetails(props: {
  readonly status: BillingStatus;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onStart: () => void;
}) {
  const { status } = props;
  const effective = status.effectivePlan;
  const trialActive = status.trial?.activeOnThisFamily === true;
  const trialUsed = status.trial !== null && !trialActive;

  return (
    <section className="grid gap-3">
      <div className="grid gap-1">
        <h2 className="text-[13px] font-medium">{m.planTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.planLead()}</p>
      </div>
      <p className="text-[13px] leading-relaxed">
        {m.planEffective({ plan: planText(effective.tier) })}
        {effective.source === 'trial' ? ` · ${m.planTrial()}` : ''}
      </p>
      {status.paidPlan !== effective.tier ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {m.planPaid({ plan: planText(status.paidPlan) })}
        </p>
      ) : null}
      <ul className="grid gap-1 text-[13px] text-muted-foreground">
        <li>{limitLine('houses', status.limits.houses, status.usage.houses)}</li>
        <li>{limitLine('residents', status.limits.residents, status.usage.residents)}</li>
        <li>{limitLine('pets', status.limits.pets, status.usage.pets)}</li>
      </ul>
      {trialActive && status.trial !== null ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {m.planTrialActive({ date: formatDay(status.trial.endsAt) })}
        </p>
      ) : null}
      {trialUsed ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.planTrialUsed()}</p>
      ) : null}
      {status.canStartTrial ? (
        <div className="grid gap-2">
          <p className="text-[13px] leading-relaxed text-muted-foreground">{m.planTrialLead()}</p>
          <Button disabled={props.pending} onClick={props.onStart}>
            {m.planStartTrial()}
          </Button>
        </div>
      ) : null}
      {props.error === null ? null : (
        <p role="alert" className="text-[12px] text-destructive">
          {props.error}
        </p>
      )}
    </section>
  );
}

function limitLine(resource: 'houses' | 'residents' | 'pets', limit: number | null, usage: number): string {
  const used = String(usage);
  if (limit === null) {
    switch (resource) {
      case 'houses':
        return m.planUsageHousesUnlimited({ used });
      case 'residents':
        return m.planUsageResidentsUnlimited({ used });
      case 'pets':
        return m.planUsagePetsUnlimited({ used });
    }
  }
  const max = String(limit);
  switch (resource) {
    case 'houses':
      return m.planUsageHouses({ used, max });
    case 'residents':
      return m.planUsageResidents({ used, max });
    case 'pets':
      return m.planUsagePets({ used, max });
  }
}

/**
 * Formats an RFC 3339 instant as a calendar day in the browser locale.
 *
 * @param instant - Instant from the API.
 * @returns A short date for plain-language copy.
 */
function formatDay(instant: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(instant));
}
