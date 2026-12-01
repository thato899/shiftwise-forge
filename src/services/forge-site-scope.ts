import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import type { AuthorizationScopeRepository } from './authorization';
import type { ForgePolicyStorage } from './forge-policy-repository';

export interface SiteRecord { tenantId: string; siteId: string; active: boolean }

export function siteKey(tenantId: string, siteId: string): string {
  const digest = createHash('sha256').update(`${tenantId}\u0000${siteId}`).digest('hex');
  return `site:${digest}`;
}

/** Read only a tenant-scoped site registry row; never trust a payload as scope. */
export function createForgeSiteScopeRepository(
  storage: ForgePolicyStorage = kvs as unknown as ForgePolicyStorage,
): AuthorizationScopeRepository {
  return {
    async findSiteWithinTenant(tenantId, siteId) {
      if (!tenantId || !siteId || siteId === '*') return null;
      const value = await storage.entity('shiftwise-site').get(siteKey(tenantId, siteId));
      if (value === undefined) return null;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          (value as SiteRecord).tenantId !== tenantId ||
          (value as SiteRecord).siteId !== siteId ||
          (value as SiteRecord).active !== true) {
        throw new Error('Stored site failed its tenant/site integrity check.');
      }
      return { tenantId, siteId };
    },
    async findWithinTenant() {
      return null; // Record directory is not connected.
    },
  };
}
