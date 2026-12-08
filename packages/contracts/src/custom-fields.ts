import { z } from 'zod';
import { instantSchema, moneySchema, pageSchema, sealedSchema, uuidSchema, uuidV7Schema } from './common.js';

/** Modules that store class-C values in a `custom_fields` jsonb column. */
export const CUSTOM_FIELD_MODULES = [
  'houses',
  'residents',
  'house_guide_entries',
  'house_shutoffs',
  'contacts',
  'utilities',
  'maintenance_tasks',
  'rooms',
  'inventory_items',
  'recipes',
  'pantry_items',
] as const;
/** A module that may hold custom field definitions. */
export type CustomFieldModule = (typeof CUSTOM_FIELD_MODULES)[number];

/** Supported field types (phase 2 §6.24). */
export const CUSTOM_FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'money',
  'date',
  'boolean',
  'select',
  'multi_select',
  'url',
  'phone',
  'email',
] as const;
/** A custom field type. */
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Data classification of a definition. */
export const CUSTOM_FIELD_DATA_CLASSES = ['A', 'B', 'C'] as const;
/** Data classification of a definition. */
export type CustomFieldDataClass = (typeof CUSTOM_FIELD_DATA_CLASSES)[number];

/** Maximum active definitions per family and module. */
export const CUSTOM_FIELD_MAX_PER_MODULE = 50;

const moduleSchema = z.enum(CUSTOM_FIELD_MODULES);
const fieldTypeSchema = z.enum(CUSTOM_FIELD_TYPES);
const dataClassSchema = z.enum(CUSTOM_FIELD_DATA_CLASSES);
const fieldKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/u, 'field_key')
  .meta({ description: 'Stable key used in custom_fields jsonb' });
const sectionSchema = z
  .string()
  .regex(/^[a-z_]{2,40}$/u)
  .nullable();
const labelSchema = z.string().trim().min(1).max(80);
const optionsSchema = z.array(z.string().trim().min(1).max(80)).min(1).max(50);

/**
 * Values map written into an entity `custom_fields` column.
 * Keys are definition `fieldKey` values; shapes depend on `fieldType` and are checked in the service.
 */
export const customFieldsValuesSchema = z
  .record(z.string().min(1).max(40), z.unknown())
  .refine((value) => JSON.stringify(value).length <= 16_384, 'custom_fields_too_large')
  .meta({ id: 'CustomFieldsValues', description: 'Keyed custom field values for one row' });
/** Values map written into an entity `custom_fields` column. */
export type CustomFieldsValues = z.infer<typeof customFieldsValuesSchema>;

/** One custom field definition as returned by the API. */
export const customFieldDefinitionSchema = z
  .object({
    id: uuidV7Schema,
    familyId: uuidSchema,
    module: moduleSchema,
    section: sectionSchema,
    fieldKey: fieldKeySchema,
    fieldType: fieldTypeSchema,
    dataClass: dataClassSchema,
    label: labelSchema.nullable(),
    options: optionsSchema.nullable(),
    required: z.boolean(),
    sortOrder: z.int().min(0).max(32_767),
    archivedAt: instantSchema.nullable(),
    sealed: sealedSchema.nullable(),
    version: z.int().min(1),
    createdAt: instantSchema,
    updatedAt: instantSchema,
  })
  .strict()
  .meta({ id: 'CustomFieldDefinition' });
/** One custom field definition. */
export type CustomFieldDefinition = z.infer<typeof customFieldDefinitionSchema>;

/** Paginated list of definitions. */
export const customFieldDefinitionPageSchema = pageSchema(customFieldDefinitionSchema).meta({
  id: 'CustomFieldDefinitionPage',
});

/** Body of `POST /families/{familyId}/custom-fields`. */
export const createCustomFieldDefinitionRequestSchema = z
  .object({
    id: uuidV7Schema,
    module: moduleSchema,
    section: sectionSchema.optional(),
    fieldKey: fieldKeySchema,
    fieldType: fieldTypeSchema,
    dataClass: dataClassSchema.default('C'),
    label: labelSchema.nullable().optional(),
    options: optionsSchema.nullable().optional(),
    required: z.boolean().default(false),
    sortOrder: z.int().min(0).max(32_767).default(0),
    sealed: sealedSchema.nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const isClear = value.dataClass === 'C';
    const label = value.label ?? null;
    const sealed = value.sealed ?? null;
    if (isClear && label === null) {
      ctx.addIssue({ code: 'custom', message: 'Class C definitions need a label', path: ['label'] });
    }
    if (!isClear && label !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Class A/B definitions keep the label in the envelope',
        path: ['label'],
      });
    }
    if (isClear && sealed !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Class C definitions must not send an envelope',
        path: ['sealed'],
      });
    }
    if (!isClear && sealed === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Class A/B definitions need an envelope',
        path: ['sealed'],
      });
    }
    const needsOptions = value.fieldType === 'select' || value.fieldType === 'multi_select';
    if (needsOptions && (value.options === undefined || value.options === null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Select fields need options',
        path: ['options'],
      });
    }
    if (!needsOptions && value.options !== undefined && value.options !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Options are only for select fields',
        path: ['options'],
      });
    }
  })
  .meta({ id: 'CreateCustomFieldDefinitionRequest' });
