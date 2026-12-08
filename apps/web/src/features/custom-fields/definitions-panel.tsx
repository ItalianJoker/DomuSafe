import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CUSTOM_FIELD_MODULES,
  CUSTOM_FIELD_TYPES,
  type CustomFieldDefinition,
  type CustomFieldModule,
  type CustomFieldType,
  type Me,
} from '@domusafe/contracts';
import { hasFeature, type PlanTier } from '@domusafe/plans';
import { uuidv7 } from '@domusafe/crypto';
import { useState } from 'react';
import { useApi } from '@/components/api-context.js';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { Label } from '@/components/ui/label.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select.js';
import { problemText } from '@/lib/copy.js';
import { customFieldsQuery } from '@/lib/custom-fields-query.js';
import { m } from '@/paraglide/messages.js';

const MODULE_LABEL: Record<CustomFieldModule, () => string> = {
  houses: () => m.customFieldsModuleHouses(),
  residents: () => m.customFieldsModuleResidents(),
  house_guide_entries: () => m.customFieldsModuleGuide(),
  house_shutoffs: () => m.customFieldsModuleShutoffs(),
  contacts: () => m.customFieldsModuleContacts(),
  utilities: () => m.customFieldsModuleUtilities(),
  maintenance_tasks: () => m.customFieldsModuleMaintenance(),
  rooms: () => m.customFieldsModuleRooms(),
  inventory_items: () => m.customFieldsModuleItems(),
  recipes: () => m.customFieldsModuleRecipes(),
  pantry_items: () => m.customFieldsModulePantry(),
};

const TYPE_LABEL: Record<CustomFieldType, () => string> = {
  text: () => m.customFieldsTypeText(),
  long_text: () => m.customFieldsTypeLongText(),
  number: () => m.customFieldsTypeNumber(),
  money: () => m.customFieldsTypeMoney(),
  date: () => m.customFieldsTypeDate(),
  boolean: () => m.customFieldsTypeBoolean(),
  select: () => m.customFieldsTypeSelect(),
  multi_select: () => m.customFieldsTypeMultiSelect(),
  url: () => m.customFieldsTypeUrl(),
  phone: () => m.customFieldsTypePhone(),
  email: () => m.customFieldsTypeEmail(),
};

/**
 * Account panel to define Premium custom fields per section.
 *
 * Preconditions: the caller is an administrator or parent; the plan includes custom fields when editing.
 * Postconditions: definitions are created and archived without a wizard.
 * Data contract: class C labels only; options for choice fields.
 *
 * @param props - Account, family and effective plan.
 * @returns The panel.
 */
export function CustomFieldsDefinitionsPanel(props: {
  readonly me: Me;
  readonly familyId: string;
  readonly tier: PlanTier;
}) {
  const membership = props.me.families.find((family) => family.id === props.familyId);
  const canManage = membership?.role === 'admin' || membership?.role === 'parent';
  const allowed = hasFeature(props.tier, 'custom_fields');
  const api = useApi();
  const query = useQuery({
    ...customFieldsQuery(api, props.familyId),
    enabled: allowed && canManage,
  });

  if (!canManage) {
    return null;
  }
  if (!allowed) {
    return (
      <section className="grid gap-2">
        <h2 className="text-[13px] font-medium">{m.customFieldsTitle()}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{m.customFieldsPlan()}</p>
      </section>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="text-[13px] text-destructive">
        {problemText(query.error)}
      </p>
    );
  }
  if (query.isPending) {
    return <p className="text-[13px] text-muted-foreground">{m.loading()}</p>;
  }
  return <DefinitionsEditor familyId={props.familyId} definitions={query.data} />;
}

