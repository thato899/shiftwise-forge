import { createHash } from 'node:crypto';
import { Filter, FilterConditions, kvs } from '@forge/kvs';
import { ActorGrant } from '../domain/authorization';
import type { GrantAccessAuditEvent, GrantManagementRepository } from './grant-management';
import { InitialHrGrantRepository } from './hr-bootstrap';
import { ActorGrantRepository, ResolverIdentity } from './authorization';
import type { ForgePolicyStorage } from './forge-policy-repository';
import type { FirstSiteRepository } from './first-site-bootstrap';
import { siteKey, type SiteRecord } from './forge-site-scope';

const GRANT_ENTITY = 'shiftwise-grant';
const BOOTSTRAP_ENTITY = 'shiftwise-bootstrap';
const ACCESS_AUDIT_ENTITY = 'shiftwise-access-audit';

interface BootstrapMarker {
  tenantId: string;
  accountId: string;
  siteId: string;
  occurredAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function grantKey(identity: ResolverIdentity): string {
  return `actor-grant:${digest(`${identity.tenantId}\u0000${identity.accountId}`)}`;
}

function bootstrapKey(tenantId: string): string {
  return `first-hr-admin:${digest(tenantId)}`;
}

function accessAuditKey(identity: ResolverIdentity, revision: number): string {
  return `access-grant-audit:${digest(`${identity.tenantId}\u0000${identity.accountId}`)}:${revision}`;
}

function parseGrant(value: unknown, identity: ResolverIdentity): ActorGrant | null {
  if (value === undefined) return null;
  const roles = ['employee', 'shift-manager', 'hr-admin', 'auditor'];
  if (!isRecord(value) || value.tenantId !== identity.tenantId ||
      value.accountId !== identity.accountId || !roles.includes(String(value.role)) ||
      !Array.isArray(value.siteIds) || value.siteIds.length !== 1 ||
      typeof value.siteIds[0] !== 'string' || !value.siteIds[0] || value.siteIds[0] === '*' ||
      typeof value.active !== 'boolean' || typeof value.revision !== 'number' ||
      !Number.isInteger(value.revision) || value.revision < 1 ||
      (value.role === 'employee' && (typeof value.employeeId !== 'string' || !value.employeeId.trim())) ||
      (value.role !== 'employee' && value.employeeId !== undefined)) {
    throw new Error('Stored actor grant failed its integrity check.');
  }
  return value as unknown as ActorGrant;
}

/** Conditional, tenant-scoped persistence for the initial HR administrator. */
export function createForgeActorGrantRepository(
  storage: ForgePolicyStorage = kvs as unknown as ForgePolicyStorage,
): ActorGrantRepository & InitialHrGrantRepository & GrantManagementRepository & FirstSiteRepository {
  return {
    async findByIdentity(identity) {
      const value = await storage.entity(GRANT_ENTITY).get(grantKey(identity));
      return parseGrant(value, identity);
    },

    async createGrantWithAudit(input) {
      const { grant, auditEvent } = input;
      if (grant.tenantId !== auditEvent.tenantId || grant.accountId !== auditEvent.targetAccountId ||
          grant.role !== auditEvent.role || grant.revision !== 1 || grant.active !== true ||
          !grant.tenantId || !grant.accountId || !auditEvent.actorAccountId ||
          !Number.isInteger(auditEvent.actorGrantRevision) || auditEvent.actorGrantRevision < 1 ||
          (!Array.isArray(grant.siteIds) || grant.siteIds.length !== 1 ||
          grant.siteIds[0] !== auditEvent.siteId || !grant.siteIds[0] || grant.siteIds[0] === '*') ||
          !(['employee', 'shift-manager', 'auditor'] as readonly string[]).includes(grant.role) || (grant.role === 'employee' && !grant.employeeId) ||
          (grant.role !== 'employee' && grant.employeeId !== undefined) ||
          auditEvent.grantRevision !== grant.revision) {
        throw new Error('Access grant and audit scope are inconsistent.');
      }
      const identity = { tenantId: grant.tenantId, accountId: grant.accountId };
      const grantStorageKey = grantKey(identity);
      const auditStorageKey = accessAuditKey(identity, grant.revision);
      const transaction = storage.transact()
        .set(grantStorageKey, grant, {
          entityName: GRANT_ENTITY,
          conditions: new Filter<ActorGrant>().and('revision', FilterConditions.notExists()),
        })
        .set(auditStorageKey, auditEvent, {
          entityName: ACCESS_AUDIT_ENTITY,
          conditions: new Filter<GrantAccessAuditEvent>().and('grantRevision', FilterConditions.notExists()),
        });
      try {
        await transaction.execute();
        return true;
      } catch (error) {
        const latest = await storage.entity(GRANT_ENTITY).get(grantStorageKey);
        if (latest !== undefined) return false;
        const orphanedAudit = await storage.entity(ACCESS_AUDIT_ENTITY).get(auditStorageKey);
        if (orphanedAudit !== undefined) throw new Error('Access audit exists without its grant.');
        throw error;
      }
    },

    async revokeGrantWithAudit({ previous, revoked, auditEvent }) {
      const identity = { tenantId: previous.tenantId, accountId: previous.accountId };
      if (previous.role === 'hr-admin' || !previous.active || revoked.active ||
          revoked.tenantId !== identity.tenantId || revoked.accountId !== identity.accountId ||
          previous.siteIds.length !== 1 || revoked.siteIds.length !== 1 ||
          previous.siteIds[0] !== auditEvent.siteId || revoked.siteIds[0] !== auditEvent.siteId ||
          revoked.role !== previous.role || auditEvent.role !== previous.role ||
          revoked.revision !== previous.revision + 1 ||
          auditEvent.grantRevision !== revoked.revision ||
          auditEvent.tenantId !== identity.tenantId ||
          auditEvent.targetAccountId !== identity.accountId ||
          auditEvent.type !== 'actor-grant.revoked') {
        throw new Error('Revocation scope or revision is inconsistent.');
      }
      const key = grantKey(identity);
      const transaction = storage.transact()
        .set(key, revoked, {
          entityName: GRANT_ENTITY,
          conditions: new Filter<ActorGrant>().and('revision', FilterConditions.equalTo(previous.revision)),
        })
        .set(accessAuditKey(identity, revoked.revision), auditEvent, {
          entityName: ACCESS_AUDIT_ENTITY,
          conditions: new Filter<GrantAccessAuditEvent>().and('grantRevision', FilterConditions.notExists()),
        });
      try {
        await transaction.execute();
        return true;
      } catch (error) {
        const latest = await this.findByIdentity(identity);
        if (latest?.revision !== previous.revision) return false;
        throw error;
      }
    },

    async bootstrapFirstSite(input) {
      const identity = { tenantId: input.tenantId, accountId: input.accountId };
      const grant: ActorGrant = {
        ...identity, role: 'hr-admin', siteIds: [input.siteId], active: true, revision: 1,
      };
      const marker: BootstrapMarker = input;
      const site: SiteRecord = { tenantId: input.tenantId, siteId: input.siteId, active: true };
      const transaction = storage.transact()
        .set(grantKey(identity), grant, {
          entityName: GRANT_ENTITY,
          conditions: new Filter<ActorGrant>().and('revision', FilterConditions.notExists()),
        })
        .set(bootstrapKey(input.tenantId), marker, {
          entityName: BOOTSTRAP_ENTITY,
          conditions: new Filter<BootstrapMarker>().and('tenantId', FilterConditions.notExists()),
        })
        .set(siteKey(input.tenantId, input.siteId), site, {
          entityName: 'shiftwise-site',
          conditions: new Filter<SiteRecord>().and('tenantId', FilterConditions.notExists()),
        });
      try {
        await transaction.execute();
        return true;
      } catch (error) {
        const latest = await storage.entity(BOOTSTRAP_ENTITY).get(bootstrapKey(input.tenantId));
        if (latest !== undefined) return false;
        throw error;
      }
    },

    async bootstrapFirstHrAdmin(input) {
      const identity = { tenantId: input.tenantId, accountId: input.accountId };
      const grant: ActorGrant = {
        ...identity,
        role: 'hr-admin',
        siteIds: [input.siteId],
        active: true,
        revision: 1,
      };
      const marker: BootstrapMarker = input;
      const transaction = storage.transact()
        .set(grantKey(identity), grant, {
          entityName: GRANT_ENTITY,
          conditions: new Filter<ActorGrant>().and('revision', FilterConditions.notExists()),
        })
        .set(bootstrapKey(input.tenantId), marker, {
          entityName: BOOTSTRAP_ENTITY,
          conditions: new Filter<BootstrapMarker>().and('tenantId', FilterConditions.notExists()),
        });
      try {
        await transaction.execute();
        return true;
      } catch (error) {
        const latest = await storage.entity(BOOTSTRAP_ENTITY).get(bootstrapKey(input.tenantId));
        if (latest !== undefined) return false;
        throw error;
      }
    },
  };
}
