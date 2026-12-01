import { createResolverAuthorizer } from './authorization';
import { createFirstSiteBootstrapService } from './first-site-bootstrap';
import { createForgeActorGrantRepository } from './forge-actor-grant-repository';
import type { ForgePolicyStorage } from './forge-policy-repository';
import { createForgeSiteScopeRepository } from './forge-site-scope';

function storageFixture() {
  const records = new Map<string, unknown>();
  const storage: ForgePolicyStorage = {
    entity: entityName => ({ get: async key => records.get(`${entityName}:${key}`) }),
    transact: () => {
      const writes: Array<{ key: string; value: unknown; entityName: string; conditions?: unknown }> = [];
      const transaction = {
        set(key: string, value: unknown, entity: { entityName: string; conditions?: unknown }) {
          writes.push({ key, value, ...entity }); return transaction;
        },
        async execute() {
          for (const write of writes) {
            const filter = write.conditions as { filters?: () => Array<{ property: string; condition: string }> } | undefined;
            for (const condition of filter?.filters?.() ?? []) {
              const prior = records.get(`${write.entityName}:${write.key}`);
              const actual = prior && typeof prior === 'object'
                ? (prior as Record<string, unknown>)[condition.property] : undefined;
              if (condition.condition === 'NOT_EXISTS' && actual !== undefined) throw new Error('condition failed');
            }
          }
          for (const write of writes) records.set(`${write.entityName}:${write.key}`, write.value);
        },
      };
      return transaction;
    },
  };
  return { records, storage };
}
const context = { cloudId: 'synthetic-tenant-a', accountId: 'synthetic-jira-admin' };

function setup(admin = true) {
  const fake = storageFixture();
  const grants = createForgeActorGrantRepository(fake.storage);
  const sites = createForgeSiteScopeRepository(fake.storage);
  const verifier = { hasAdministerJira: jest.fn(async () => admin) };
  const service = createFirstSiteBootstrapService(verifier, grants, () => '2026-12-01T00:00:00.000Z');
  return { ...fake, grants, sites, verifier, service };
}

describe('first site and HR admin setup', () => {
  it('atomically creates the site, HR grant and marker, enabling HR policy authorization', async () => {
    const { service, grants, sites, records } = setup();
    const grant = await service.bootstrap(context, { siteId: 'plant-a' });
    expect(grant).toMatchObject({ role: 'hr-admin', siteIds: ['plant-a'], active: true });
    await expect(grants.findByIdentity({ tenantId: 'synthetic-tenant-a', accountId: 'synthetic-jira-admin' }))
      .resolves.toEqual(grant);
    await expect(sites.findSiteWithinTenant('synthetic-tenant-a', 'plant-a'))
      .resolves.toEqual({ tenantId: 'synthetic-tenant-a', siteId: 'plant-a' });
    await expect(sites.findSiteWithinTenant('synthetic-tenant-b', 'plant-a')).resolves.toBeNull();
    const authorize = createResolverAuthorizer(grants, sites);
    await expect(authorize(context, {
      permission: 'manage-staffing-policy', target: { kind: 'site', siteId: 'plant-a' },
    })).resolves.toMatchObject({ role: 'hr-admin', siteId: 'plant-a' });
    expect([...records.keys()].filter(key => key.startsWith('shiftwise-site:'))).toHaveLength(1);
    expect(records.size).toBe(3);
  });

  it('denies non-admin and malformed or spoofed requests before storage writes', async () => {
    const denied = setup(false);
    await expect(denied.service.bootstrap(context, { siteId: 'plant-a' }))
      .rejects.toMatchObject({ code: 'admin-permission-required' });
    expect(denied.records.size).toBe(0);
    const { service, records } = setup();
    for (const request of [null, { siteId: '*' }, { siteId: 'plant a' },
      { siteId: 'plant-a', accountId: 'attacker' }, { siteId: 'plant-a', tenantId: 'other' }]) {
      await expect(service.bootstrap(context, request)).rejects.toMatchObject({ code: 'invalid-request' });
    }
    expect(records.size).toBe(0);
  });

  it('permits only one first-site transaction per tenant even with competing requests', async () => {
    const { service, records, sites } = setup();
    const results = await Promise.allSettled([
      service.bootstrap(context, { siteId: 'plant-a' }),
      service.bootstrap(context, { siteId: 'plant-b' }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect([...records.keys()].filter(key => key.startsWith('shiftwise-site:'))).toHaveLength(1);
    expect([...records.keys()].filter(key => key.startsWith('shiftwise-bootstrap:'))).toHaveLength(1);
    const otherSite = results[0].status === 'fulfilled' ? 'plant-b' : 'plant-a';
    await expect(sites.findSiteWithinTenant('synthetic-tenant-a', otherSite)).resolves.toBeNull();
  });
});