function DefinitionsEditor(props: {
  readonly familyId: string;
  readonly definitions: readonly CustomFieldDefinition[];
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [module, setModule] = useState<CustomFieldModule>('rooms');
  const [label, setLabel] = useState('');
  const [fieldKey, setFieldKey] = useState('');
  const [fieldType, setFieldType] = useState<CustomFieldType>('text');
  const [optionsText, setOptionsText] = useState('');
  const [required, setRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const active = props.definitions.filter(
    (definition) => definition.archivedAt === null && definition.module === module,
  );

  async function refresh(): Promise<void> {
    const items = await api.listCustomFields(props.familyId);
    queryClient.setQueryData(customFieldsQuery(api, props.familyId).queryKey, items);
  }

  async function create(): Promise<void> {
    const trimmedLabel = label.trim();
    const key =
      fieldKey.trim() ||
      trimmedLabel
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '_')
        .replace(/^_+|_+$/gu, '')
        .slice(0, 40);
    if (trimmedLabel.length === 0 || !/^[a-z][a-z0-9_]{0,39}$/u.test(key)) {
      setError(m.customFieldsKeyInvalid());
      return;
    }
    const needsOptions = fieldType === 'select' || fieldType === 'multi_select';
    const options = needsOptions
      ? optionsText
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0)
      : null;
    if (needsOptions && (options === null || options.length === 0)) {
      setError(m.customFieldsOptionsRequired());
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.createCustomField(
        props.familyId,
        {
          id: uuidv7(),
          module,
          fieldKey: key,
          fieldType,
          dataClass: 'C',
          label: trimmedLabel,
          options,
          required,
          sortOrder: active.length,
        },
        crypto.randomUUID(),
      );
      setLabel('');
      setFieldKey('');
      setOptionsText('');
      setRequired(false);
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  async function archive(definition: CustomFieldDefinition): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.updateCustomField(
        props.familyId,
        definition.id,
        definition.version,
        { archived: true },
        crypto.randomUUID(),
      );
      await refresh();
    } catch (caught) {
      setError(problemText(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="grid gap-3">
      <h2 className="text-[13px] font-medium">{m.customFieldsTitle()}</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground">{m.customFieldsLead()}</p>
      <div className="grid gap-1.5">
        <Label htmlFor="cf-module">{m.customFieldsModuleLabel()}</Label>
        <Select value={module} onValueChange={(value) => setModule(value as CustomFieldModule)}>
          <SelectTrigger id="cf-module" aria-label={m.customFieldsModuleLabel()}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CUSTOM_FIELD_MODULES.map((value) => (
              <SelectItem key={value} value={value}>
                {MODULE_LABEL[value]()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ul className="grid gap-2">
        {active.length === 0 ? (
          <li className="text-[13px] text-muted-foreground">{m.customFieldsEmpty()}</li>
        ) : (
          active.map((definition) => (
            <li
              key={definition.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2"
            >
              <div className="grid gap-0.5">
                <p className="text-[14px] font-medium">{definition.label}</p>
                <p className="text-[12px] text-muted-foreground">
                  {TYPE_LABEL[definition.fieldType]()}
                  {definition.required ? ` · ${m.customFieldsRequired()}` : ''}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="min-h-12"
                disabled={pending}
                onClick={() => void archive(definition)}
              >
                {m.customFieldsArchive()}
              </Button>
            </li>
          ))
        )}
      </ul>
      <div className="grid gap-3 border-t border-border pt-3">
        <h3 className="text-[13px] font-medium">{m.customFieldsAdd()}</h3>
        <div className="grid gap-1.5">
          <Label htmlFor="cf-label">{m.customFieldsLabel()}</Label>
          <Input
            id="cf-label"
            value={label}
            maxLength={80}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cf-key">{m.customFieldsKey()}</Label>
          <Input
            id="cf-key"
            value={fieldKey}
            maxLength={40}
            placeholder={m.customFieldsKeyHint()}
            onChange={(event) => setFieldKey(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cf-type">{m.customFieldsType()}</Label>
          <Select value={fieldType} onValueChange={(value) => setFieldType(value as CustomFieldType)}>
            <SelectTrigger id="cf-type" aria-label={m.customFieldsType()}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUSTOM_FIELD_TYPES.map((value) => (
                <SelectItem key={value} value={value}>
                  {TYPE_LABEL[value]()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {fieldType === 'select' || fieldType === 'multi_select' ? (
          <div className="grid gap-1.5">
            <Label htmlFor="cf-options">{m.customFieldsOptions()}</Label>
            <Input
              id="cf-options"
              value={optionsText}
              placeholder={m.customFieldsOptionsHint()}
              onChange={(event) => setOptionsText(event.target.value)}
            />
          </div>
        ) : null}
        <label className="flex min-h-12 items-center gap-2 text-[13px]">
          <input type="checkbox" checked={required} onChange={(event) => setRequired(event.target.checked)} />
          {m.customFieldsRequired()}
        </label>
        {error === null ? null : (
          <p role="alert" className="text-[12px] text-destructive">
            {error}
          </p>
        )}
        <Button
          type="button"
          className="min-h-12 w-fit"
          disabled={pending || label.trim() === ''}
          onClick={() => void create()}
        >
          {m.customFieldsSave()}
        </Button>
      </div>
    </section>
  );
}