/** Body of `POST /families/{familyId}/custom-fields`. */
export type CreateCustomFieldDefinitionRequest = z.infer<typeof createCustomFieldDefinitionRequestSchema>;

/** Body of `PATCH /families/{familyId}/custom-fields/{definitionId}`. */
export const updateCustomFieldDefinitionRequestSchema = z
  .object({
    section: sectionSchema.optional(),
    label: labelSchema.nullable().optional(),
    options: optionsSchema.nullable().optional(),
    required: z.boolean().optional(),
    sortOrder: z.int().min(0).max(32_767).optional(),
    sealed: sealedSchema.nullable().optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required')
  .meta({ id: 'UpdateCustomFieldDefinitionRequest' });
/** Body of `PATCH /families/{familyId}/custom-fields/{definitionId}`. */
export type UpdateCustomFieldDefinitionRequest = z.infer<typeof updateCustomFieldDefinitionRequestSchema>;

/** Query of `GET /families/{familyId}/custom-fields`. */
export const customFieldDefinitionListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().max(512).optional(),
    module: moduleSchema.optional(),
    includeArchived: z.coerce.boolean().default(false),
  })
  .strict();

/** Path parameters of one definition. */
export const customFieldDefinitionParamsSchema = z
  .object({ familyId: uuidSchema, definitionId: uuidV7Schema })
  .strict();

/**
 * Builds a Zod issue path for a custom field value.
 *
 * @param key - Field key.
 * @returns Path segments.
 */
export function customFieldValuePath(key: string): string[] {
  return ['customFields', key];
}

/**
 * Checks one clear-text value against a class-C definition.
 *
 * Preconditions: `definition.dataClass` is `C` and `definition.archivedAt` is null when writing.
 * Postconditions: returns an English problem detail when invalid, otherwise null.
 * Data contract: money uses `{ amountMinor, currency }`; multi_select is a string array.
 *
 * @param definition - Active class-C definition.
 * @param value - Submitted value.
 * @returns Error detail, or null when valid.
 */
export function validateCustomFieldValue(
  definition: Pick<CustomFieldDefinition, 'fieldKey' | 'fieldType' | 'options' | 'required' | 'label'>,
  value: unknown,
): string | null {
  if (value === null || value === undefined) {
    return definition.required ? `Field ${definition.fieldKey} is required` : null;
  }
  switch (definition.fieldType) {
    case 'text':
    case 'long_text': {
      if (typeof value !== 'string') {
        return `Field ${definition.fieldKey} must be text`;
      }
      const max = definition.fieldType === 'long_text' ? 4000 : 500;
      if (value.trim().length === 0 && definition.required) {
        return `Field ${definition.fieldKey} is required`;
      }
      if (value.length > max) {
        return `Field ${definition.fieldKey} is too long`;
      }
      return null;
    }
    case 'url':
    case 'phone':
    case 'email': {
      if (typeof value !== 'string' || value.trim().length === 0) {
        return definition.required
          ? `Field ${definition.fieldKey} is required`
          : `Field ${definition.fieldKey} must be text`;
      }
      if (value.length > 300) {
        return `Field ${definition.fieldKey} is too long`;
      }
      if (definition.fieldType === 'email' && !z.email().safeParse(value).success) {
        return `Field ${definition.fieldKey} must be an email address`;
      }
      if (definition.fieldType === 'url') {
        try {
          const parsed = new URL(value);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return `Field ${definition.fieldKey} must be a web address`;
          }
        } catch {
          return `Field ${definition.fieldKey} must be a web address`;
        }
      }
      if (definition.fieldType === 'phone' && !/^\+[1-9]\d{6,14}$/u.test(value)) {
        return `Field ${definition.fieldKey} must be a phone number`;
      }
      return null;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `Field ${definition.fieldKey} must be a number`;
      }
      return null;
    }
    case 'money': {
      const parsed = moneySchema.safeParse(value);
      return parsed.success ? null : `Field ${definition.fieldKey} must be an amount with currency`;
    }
    case 'date': {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
        return `Field ${definition.fieldKey} must be a date`;
      }
      return null;
    }
    case 'boolean': {
      return typeof value === 'boolean' ? null : `Field ${definition.fieldKey} must be true or false`;
    }
    case 'select': {
      if (typeof value !== 'string') {
        return `Field ${definition.fieldKey} must be one of the options`;
      }
      if (!(definition.options ?? []).includes(value)) {
        return `Field ${definition.fieldKey} must be one of the options`;
      }
      return null;
    }
    case 'multi_select': {
      if (!Array.isArray(value) || !value.every((entry): entry is string => typeof entry === 'string')) {
        return `Field ${definition.fieldKey} must be a list of options`;
      }
      const selected: readonly string[] = value;
      const allowed = new Set(definition.options ?? []);
      if (selected.some((entry) => !allowed.has(entry))) {
        return `Field ${definition.fieldKey} must be a list of options`;
      }
      if (definition.required && selected.length === 0) {
        return `Field ${definition.fieldKey} is required`;
      }
      return null;
    }
    default: {
      return `Field ${definition.fieldKey} has an unsupported type`;
    }
  }
}
