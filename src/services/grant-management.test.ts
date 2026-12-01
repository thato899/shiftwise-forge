import { ActorGrant, ForgeInvocationContext } from '../domain/authorization';
import {
  ActorGrantRepository,
  AuthorizationScopeRepository,
  createResolverAuthorizer,
} from './authorization';
import { createForgeActorGrantRepository } from './forge-actor-grant-repository';
import { ForgePolicyStorage } from './forge-policy-repository';
import { createGrantManagementService, GrantManagementError } from './grant-management';

const context: ForgeInvocationContext = {
  accountId: 'synthetic-hr-account',
  cloudId: 'synthetic-tenant-a',
};
const hrGrant: ActorGrant = {
  tenantId: 'synthetic-tenant-a',
  accountId: 'synthetic-hr-account',
  role: 'hr-admin',
  siteIds: ['plant-a'],
  active: true,
  revision: 1,
};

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
            const filter = write.conditions as { filters?: () => Array<{ property: string; condition: string; values: unknown[] }> } | undefined;
            for (const condition of filter?.filters?.() ?? []) {
              const existing = records.get(`${write.entityName}:${write.key}`);
              const actual = typeof existing === 'object' && existing !== null
                ? (existing as Record<string, unknown>)[condition.property]
                : undefined;
              if (condition.condition === 'NOT_EXISTS' && actual !== undefined) throw new Error('condition failed');
              if (condition.condition === 'EQUAL_TO' && actual !== condition.values[0]) throw new Error('condition failed');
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

function setup(actor: ActorGrant = hrGrant) {
  const fake = makeStorage();
  const grants: ActorGrantRepository = {
    findByIdentity: jest.fn(async identity => identity.accountId === actor.accountId ? actor : null),
  };
  const scopes: AuthorizationScopeRepository = {
    findSiteWithinTenant: jest.fn(async (tenantId, siteId) => ({ tenantId, siteId })),
    findWithinTenant: jest.fn(async () => null),
  };
  const authorize = createResolverAuthorizer(grants, scopes);
  const employees = { existsWithinSite: jest.fn(async () => true) };
  const repository = createForgeActorGrantRepository(fake.storage);
  const service = createGrantManagementService(authorize, employees, repository, () => '2026-12-01T00:00:00.000Z');
  return { fake, employees, repository, service, grants, scopes };
}

describe('HR site-scoped grant management', () => {
  it('creates a manager grant for only the authorized site and stores an audit event', async () => {
    const { fake, repository, service } = setup();
    const created = await service.create(context, {
      siteId: 'plant-a',
      targetAccountId: 'synthetic-manager',
      role: 'shift-manager',
    });

    expect(created).toEqual({
      tenantId: 'synthetic-tenant-a',
      accountId: 'synthetic-manager',
      role: 'shift-manager',
      siteIds: ['plant-a'],
      active: true,
      revision: 1,
    });
    await expect(repository.findByIdentity({
      tenantId: 'synthetic-tenant-a',
      accountId: 'synthetic-manager',
    })).resolves.toEqual(created);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-access-audit:'))).toHaveLength(1);
  });

  it('links an employee only after a site-scoped employee record check', async () => {
    const { employees, service } = setup();
    const grant = await service.create(context, {
      siteId: 'plant-a',
      targetAccountId: 'synthetic-employee-account',
      role: 'employee',
      employeeId: 'synthetic-employee-4',
    });
    expect(employees.existsWithinSite).toHaveBeenCalledWith(
      'synthetic-tenant-a', 'plant-a', 'synthetic-employee-4',
    );
    expect(grant.employeeId).toBe('synthetic-employee-4');
    employees.existsWithinSite.mockResolvedValue(false);
    await expect(service.create(context, {
      siteId: 'plant-a',
      targetAccountId: 'synthetic-employee-account-2',
      role: 'employee',
      employeeId: 'synthetic-employee-outside-site',
    })).rejects.toMatchObject({ code: 'employee-not-found' });
  });

  it('rejects HR-admin delegation, self-grants and malformed role/link combinations', async () => {
    const { service } = setup();
    await expect(service.create(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-target', role: 'hr-admin',
    })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(service.create(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-hr-account', role: 'auditor',
    })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(service.create(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-target', role: 'shift-manager',
      employeeId: 'synthetic-employee-4',
    })).rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('denies a manager before any grant or employee-directory write/read', async () => {
    const manager: ActorGrant = {
      tenantId: 'synthetic-tenant-a', accountId: 'synthetic-manager',
      role: 'shift-manager', siteIds: ['plant-a'], active: true, revision: 1,
    };
    const { service, fake, employees } = setup(manager);
    await expect(service.create(
      { accountId: 'synthetic-manager', cloudId: 'synthetic-tenant-a' },
      { siteId: 'plant-a', targetAccountId: 'synthetic-new-manager', role: 'shift-manager' },
    )).rejects.toMatchObject({ code: 'permission-denied' });
    expect(employees.existsWithinSite).not.toHaveBeenCalled();
    expect(fake.records.size).toBe(0);
  });

  it('revokes a site grant with a tombstone and an audit event; rejects stale repeat', async () => {
    const { service, repository, fake } = setup();
    await service.create(context, { siteId: 'plant-a', targetAccountId: 'synthetic-manager', role: 'shift-manager' });
    const revoked = await service.revoke(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-manager', expectedRevision: 1,
    });
    expect(revoked).toMatchObject({ active: false, revision: 2 });
    await expect(repository.findByIdentity({
      tenantId: 'synthetic-tenant-a', accountId: 'synthetic-manager',
    })).resolves.toMatchObject({ active: false, revision: 2 });
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-access-audit:'))).toHaveLength(2);
    await expect(service.revoke(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-manager', expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'revision-conflict' });
  });

  it('cannot revoke a grant in another site or the bootstrap HR grant', async () => {
    const { service, repository, fake } = setup();
    await repository.createGrantWithAudit({
      grant: {
        tenantId: 'synthetic-tenant-a', accountId: 'synthetic-other',
        role: 'auditor', siteIds: ['plant-b'], active: true, revision: 1,
      },
      auditEvent: {
        type: 'actor-grant.created', tenantId: 'synthetic-tenant-a', siteId: 'plant-b',
        targetAccountId: 'synthetic-other', role: 'auditor', actorAccountId: 'synthetic-hr-account',
        actorGrantRevision: 1, grantRevision: 1, occurredAt: '2026-12-01T00:00:00.000Z',
      },
    });
    await expect(service.revoke(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-other', expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'grant-not-found' });
    await expect(service.revoke(context, {
      siteId: 'plant-a', targetAccountId: 'synthetic-hr-account', expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'invalid-request' });
    expect(fake.records.size).toBe(2);
    expect(repository).toBeDefined();
  });

  it('allows only one concurrent grant and audit commit for a target account', async () => {
    const { fake, service } = setup();
    const request = { siteId: 'plant-a', targetAccountId: 'synthetic-manager', role: 'shift-manager' };
    const results = await Promise.allSettled([
      service.create(context, request),
      service.create(context, request),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason)
      .toBeInstanceOf(GrantManagementError);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-grant:'))).toHaveLength(1);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-access-audit:'))).toHaveLength(1);
  });
});
