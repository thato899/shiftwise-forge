import { ActorGrant, AuthorizationError, ForgeInvocationContext } from '../domain/authorization';
import {
  ActorGrantRepository,
  AuthorizationScopeRepository,
  createResolverAuthorizer,
  ResolverAuthorizationRequest,
} from './authorization';

const context: ForgeInvocationContext = {
  accountId: 'synthetic-account-manager',
  cloudId: 'synthetic-tenant-a',
};
const managerGrant: ActorGrant = {
  tenantId: 'synthetic-tenant-a',
  accountId: 'synthetic-account-manager',
  role: 'shift-manager',
  siteIds: ['plant-a'],
  active: true,
  revision: 2,
};
const scope = { tenantId: 'synthetic-tenant-a', siteId: 'plant-a' };

function setup(grant: ActorGrant | null = managerGrant, recordScope = scope) {
  const grants: ActorGrantRepository = {
    findByIdentity: jest.fn(async () => grant),
  };
  const scopes: AuthorizationScopeRepository = {
    findSiteWithinTenant: jest.fn(async (tenantId, siteId) => ({ tenantId, siteId })),
    findWithinTenant: jest.fn(async () => recordScope),
  };
  return { authorize: createResolverAuthorizer(grants, scopes), grants, scopes };
}

function failureCode(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => Promise.reject(new Error('Expected authorization to fail.')),
    error => {
      if (error instanceof AuthorizationError) return error.code;
      throw error;
    },
  );
}

describe('resolver authorization service', () => {
  it('rejects malformed target selectors before reading grants or records', async () => {
    const { authorize, grants, scopes } = setup();
    await expect(authorize(context, {
      permission: 'read-site-roster', target: { kind: 'other' },
    } as unknown as ResolverAuthorizationRequest)).rejects.toMatchObject({ code: 'target-not-authorized' });
    await expect(authorize(context, {
      permission: 'read-site-roster', target: { kind: 'record', recordId: ' ' },
    })).rejects.toMatchObject({ code: 'target-not-authorized' });
    expect(grants.findByIdentity).not.toHaveBeenCalled();
    expect(scopes.findWithinTenant).not.toHaveBeenCalled();
    expect(scopes.findSiteWithinTenant).not.toHaveBeenCalled();
  });

  it('loads the grant from Forge context and the resource scope from tenant-scoped storage', async () => {
    const { authorize, grants, scopes } = setup();
    const actor = await authorize(context, {
      permission: 'decide-leave',
      target: { kind: 'record', recordId: 'synthetic-leave-request-1' },
    });
    expect(actor).toEqual({
      accountId: 'synthetic-account-manager',
      tenantId: 'synthetic-tenant-a',
      role: 'shift-manager',
      siteId: 'plant-a',
      permission: 'decide-leave',
      grantRevision: 2,
    });
    expect(grants.findByIdentity).toHaveBeenCalledWith({
      accountId: 'synthetic-account-manager',
      tenantId: 'synthetic-tenant-a',
    });
    expect(scopes.findWithinTenant).toHaveBeenCalledWith('synthetic-tenant-a', 'synthetic-leave-request-1');
  });

  it('ignores payload-supplied identity, role, tenant and site as authority', async () => {
    const { authorize } = setup();
    const hostilePayload = {
      permission: 'read-site-roster',
      target: { kind: 'record', recordId: 'synthetic-shift-1' },
      accountId: 'synthetic-attacker',
      cloudId: 'synthetic-tenant-b',
      tenantId: 'synthetic-tenant-b',
      siteId: 'plant-b',
      role: 'hr-admin',
    } as unknown as ResolverAuthorizationRequest;
    const actor = await authorize(context, hostilePayload);
    expect(actor.accountId).toBe('synthetic-account-manager');
    expect(actor.tenantId).toBe('synthetic-tenant-a');
    expect(actor.role).toBe('shift-manager');
    expect(actor.siteId).toBe('plant-a');
  });

  it('rejects a site scope that is absent from or outside the current tenant', async () => {
    const { authorize, scopes } = setup();
    scopes.findSiteWithinTenant = jest.fn(async () => null);
    await expect(authorize(context, {
      permission: 'read-site-roster', target: { kind: 'site', siteId: 'plant-a' },
    })).rejects.toMatchObject({ code: 'target-not-authorized' });
  });

  it('rejects a resource scope that escapes the current Forge tenant', async () => {
    const { authorize } = setup(managerGrant, { tenantId: 'synthetic-tenant-b', siteId: 'plant-a' });
    await expect(authorize(context, {
      permission: 'read-site-roster',
      target: { kind: 'record', recordId: 'synthetic-cross-tenant-record' },
    })).rejects.toMatchObject({ code: 'target-not-authorized' });
  });

  it('fails closed for an absent grant or a missing Forge identity', async () => {
    const missingGrant = setup(null);
    expect(await failureCode(() => missingGrant.authorize(context, {
      permission: 'read-site-roster', target: { kind: 'site', siteId: 'plant-a' },
    }))).toBe('invalid-grant');

    const withGrant = setup();
    expect(await failureCode(() => withGrant.authorize({ cloudId: 'synthetic-tenant-a' }, {
      permission: 'read-site-roster', target: { kind: 'site', siteId: 'plant-a' },
    }))).toBe('missing-forge-identity');
    expect(withGrant.grants.findByIdentity).not.toHaveBeenCalled();
  });

  it('denies managers at ungranted sites and roles without the requested capability', async () => {
    const { authorize } = setup();
    expect(await failureCode(() => authorize(context, {
      permission: 'read-site-roster', target: { kind: 'site', siteId: 'plant-b' },
    }))).toBe('site-not-authorized');

    const hr = setup({ ...managerGrant, role: 'hr-admin' });
    expect(await failureCode(() => hr.authorize(context, {
      permission: 'decide-leave', target: { kind: 'site', siteId: 'plant-a' },
    }))).toBe('permission-denied');
  });

  it('limits employee self-service to the employee linked to the server-side grant', async () => {
    const employeeGrant = setup({ ...managerGrant, role: 'employee', employeeId: 'worker-a' });
    const allowed = await employeeGrant.authorize(context, {
      permission: 'request-leave',
      target: { kind: 'site', siteId: 'plant-a', employeeId: 'worker-a' },
    });
    expect(allowed.employeeId).toBe('worker-a');
    expect(await failureCode(() => employeeGrant.authorize(context, {
      permission: 'request-leave',
      target: { kind: 'site', siteId: 'plant-a', employeeId: 'worker-b' },
    }))).toBe('employee-mismatch');
  });
});
