import { useQuery } from '@tanstack/react-query';
import type { CustomFieldDefinition, CustomFieldModule, CustomFieldsValues } from '@domusafe/contracts';
import { hasFeature, type PlanTier } from '@domusafe/plans';
import { useApi } from '@/components/api-context.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { Textarea } from '@/components/ui/textarea.js';
import { customFieldsQuery } from '@/lib/custom-fields-query.js';
import { m } from '@/paraglide/messages.js';

/**
 * Inline editor for class-C custom field values on an entity panel.
 *
 * Preconditions: the family plan includes custom fields; definitions are loaded for `module`.
 * Postconditions: changes stay in local state until the parent form saves the entity.
 * Data contract: keyed by `fieldKey`; money as `{ amountMinor, currency }`.
 *
 * @param props - Family, plan, module, current values and change handler.
 * @returns The editor, or null when the plan or definitions do not apply.
 */
export function CustomFieldsValuesEditor(props: {
  readonly familyId: string;
  readonly tier: PlanTier;
  readonly module: CustomFieldModule;
  readonly values: CustomFieldsValues;
  readonly onChange: (values: CustomFieldsValues) => void;
  readonly disabled?: boolean;
}) {
  const api = useApi();
  const allowed = hasFeature(props.tier, 'custom_fields');
  const query = useQuery({
    ...customFieldsQuery(api, props.familyId),
    enabled: allowed,
  });
  if (!allowed || query.isPending || query.isError) {
    return null;
  }
  const definitions = query.data.filter(
    (definition) =>
      definition.module === props.module &&
      definition.archivedAt === null &&
      definition.dataClass === 'C' &&
      definition.label !== null,
  );
  if (definitions.length === 0) {
    return null;
  }
  return (
    <fieldset className="grid gap-3 border-t border-border pt-3" disabled={props.disabled === true}>
      <legend className="text-[13px] font-medium">{m.customFieldsValuesTitle()}</legend>
      {definitions.map((definition) => (
        <FieldControl
          key={definition.id}
          definition={definition}
          value={props.values[definition.fieldKey]}
          onChange={(next) => {
            if (next === undefined) {
              props.onChange(
                Object.fromEntries(
                  Object.entries(props.values).filter(([key]) => key !== definition.fieldKey),
                ),
              );
              return;
            }
            props.onChange({ ...props.values, [definition.fieldKey]: next });
          }}
        />
      ))}
    </fieldset>
  );
}

function FieldControl(props: {
  readonly definition: CustomFieldDefinition;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
}) {
  const id = `cf-value-${props.definition.id}`;
  const label = props.definition.label ?? props.definition.fieldKey;
  switch (props.definition.fieldType) {
    case 'long_text':
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Textarea
            id={id}
            className="min-h-20 text-[15px]"
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.onChange(event.target.value)}
          />
        </div>
      );
    case 'boolean':
      return (
        <label className="flex min-h-12 items-center gap-2 text-[13px]">
          <input
            id={id}
            type="checkbox"
            checked={props.value === true}
            onChange={(event) => props.onChange(event.target.checked)}
          />
          {label}
        </label>
      );
    case 'number':
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type="number"
            value={typeof props.value === 'number' ? String(props.value) : ''}
            onChange={(event) => {
              const raw = event.target.value;
              props.onChange(raw === '' ? undefined : Number(raw));
            }}
          />
        </div>
      );
    case 'money': {
      const amountMinor =
        typeof props.value === 'object' &&
        props.value !== null &&
        'amountMinor' in props.value &&
        typeof props.value.amountMinor === 'number'
          ? props.value.amountMinor
          : null;
      const amount = amountMinor === null ? '' : String(amountMinor / 100);
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type="number"
            step="0.01"
            value={amount}
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === '') {
                props.onChange(undefined);
                return;
              }
              const euros = Number(raw);
              if (!Number.isFinite(euros)) {
                return;
              }
              props.onChange({ amountMinor: Math.round(euros * 100), currency: 'EUR' });
            }}
          />
        </div>
      );
    }
    case 'date':
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type="date"
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.onChange(event.target.value === '' ? undefined : event.target.value)}
          />
        </div>
      );
    case 'select':
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <select
            id={id}
            className="min-h-12 rounded-md border border-input bg-transparent px-3 text-[15px]"
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.onChange(event.target.value === '' ? undefined : event.target.value)}
          >
            <option value="">{m.customFieldsChoose()}</option>
            {(props.definition.options ?? []).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      );
    case 'multi_select': {
      const selected = Array.isArray(props.value)
        ? props.value.filter((entry): entry is string => typeof entry === 'string')
        : [];
      return (
        <fieldset className="grid gap-2">
          <legend className="text-[13px] font-medium">{label}</legend>
          {(props.definition.options ?? []).map((option) => {
            const checked = selected.includes(option);
            return (
              <label key={option} className="flex min-h-12 items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {
                    const next = checked
                      ? selected.filter((entry) => entry !== option)
                      : [...selected, option];
                    props.onChange(next.length === 0 ? undefined : next);
                  }}
                />
                {option}
              </label>
            );
          })}
        </fieldset>
      );
    }
    case 'email':
    case 'url':
    case 'phone':
    case 'text':
      return (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            type={
              props.definition.fieldType === 'email'
                ? 'email'
                : props.definition.fieldType === 'url'
                  ? 'url'
                  : props.definition.fieldType === 'phone'
                    ? 'tel'
                    : 'text'
            }
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.onChange(event.target.value === '' ? undefined : event.target.value)}
          />
        </div>
      );
  }
}
