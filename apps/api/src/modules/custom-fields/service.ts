import {
  encodeCursor,
  type CreateCustomFieldDefinitionRequest,
  type CustomFieldDefinition,
  type CustomFieldModule,
  type Sealed,
  type UpdateCustomFieldDefinitionRequest,
} from '@domusafe/contracts';
import { fromBase64Url, toBase64Url } from '@domusafe/crypto';
import { recordAudit, withContext, type Database, type Transaction } from '@domusafe/db';
import { ProblemError, classifyDatabaseError } from '../../http/problem.js';
import type { TenantContext } from '../../types.js';
import * as repo from './repository.js';
import { assertDefinitionLimit, countActiveDefinitions } from './validate.js';

/** One page of a list. */
export interface Page<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

const account = (accountId: string): { kind: 'account'; accountId: string } => ({
  kind: 'account',
  accountId,
});

function rethrowDatabaseError(error: unknown): never {
  if (error instanceof ProblemError) {
    throw error;
  }
  const failure = classifyDatabaseError(error);
  switch (failure.kind) {
    case 'rls_denied':
      throw new ProblemError('forbidden');
    case 'unique':
      throw new ProblemError('duplicate');
    case 'foreign_key':
      throw new ProblemError('validation_failed', {
        detail: 'A referenced item does not exist in this family',
      });
    case 'check':
      throw new ProblemError('domain_rule_violated', {
        detail: `Constraint ${failure.constraint ?? 'check'} violated`,
      });
    case 'other':
      throw error;
  }
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrowDatabaseError(error);
  }
}

function conflict(currentVersion: number): never {
  throw new ProblemError('version_conflict', { currentVersion });
}

function sealedOf(row: repo.DefinitionRow): Sealed | null {
  if (
    row.encScopeId === null ||
    row.encKeyVersion === null ||
    row.encDek === null ||
    row.encPayload === null
  ) {
    return null;
  }
  return {
    scopeId: row.encScopeId,
    keyVersion: row.encKeyVersion,
    dek: toBase64Url(row.encDek),
    payload: toBase64Url(row.encPayload),
  };
}

