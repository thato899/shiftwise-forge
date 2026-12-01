import { ActorGrant } from '../domain/authorization';
import { AuthorizationScopeRepository, ActorGrantRepository, createResolverAuthorizer } from './authorization';
import { StaffingPolicyConfiguration } from '../domain/models';
import { createPolicyConfigurationService, PolicyConfigurationRepository } from './policy-configuration';

const context = { accountId: 'synthetic-hr-account', cloudId: 'synthetic-tenant' };
const configuration = (): StaffingPolicyConfiguration => ({
  id: 'policy-plant-a',
  tenantId: 'synthetic-tenant',
  siteId: 'plant-a',
  revision: 1,
  site: { id: 'plant-a', tenantId: 'synthetic-tenant', name: 'Synthetic Plant A', timezone: 'Africa/Johannesburg', active: true },
  skills: [{ id: 'engine', name: 'Engine maintenance', credentialRequired: true }],
  posts: [{
    id: 'engine-maintenance',
    tenantId: 'synthetic-tenant',
    siteId: 'plant-a',
    name: 'Engine maintenance',
    minimumStaff: 3,
    critical: true,
    requiredSkillIds: ['engine'],
    eligibleGrades: ['technician'],
    maximumStaff: 4,
    revision: 1,
  }],
  workingTime: {
    id: 'hours-plant-a',
    tenantId: 'synthetic-tenant',
    siteId: 'plant-a',
    minimumRestHours: 11,
    maximumHoursInRollingPeriod: 48,
    rollingPeriodDays: 7,
    reviewedByHr: true,
    revision: 1,
  },
});

const hrGrant: ActorGrant = {
  tenantId: 'synthetic-tenant',
  accountId: 'synthetic-hr-account',
  role: 'hr-admin',
  siteIds: ['plant-a'],
  active: true,
  revision: 4,
};

function setup(
  role: ActorGrant['role'] = 'hr-admin',
  seed: StaffingPolicyConfiguration | null = null,
) {
  let stored: unknown | null = seed;
  const audit: unknown[] = [];
  const grants: ActorGrantRepository = {
    findByIdentity: jest.fn(async () => ({ ...hrGrant, role })),
  };
  const scopes: AuthorizationScopeRepository = {
    findSiteWithinTenant: jest.fn(async (tenantId, siteId) => ({ tenantId, siteId })),
    findWithinTenant: jest.fn(async () => null),
  };
  const repository: PolicyConfigurationRepository = {
    load: jest.fn(async () => stored),
    commitIfRevisionMatches: jest.fn(async input => {
      const currentRevision = typeof stored === 'object' && stored !== null &&
        'revision' in stored && typeof stored.revision === 'number' ? stored.revision : 0;
      if (currentRevision !== input.expectedRevision) return false;
      stored = input.configuration;
      audit.push(input.auditEvent);
      return true;
    }),
  };
  const authorize = createResolverAuthorizer(grants, scopes);
  const service = createPolicyConfigurationService(authorize, repository, () => '2026-11-30T00:00:00.000Z');
  return { service, repository, audit, getStored: () => stored };
}

describe('HR policy configuration service', () => {
  it('saves and reloads a validated policy at the authorized tenant/site with a server revision', async () => {
    const { service, repository, audit, getStored } = setup();
    const saved = await service.save(context, {
      siteId: 'plant-a',
      expectedRevision: 0,
      configuration: { ...configuration(), revision: 999 },
    });
    expect(saved.revision).toBe(1);
    expect(getStored()).toEqual(saved);
    expect(await service.load(context, 'plant-a')).toEqual(saved);
    expect(repository.commitIfRevisionMatches).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'synthetic-tenant',
      siteId: 'plant-a',
      expectedRevision: 0,
      configuration: saved,
    }));
    expect(audit).toEqual([{
      type: 'staffing-policy.changed',
      tenantId: 'synthetic-tenant',
      siteId: 'plant-a',
      policyId: 'policy-plant-a',
      policyRevision: 1,
      actorAccountId: 'synthetic-hr-account',
      actorGrantRevision: 4,
      occurredAt: '2026-11-30T00:00:00.000Z',
    }]);
  });

  it('requires a known policy instead of returning permissive defaults', async () => {
    const { service, repository } = setup();
    await expect(service.load(context, 'plant-a')).rejects.toMatchObject({ code: 'review-required' });
    expect(repository.load).toHaveBeenCalledWith('synthetic-tenant', 'plant-a');
  });

  it('blocks managers before reading or mutating HR-only policy', async () => {
    const { service, repository } = setup('shift-manager');
    await expect(service.save(context, {
      siteId: 'plant-a', expectedRevision: 0, configuration: configuration(),
    })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(repository.load).not.toHaveBeenCalled();
    expect(repository.commitIfRevisionMatches).not.toHaveBeenCalled();
  });

  it('rejects malformed and cross-site policy before persistence', async () => {
    const { service, repository } = setup();
    await expect(service.save(context, {
      siteId: 'plant-a',
      expectedRevision: 0,
      configuration: { ...configuration(), siteId: 'plant-b' },
    })).rejects.toMatchObject({ code: 'review-required' });
    expect(repository.commitIfRevisionMatches).not.toHaveBeenCalled();
  });

  it('requires the current revision and rejects a concurrent repository conflict', async () => {
    const seed = configuration();
    const { service, repository } = setup('hr-admin', seed);
    await expect(service.save(context, {
      siteId: 'plant-a', expectedRevision: 0, configuration: seed,
    })).rejects.toMatchObject({ code: 'revision-conflict' });
    expect(repository.commitIfRevisionMatches).not.toHaveBeenCalled();

    await expect(service.save(context, {
      siteId: 'plant-a', expectedRevision: 1, configuration: seed,
    })).resolves.toMatchObject({ revision: 2 });

    (repository.commitIfRevisionMatches as jest.Mock).mockResolvedValueOnce(false);
    await expect(service.save(context, {
      siteId: 'plant-a', expectedRevision: 2, configuration: seed,
    })).rejects.toMatchObject({ code: 'revision-conflict' });
  });
});
