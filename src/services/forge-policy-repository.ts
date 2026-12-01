import { createHash } from 'node:crypto';
import { Filter, FilterConditions, kvs } from '@forge/kvs';
import { StaffingPolicyConfiguration } from '../domain/models';
import {
  PolicyAuditEvent,
  PolicyConfigurationRepository,
} from './policy-configuration';

const POLICY_ENTITY = 'shiftwise-policy';
const AUDIT_ENTITY = 'shiftwise-audit';

interface StoredPolicy {
  tenantId: string;
  siteId: string;
  revision: number;
  configuration: StaffingPolicyConfiguration;
}

interface ForgeEntityReader {
  get(key: string): Promise<unknown | undefined>;
}

interface ForgeTransaction {
  set(
    key: string,
    value: unknown,
    entity: { entityName: string; conditions?: unknown },
  ): ForgeTransaction;
  execute(): Promise<void>;
}

/** Narrow seam for synthetic tests; production uses @forge/kvs. */
export interface ForgePolicyStorage {
  entity(entityName: string): ForgeEntityReader;
  transact(): ForgeTransaction;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scopeKey(tenantId: string, siteId: string): string {
  const digest = createHash('sha256').update(`${tenantId}\u0000${siteId}`).digest('hex');
  return `site-policy:${digest}`;
}

function auditKey(tenantId: string, siteId: string, revision: number): string {
  const digest = createHash('sha256').update(`${tenantId}\u0000${siteId}`).digest('hex');
  return `policy-audit:${digest}:${revision}`;
}

function assertStoredPolicy(
  value: unknown,
  tenantId: string,
  siteId: string,
): StoredPolicy {
  if (!isRecord(value) || value.tenantId !== tenantId || value.siteId !== siteId ||
      typeof value.revision !== 'number' || !Number.isInteger(value.revision) ||
      !isRecord(value.configuration) || value.configuration.tenantId !== tenantId ||
      value.configuration.siteId !== siteId || value.configuration.revision !== value.revision) {
    throw new Error('Stored staffing policy failed its tenant/site integrity check.');
  }
  return value as unknown as StoredPolicy;
}

/**
 * Forge-backed policy persistence. Policy and audit are written in one Custom
 * Entity Store transaction. The policy row's expected revision condition is the
 * concurrency gate; audit rows are append-only and revision keyed.
 */
export function createForgePolicyConfigurationRepository(
  storage: ForgePolicyStorage = kvs as unknown as ForgePolicyStorage,
): PolicyConfigurationRepository {
  return {
    async load(tenantId, siteId) {
      const value = await storage.entity(POLICY_ENTITY).get(scopeKey(tenantId, siteId));
      if (value === undefined) return null;
      return assertStoredPolicy(value, tenantId, siteId).configuration;
    },

    async commitIfRevisionMatches(input) {
      const { tenantId, siteId, expectedRevision, configuration, auditEvent } = input;
      if (configuration.tenantId !== tenantId || configuration.siteId !== siteId ||
          configuration.revision !== expectedRevision + 1 ||
          auditEvent.tenantId !== tenantId || auditEvent.siteId !== siteId ||
          auditEvent.policyId !== configuration.id ||
          auditEvent.policyRevision !== configuration.revision) {
        throw new Error('Policy commit scope or revision is inconsistent.');
      }

      const key = scopeKey(tenantId, siteId);
      const policyConditions = expectedRevision === 0
        ? new Filter<StoredPolicy>().and('revision', FilterConditions.notExists())
        : new Filter<StoredPolicy>().and('revision', FilterConditions.equalTo(expectedRevision));
      const auditConditions = new Filter<PolicyAuditEvent>().and('policyRevision', FilterConditions.notExists());
      const transaction = storage.transact()
        .set(key, { tenantId, siteId, revision: configuration.revision, configuration }, {
          entityName: POLICY_ENTITY,
          conditions: policyConditions,
        })
        .set(auditKey(tenantId, siteId, configuration.revision), auditEvent, {
          entityName: AUDIT_ENTITY,
          conditions: auditConditions,
        });

      try {
        await transaction.execute();
        return true;
      } catch (error) {
        // Distinguish an optimistic conflict from an outage/invalid transaction.
        // A failed transaction with the same current revision is not swallowed.
        const latest = await this.load(tenantId, siteId);
        const latestRevision = isRecord(latest) && typeof latest.revision === 'number'
          ? latest.revision
          : 0;
        if (latestRevision !== expectedRevision) return false;
        throw error;
      }
    },
  };
}
