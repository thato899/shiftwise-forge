import type { ForgeInvocationContext } from '../domain/authorization';
import { createPolicyResolverHandlers, type PolicyActions } from './policy-resolver-handlers';

const context: ForgeInvocationContext = { cloudId: 'synthetic-tenant', accountId: 'synthetic-hr' };
function setup() {
  const policy: PolicyActions = {
    load: jest.fn(async () => ({ id: 'synthetic-policy' } as never)),
    save: jest.fn(async () => ({ id: 'synthetic-policy' } as never)),
  };
  return { policy, handlers: createPolicyResolverHandlers(policy) };
}

describe('policy resolver payload boundary', () => {
  it('passes Forge context and a site selector to the authorized read service', async () => {
    const { policy, handlers } = setup();
    await handlers.load(context, { siteId: 'plant-a', tenantId: 'attacker-tenant', role: 'hr-admin' });
    expect(policy.load).toHaveBeenCalledWith(context, 'plant-a');
    await handlers.load(context, null);
    expect(policy.load).toHaveBeenLastCalledWith(context, '');
  });

  it('passes revision and untrusted configuration without trusting caller identity', async () => {
    const { policy, handlers } = setup();
    const configuration = { id: 'synthetic-policy', tenantId: 'attacker-tenant' };
    await handlers.save(context, {
      siteId: 'plant-a', expectedRevision: 2, configuration,
      accountId: 'attacker-admin', role: 'hr-admin', cloudId: 'attacker-tenant',
    });
    expect(policy.save).toHaveBeenCalledWith(context, {
      siteId: 'plant-a', expectedRevision: 2, configuration,
    });
  });

  it('rejects malformed mutation payloads before calling the service', async () => {
    const { policy, handlers } = setup();
    for (const payload of [null, [], {}, { siteId: 'plant-a', expectedRevision: -1 },
      { siteId: 'plant-a', expectedRevision: '1' }]) {
      expect(() => handlers.save(context, payload)).toThrow('Staffing policy request is invalid.');
    }
    expect(policy.save).not.toHaveBeenCalled();
  });
});
