import {
  CUSTOM_FIELD_MAX_PER_MODULE,
  customFieldsValuesSchema,
  validateCustomFieldValue,
  type CustomFieldModule,
  type CustomFieldsValues,
} from '@domusafe/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { customFieldDefinitions, type Transaction } from '@domusafe/db';
import { hasFeature, minimumPlanFor, type PlanTier } from '@domusafe/plans';
import { ProblemError } from '../../http/problem.js';

/** Active class-C definition used to validate entity values. */
export interface ActiveCustomFieldDefinition {
  readonly fieldKey: string;
  readonly fieldType: string;
  readonly options: string[] | null;
  readonly required: boolean;
  readonly label: string | null;
  readonly dataClass: 'A' | 'B' | 'C';
}

/**
 * Loads active definitions of one module for value validation.
 *
 * Preconditions: the transaction has the family context.
 * Postconditions: only non-archived rows are returned, ordered for display.
 * Data contract: class A/B rows are included so writers can reject clear-text values for them.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @param module - Module catalogue key.
 * @returns Active definitions.
 */
export async function listActiveDefinitions(
  tx: Transaction,
  familyId: string,
  module: CustomFieldModule,
): Promise<ActiveCustomFieldDefinition[]> {
  const rows = await tx
    .select({
      fieldKey: customFieldDefinitions.fieldKey,
      fieldType: customFieldDefinitions.fieldType,
      options: customFieldDefinitions.options,
      required: customFieldDefinitions.required,
      label: customFieldDefinitions.label,
      dataClass: customFieldDefinitions.dataClass,
    })
    .from(customFieldDefinitions)
    .where(
      and(
        eq(customFieldDefinitions.familyId, familyId),
        eq(customFieldDefinitions.module, module),
        isNull(customFieldDefinitions.archivedAt),
      ),
    )
    .orderBy(asc(customFieldDefinitions.sortOrder), asc(customFieldDefinitions.createdAt));
  return rows.map((row) => ({
    fieldKey: row.fieldKey,
    fieldType: row.fieldType,
    options: Array.isArray(row.options) ? row.options.map(String) : null,
    required: row.required,
    label: row.label,
    dataClass: row.dataClass,
  }));
}

/**
 * Counts active definitions of one module.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @param module - Module catalogue key.
 * @returns Active count.
 */
export async function countActiveDefinitions(
  tx: Transaction,
  familyId: string,
  module: CustomFieldModule,
): Promise<number> {
  const rows = await listActiveDefinitions(tx, familyId, module);
  return rows.length;
}

/**
 * Validates and normalizes a `custom_fields` write for one module.
 *
 * Preconditions: when `values` is provided the family plan must include `custom_fields`.
 * Postconditions: returned object only contains keys of active class-C definitions.
 * Data contract: unknown keys and class A/B keys are rejected; required fields must be present.
 *
 * @param input - Plan tier, module, submitted values and loaded definitions.
 * @returns Validated values map.
 */
export function assertCustomFieldValues(input: {
  readonly tier: PlanTier;
  readonly module: CustomFieldModule;
  readonly values: CustomFieldsValues;
  readonly definitions: readonly ActiveCustomFieldDefinition[];
}): CustomFieldsValues {
  if (!hasFeature(input.tier, 'custom_fields')) {
    throw new ProblemError('plan_required', { requiredPlan: minimumPlanFor('custom_fields') });
  }
  const parsed = customFieldsValuesSchema.safeParse(input.values);
  if (!parsed.success) {
    throw new ProblemError('validation_failed', {
      detail: 'Custom field values are not valid',
      errors: parsed.error.issues.map((issue) => ({
        path: `customFields${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`,
        code: issue.code,
        message: issue.message,
      })),
    });
  }
  const byKey = new Map(input.definitions.map((definition) => [definition.fieldKey, definition]));
  const errors: { path: string; code: string; message: string }[] = [];
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    const definition = byKey.get(key);
    if (definition === undefined) {
      errors.push({
        path: `customFields.${key}`,
        code: 'unknown_field',
        message: `Unknown custom field ${key}`,
      });
      continue;
    }
    if (definition.dataClass !== 'C') {
      errors.push({
        path: `customFields.${key}`,
        code: 'encrypted_field',
        message: `Field ${key} is encrypted and cannot be written in clear text`,
      });
      continue;
    }
    const detail = validateCustomFieldValue(
      {
        fieldKey: definition.fieldKey,
        fieldType: definition.fieldType as never,
        options: definition.options,
        required: definition.required,
        label: definition.label,
      },
      value,
    );
    if (detail !== null) {
      errors.push({ path: `customFields.${key}`, code: 'invalid_value', message: detail });
      continue;
    }
    next[key] = value;
  }
  for (const definition of input.definitions) {
    if (definition.dataClass !== 'C' || !definition.required) {
      continue;
    }
    if (!(definition.fieldKey in next)) {
      errors.push({
        path: `customFields.${definition.fieldKey}`,
        code: 'required',
        message: `Field ${definition.fieldKey} is required`,
      });
    }
  }
  if (errors.length > 0) {
    throw new ProblemError('validation_failed', {
      detail: 'Custom field values do not match the definitions',
      errors,
    });
  }
  return next;
}

/**
 * Resolves an optional customFields write: undefined leaves the column alone, otherwise validates.
 *
 * @param input - Tier, module, optional values and definitions.
 * @returns Validated values, or `undefined` when the caller did not send the field.
 */
export function resolveCustomFieldsWrite(input: {
  readonly tier: PlanTier;
  readonly module: CustomFieldModule;
  readonly values: CustomFieldsValues | undefined;
  readonly definitions: readonly ActiveCustomFieldDefinition[];
}): CustomFieldsValues | undefined {
  if (input.values === undefined) {
    return undefined;
  }
  return assertCustomFieldValues({
    tier: input.tier,
    module: input.module,
    values: input.values,
    definitions: input.definitions,
  });
}

/**
 * Ensures the family is under the per-module active definition limit before inserting.
 *
 * @param count - Current active count.
 */
export function assertDefinitionLimit(count: number): void {
  if (count >= CUSTOM_FIELD_MAX_PER_MODULE) {
    throw new ProblemError('plan_limit_reached', {
      detail: `At most ${String(CUSTOM_FIELD_MAX_PER_MODULE)} custom fields per section`,
      limit: CUSTOM_FIELD_MAX_PER_MODULE,
      usage: count,
    });
  }
}
