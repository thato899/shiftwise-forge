import type { ActorGrant } from '../domain/authorization';
import { createResolverAuthorizer } from './authorization';
import { createPolicySiteScopeRepository } from './forge-policy-scope';
import { createMyAccessService } from './my-access';
import { createPolicyConfigurationService } from './policy-configuration';
import type { PolicyConfigurationRepository } from './policy-configuration';
import type { StaffingPolicyConfiguration } from '../domain/models';

const site = { id: 'plant-a', tenantId: 'tenant-a', name: 'Synthetic Plant', timezone: 'Africa/Johannesburg', active: true };
const policy = {
  id: 'policy-a', tenantId: 'tenant-a', siteId: 'plant-a', revision: 1,
  site,
  skills: [{ id: 'engine', name: 'Engine maintenance', credentialRequired: true }],
  posts: [{
    id: 'engine-post', tenantId: 'tenant-a', siteId: 'plant-a', name: 'Engine',
    minimumStaff: 3, critical: true, requiredSkillIds: ['engine'],
    eligibleGrades: ['technician'], maximumStaff: 4, revision: 1,
  }],
  workingTime: {
    id: 'hours-a', tenantId: 'tenant-a', siteId: 'plant-a', minimumRestHours: 11,
    maximumHoursInRollingPeriod: 48, rollingPeriodDays: 7,
    reviewedByHr: true, revision: 1,
  },
} as StaffingPolicyConfiguration;
const hr: ActorGrant = {
  tenantId: 'tenant-a', accountId: 'hr-a', role: 'hr-admin',
  siteIds: ['plant-a'], active: true, revision: 1,
};

function setup(grant: ActorGrant | null = hr, stored: StaffingPolicyConfiguration | null = policy) {
  const grants = { findByIdentity: jest.fn(async () => grant) };
  const policies: PolicyConfigurationRepository = {
    load: jest.fn(async () => stored),
    commitIfRevisionMatches: jest.fn(async () => false),
  };
  const scopes = createPolicySiteScopeRepository(policies);
  const authorize = createResolverAuthorizer(grants, scopes);
  return { grants, policies, scopes, service: createPolicyConfigurationService(authorize, policies) };
}

describe('protected policy read and own access boundary', () => {
  it('loads a configured policy only for the authorized HR account and site', async () => {
    const { service, grants } = setup();
    await expect(service.load({ cloudId: 'tenant-a', accountId: 'hr-a' }, 'plant-a')).resolves.toEqual(policy);
    expect(grants.findByIdentity).toHaveBeenCalledWith({ tenantId: 'tenant-a', accountId: 'hr-a' });
  });

  it('denies managers and cross-tenant or unconfigured sites', async () => {
    const manager: ActorGrant = { ...hr, role: 'shift-manager' };
    await expect(setup(manager).service.load({ cloudId: 'tenant-a', accountId: 'hr-a' }, 'plant-a'))
      .rejects.toMatchObject({ code: 'permission-denied' });
    const wrongTenant = setup();
    await expect(wrongTenant.service.load({ cloudId: 'tenant-b', accountId: 'hr-a' }, 'plant-a'))
      .rejects.toMatchObject({ code: 'target-not-authorized' });
    await expect(setup(hr, null).service.load({ cloudId: 'tenant-a', accountId: 'hr-a' }, 'plant-a'))
      .rejects.toMatchObject({ code: 'target-not-authorized' });
    const invalid = setup();
    (invalid.policies.load as jest.Mock).mockResolvedValue({ tenantId: 'tenant-a', siteId: 'plant-a' });
    await expect(invalid.service.load({ cloudId: 'tenant-a', accountId: 'hr-a' }, 'plant-a'))
      .rejects.toMatchObject({ code: 'target-not-authorized' });
  });

  it('fails closed for record selectors and returns only the caller own access', async () => {
    const { scopes, grants } = setup();
    await expect(scopes.findWithinTenant('tenant-a', 'employee-1')).resolves.toBeNull();
    const mine = createMyAccessService(grants);
    await expect(mine({ cloudId: 'tenant-a', accountId: 'hr-a' })).resolves.toEqual({
      configured: true, active: true, role: 'hr-admin', siteIds: ['plant-a'], revision: 1,
    });
    await expect(mine({ cloudId: 'tenant-a' })).rejects.toMatchObject({ code: 'missing-forge-identity' });
    const noGrant = createMyAccessService({ findByIdentity: async () => null });
    await expect(noGrant({ cloudId: 'tenant-a', accountId: 'new-user' })).resolves.toEqual({
      configured: false, active: false, role: null, siteIds: [], revision: null,
    });
  });
});
