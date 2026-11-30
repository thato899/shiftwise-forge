import { ForgeInvocationContext } from '../domain/authorization';
import { AuthorizationScopeRepository } from './authorization';
import { createForgeActorGrantRepository } from './forge-actor-grant-repository';
import { ForgePolicyStorage } from './forge-policy-repository';
import { createHrBootstrapService, HrBootstrapError } from './hr-bootstrap';

const context: ForgeInvocationContext = { accountId: 'synthetic-jira-admin', cloudId: 'synthetic-tenant-a' };

function makeStorage() {
  const records = new Map<string, unknown>();
  const storage: ForgePolicyStorage = {
    entity: entityName => ({ get: async key => records.get(`${entityName}:${key}`) }),
    transact: () => {
      const writes: Array<{ key: string; value: unknown; entityName: string; conditions?: unknown }> = [];
      const transaction = {
        set(key: string, value: unknown, entity: { entityName: string; conditions?: unknown }) {
          writes.push({ key, value, ...entity });
          return transaction;
        },
        async execute() {
          for (const write of writes) {
            const filter = write.conditions as { filters?: () => Array<{ property: string; condition: string }> } | undefined;
            for (const condition of filter?.filters?.() ?? []) {
              const prior = records.get(`${write.entityName}:${write.key}`);
              const actual = typeof prior === 'object' && prior !== null
                ? (prior as Record<string, unknown>)[condition.property]
                : undefined;
              if (condition.condition === 'NOT_EXISTS' && actual !== undefined) throw new Error('condition failed');
            }
          }
          for (const write of writes) records.set(`${write.entityName}:${write.key}`, write.value);
        },
      };
      return transaction;
    },
  };
  return { storage, records };
}

function setup(isJiraAdmin = true) {
  const sites: AuthorizationScopeRepository = {
    findSiteWithinTenant: jest.fn(async (tenantId, siteId) => ({ tenantId, siteId })),
    findWithinTenant: jest.fn(async () => null),
  };
  const fake = makeStorage();
  const grants = createForgeActorGrantRepository(fake.storage);
  const verifier = { hasAdministerJira: jest.fn(async () => isJiraAdmin) };
  const service = createHrBootstrapService(verifier, sites, grants, () => '2026-11-30T00:00:00.000Z');
  return { service, verifier, sites, grants, fake };
}

describe('first HR administrator bootstrap', () => {
  it('requires Jira administration before resolving the requested site', async () => {
    const { service, sites } = setup(false);
    await expect(service.bootstrap(context, { siteId: 'plant-a' }))
      .rejects.toMatchObject({ code: 'admin-permission-required' });
    expect(sites.findSiteWithinTenant).not.toHaveBeenCalled();
  });

  it('derives account and tenant from Forge context and creates a site-scoped HR grant', async () => {
    const { service, sites, grants } = setup();
    const created = await service.bootstrap(context, { siteId: 'plant-a' });
    expect(sites.findSiteWithinTenant).toHaveBeenCalledWith('synthetic-tenant-a', 'plant-a');
    expect(created).toEqual({
      tenantId: 'synthetic-tenant-a', accountId: 'synthetic-jira-admin', role: 'hr-admin',
      siteIds: ['plant-a'], active: true, revision: 1,
    });
    await expect(grants.findByIdentity({ tenantId: 'synthetic-tenant-a', accountId: 'synthetic-jira-admin' }))
      .resolves.toEqual(created);
  });

  it('rejects a site lookup that returns a different tenant or site', async () => {
    const { service, sites, fake } = setup();
    sites.findSiteWithinTenant = jest.fn(async () => ({ tenantId: 'synthetic-tenant-b', siteId: 'plant-a' }));
    await expect(service.bootstrap(context, { siteId: 'plant-a' }))
      .rejects.toMatchObject({ code: 'site-not-found' });
    expect(fake.records.size).toBe(0);
  });

  it('allows only one concurrent first-admin write per tenant', async () => {
    const { service, fake } = setup();
    const results = await Promise.allSettled([
      service.bootstrap(context, { siteId: 'plant-a' }),
      service.bootstrap(context, { siteId: 'plant-a' }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason)
      .toBeInstanceOf(HrBootstrapError);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-grant:'))).toHaveLength(1);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-bootstrap:'))).toHaveLength(1);
  });

  it('fails closed for malformed payload or unavailable Forge identity', async () => {
    const { service, verifier } = setup();
    await expect(service.bootstrap(context, { siteId: ' ' }))
      .rejects.toMatchObject({ code: 'invalid-request' });
    await expect(service.bootstrap({ cloudId: 'synthetic-tenant-a' }, { siteId: 'plant-a' }))
      .rejects.toThrow('Not authorized.');
    expect(verifier.hasAdministerJira).not.toHaveBeenCalled();
  });
});
