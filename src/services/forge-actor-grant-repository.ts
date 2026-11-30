import { createHash } from 'node:crypto';
import { Filter, FilterConditions, kvs } from '@forge/kvs';
import { ActorGrant } from '../domain/authorization';
import { InitialHrGrantRepository } from './hr-bootstrap';
import { ActorGrantRepository, ResolverIdentity } from './authorization';
import type { ForgePolicyStorage } from './forge-policy-repository';

const GRANT_ENTITY = 'shiftwise-grant';
const BOOTSTRAP_ENTITY = 'shiftwise-bootstrap';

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

function parseGrant(value: unknown, identity: ResolverIdentity): ActorGrant | null {
  if (value === undefined) return null;
  if (!isRecord(value) || value.tenantId !== identity.tenantId ||
      value.accountId !== identity.accountId || value.role !== 'hr-admin' ||
      !Array.isArray(value.siteIds) || value.siteIds.length !== 1 ||
      typeof value.siteIds[0] !== 'string' || !value.siteIds[0] ||
      value.active !== true || value.revision !== 1) {
    throw new Error('Stored actor grant failed its integrity check.');
  }
  return value as unknown as ActorGrant;
}

/** Conditional, tenant-scoped persistence for the initial HR administrator. */
export function createForgeActorGrantRepository(
  storage: ForgePolicyStorage = kvs as unknown as ForgePolicyStorage,
): ActorGrantRepository & InitialHrGrantRepository {
  return {
    async findByIdentity(identity) {
      const value = await storage.entity(GRANT_ENTITY).get(grantKey(identity));
      return parseGrant(value, identity);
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
