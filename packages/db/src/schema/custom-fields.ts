import {
  boolean,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, instant } from '../columns.js';
import { dataClassEnum } from './enums.js';

/**
 * Premium custom field definition for one family module (phase 2 §6.24).
 *
 * Class C rows keep `label` and `options` in clear text. Class A/B keep the label inside
 * `enc_payload` and leave `label` null. Values for class C live on each entity's `custom_fields`.
 */
export const customFieldDefinitions = pgTable('custom_field_definitions', {
  id: uuid('id').primaryKey(),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  familyId: uuid('family_id').notNull(),
  module: text('module').notNull(),
  section: text('section'),
  fieldKey: text('field_key').notNull(),
  fieldType: text('field_type').notNull(),
  dataClass: dataClassEnum('data_class').notNull(),
  label: text('label'),
  options: jsonb('options').$type<string[] | null>(),
  required: boolean('required').notNull().default(false),
  sortOrder: smallint('sort_order').notNull().default(0),
  archivedAt: instant('archived_at'),
  encScopeId: uuid('enc_scope_id'),
  encKeyVersion: integer('enc_key_version'),
  encDek: bytea('enc_dek'),
  encPayload: bytea('enc_payload'),
});
