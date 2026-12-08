import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { customFieldDefinitions, type Transaction } from '@domusafe/db';

/** Row of `custom_field_definitions`. */
export type DefinitionRow = typeof customFieldDefinitions.$inferSelect;

interface Page {
  readonly limit: number;
  readonly after: readonly [string, string] | null;
}

/** Columns written on insert. */
export interface DefinitionInsert {
  readonly id: string;
  readonly familyId: string;
  readonly module: string;
  readonly section: string | null;
  readonly fieldKey: string;
  readonly fieldType: string;
  readonly dataClass: 'A' | 'B' | 'C';
  readonly label: string | null;
  readonly options: string[] | null;
  readonly required: boolean;
  readonly sortOrder: number;
  readonly encScopeId: string | null;
  readonly encKeyVersion: number | null;
  readonly encDek: Uint8Array<ArrayBuffer> | null;
  readonly encPayload: Uint8Array<ArrayBuffer> | null;
  readonly createdBy: string;
}

/** Columns that may change on update. */
export interface DefinitionPatch {
  readonly section?: string | null;
  readonly label?: string | null;
  readonly options?: string[] | null;
  readonly required?: boolean;
  readonly sortOrder?: number;
  readonly archivedAt?: Date | null;
  readonly encScopeId?: string | null;
  readonly encKeyVersion?: number | null;
  readonly encDek?: Uint8Array<ArrayBuffer> | null;
  readonly encPayload?: Uint8Array<ArrayBuffer> | null;
  readonly updatedBy: string;
}

/**
 * Inserts a definition.
 *
 * @param tx - Transaction with manager context.
 * @param input - Row values.
 * @returns The inserted row.
 */
export async function insertDefinition(tx: Transaction, input: DefinitionInsert): Promise<DefinitionRow> {
  const [row] = await tx
    .insert(customFieldDefinitions)
    .values({
      id: input.id,
      familyId: input.familyId,
      module: input.module,
      section: input.section,
      fieldKey: input.fieldKey,
      fieldType: input.fieldType,
      dataClass: input.dataClass,
      label: input.label,
      options: input.options,
      required: input.required,
      sortOrder: input.sortOrder,
      encScopeId: input.encScopeId,
      encKeyVersion: input.encKeyVersion,
      encDek: input.encDek,
      encPayload: input.encPayload,
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
    })
    .returning();
  if (row === undefined) {
    throw new Error('Custom field definition insert returned no row');
  }
  return row;
}

/**
 * Lists definitions of a family, optionally filtered by module.
 *
 * @param tx - Transaction.
 * @param scope - Family, filters and page.
 * @returns Up to `limit + 1` rows.
 */
export async function listDefinitions(
  tx: Transaction,
  scope: {
    readonly familyId: string;
    readonly module: string | null;
    readonly includeArchived: boolean;
  } & Page,
): Promise<DefinitionRow[]> {
  const after =
    scope.after === null
      ? undefined
      : sql`(${customFieldDefinitions.createdAt}, ${customFieldDefinitions.id}) > (${scope.after[0]}::timestamptz, ${scope.after[1]})`;
  return tx
    .select()
    .from(customFieldDefinitions)
    .where(
      and(
        eq(customFieldDefinitions.familyId, scope.familyId),
        scope.module === null ? undefined : eq(customFieldDefinitions.module, scope.module),
        scope.includeArchived ? undefined : isNull(customFieldDefinitions.archivedAt),
        after,
      ),
    )
    .orderBy(
      asc(customFieldDefinitions.sortOrder),
      asc(customFieldDefinitions.createdAt),
      asc(customFieldDefinitions.id),
    )
    .limit(scope.limit + 1);
}

/**
 * Reads one definition.
 *
 * @param tx - Transaction.
 * @param familyId - Family id.
 * @param definitionId - Definition id.
 * @returns The row, or null.
 */
export async function findDefinition(
  tx: Transaction,
  familyId: string,
  definitionId: string,
): Promise<DefinitionRow | null> {
  const [row] = await tx
    .select()
    .from(customFieldDefinitions)
    .where(
      and(eq(customFieldDefinitions.familyId, familyId), eq(customFieldDefinitions.id, definitionId)),
    );
  return row ?? null;
}

/**
 * Updates a definition when the version matches.
 *
 * @param tx - Transaction.
 * @param target - Family, id and expected version.
 * @param patch - Columns to change.
 * @returns The updated row, or null on version mismatch.
 */
export async function updateDefinition(
  tx: Transaction,
  target: { readonly familyId: string; readonly definitionId: string; readonly expectedVersion: number },
  patch: DefinitionPatch,
): Promise<DefinitionRow | null> {
  const [row] = await tx
    .update(customFieldDefinitions)
    .set({
      ...(patch.section === undefined ? {} : { section: patch.section }),
      ...(patch.label === undefined ? {} : { label: patch.label }),
      ...(patch.options === undefined ? {} : { options: patch.options }),
      ...(patch.required === undefined ? {} : { required: patch.required }),
      ...(patch.sortOrder === undefined ? {} : { sortOrder: patch.sortOrder }),
      ...(patch.archivedAt === undefined ? {} : { archivedAt: patch.archivedAt }),
      ...(patch.encScopeId === undefined ? {} : { encScopeId: patch.encScopeId }),
      ...(patch.encKeyVersion === undefined ? {} : { encKeyVersion: patch.encKeyVersion }),
      ...(patch.encDek === undefined ? {} : { encDek: patch.encDek }),
      ...(patch.encPayload === undefined ? {} : { encPayload: patch.encPayload }),
      updatedBy: patch.updatedBy,
      version: sql`${customFieldDefinitions.version} + 1`,
    })
    .where(
      and(
        eq(customFieldDefinitions.familyId, target.familyId),
        eq(customFieldDefinitions.id, target.definitionId),
        eq(customFieldDefinitions.version, target.expectedVersion),
      ),
    )
    .returning();
  return row ?? null;
}