function view(row: repo.DefinitionRow): CustomFieldDefinition {
  return {
    id: row.id,
    familyId: row.familyId,
    module: row.module as CustomFieldModule,
    section: row.section,
    fieldKey: row.fieldKey,
    fieldType: row.fieldType as CustomFieldDefinition['fieldType'],
    dataClass: row.dataClass,
    label: row.label,
    options: Array.isArray(row.options) ? row.options.map(String) : null,
    required: row.required,
    sortOrder: row.sortOrder,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    sealed: sealedOf(row),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function envelopeOf(sealed: Sealed | null | undefined): {
  encScopeId: string | null;
  encKeyVersion: number | null;
  encDek: Uint8Array<ArrayBuffer> | null;
  encPayload: Uint8Array<ArrayBuffer> | null;
} {
  if (sealed === null || sealed === undefined) {
    return { encScopeId: null, encKeyVersion: null, encDek: null, encPayload: null };
  }
  return {
    encScopeId: sealed.scopeId,
    encKeyVersion: sealed.keyVersion,
    encDek: fromBase64Url(sealed.dek),
    encPayload: fromBase64Url(sealed.payload),
  };
}

function pageOf(
  rows: repo.DefinitionRow[],
  limit: number,
): Page<CustomFieldDefinition> {
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const last = slice.at(-1);
  return {
    items: slice.map(view),
    nextCursor: hasMore && last !== undefined ? encodeCursor([last.createdAt.toISOString(), last.id]) : null,
  };
}

/**
 * Custom field definition use cases (phase 3 §5.13).
 *
 * Definitions are Premium-gated on the route. Entity modules call {@link resolveCustomFieldsWrite}
 * from `validate.ts` when writing `custom_fields` jsonb values.
 */
export interface CustomFieldsService {
  /**
   * Lists definitions of the family.
   *
   * @param tenant - Resolved tenant.
   * @param query - Module filter, archive flag and page.
   * @returns One page.
   */
  list(
    tenant: TenantContext,
    query: {
      readonly module: CustomFieldModule | undefined;
      readonly includeArchived: boolean;
      readonly limit: number;
      readonly after: readonly [string, string] | null;
    },
  ): Promise<Page<CustomFieldDefinition>>;

  /**
   * Creates a definition.
   *
   * @param tenant - Resolved tenant.
   * @param input - Validated body.
   * @returns The definition.
   */
  create(tenant: TenantContext, input: CreateCustomFieldDefinitionRequest): Promise<CustomFieldDefinition>;

  /**
   * Updates or archives a definition.
   *
   * @param tenant - Resolved tenant.
   * @param definitionId - Definition id.
   * @param expectedVersion - Version from `If-Match`.
   * @param patch - Validated body.
   * @returns The definition.
   */
  update(
    tenant: TenantContext,
    definitionId: string,
    expectedVersion: number,
    patch: UpdateCustomFieldDefinitionRequest,
  ): Promise<CustomFieldDefinition>;
}

/**
 * Builds the custom fields service.
 *
 * @param db - Database handle.
 * @returns Service.
 */
export function createCustomFieldsService(db: Database): CustomFieldsService {
  async function inFamily<T>(tenant: TenantContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return withContext(db, { principal: account(tenant.accountId), familyId: tenant.familyId }, work);
  }

  return {
    async list(tenant, query) {
      return inFamily(tenant, async (tx) => {
        const rows = await repo.listDefinitions(tx, {
          familyId: tenant.familyId,
          module: query.module ?? null,
          includeArchived: query.includeArchived,
          limit: query.limit,
          after: query.after,
        });
        return pageOf(rows, query.limit);
      });
    },

    async create(tenant, input) {
      return guarded(() =>
        inFamily(tenant, async (tx) => {
          const active = await countActiveDefinitions(tx, tenant.familyId, input.module);
          assertDefinitionLimit(active);
          const envelope = envelopeOf(input.sealed);
          const row = await repo.insertDefinition(tx, {
            id: input.id,
            familyId: tenant.familyId,
            module: input.module,
            section: input.section ?? null,
            fieldKey: input.fieldKey,
            fieldType: input.fieldType,
            dataClass: input.dataClass,
            label: input.label ?? null,
            options: input.options ?? null,
            required: input.required,
            sortOrder: input.sortOrder,
            encScopeId: envelope.encScopeId,
            encKeyVersion: envelope.encKeyVersion,
            encDek: envelope.encDek,
            encPayload: envelope.encPayload,
            createdBy: tenant.accountId,
          });
          await recordAudit(tx, {
            familyId: tenant.familyId,
            actor: { kind: 'account', id: tenant.accountId },
            action: 'custom_fields.definition.created',
            resourceType: 'custom_field_definitions',
            resourceId: row.id,
            outcome: 'success',
            metadata: { module: row.module, fieldKey: row.fieldKey, version: row.version },
          });
          return view(row);
        }),
      );
    },

    async update(tenant, definitionId, expectedVersion, patch) {
      return guarded(() =>
        inFamily(tenant, async (tx) => {
          const current = await repo.findDefinition(tx, tenant.familyId, definitionId);
          if (current === null) {
            throw new ProblemError('not_found');
          }
          const envelope =
            patch.sealed === undefined
              ? undefined
              : envelopeOf(patch.sealed);
          const updated = await repo.updateDefinition(
            tx,
            { familyId: tenant.familyId, definitionId, expectedVersion },
            {
              ...(patch.section === undefined ? {} : { section: patch.section }),
              ...(patch.label === undefined ? {} : { label: patch.label }),
              ...(patch.options === undefined ? {} : { options: patch.options }),
              ...(patch.required === undefined ? {} : { required: patch.required }),
              ...(patch.sortOrder === undefined ? {} : { sortOrder: patch.sortOrder }),
              ...(patch.archived === undefined
                ? {}
                : { archivedAt: patch.archived ? (current.archivedAt ?? new Date()) : null }),
              ...(envelope === undefined
                ? {}
                : {
                    encScopeId: envelope.encScopeId,
                    encKeyVersion: envelope.encKeyVersion,
                    encDek: envelope.encDek,
                    encPayload: envelope.encPayload,
                  }),
              updatedBy: tenant.accountId,
            },
          );
          if (updated === null) {
            conflict(current.version);
          }
          await recordAudit(tx, {
            familyId: tenant.familyId,
            actor: { kind: 'account', id: tenant.accountId },
            action:
              patch.archived === true
                ? 'custom_fields.definition.archived'
                : 'custom_fields.definition.updated',
            resourceType: 'custom_field_definitions',
            resourceId: definitionId,
            outcome: 'success',
            metadata: { module: updated.module, fieldKey: updated.fieldKey, version: updated.version },
          });
          return view(updated);
        }),
      );
    },
  };
}
