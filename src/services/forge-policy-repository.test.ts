import { StaffingPolicyConfiguration } from '../domain/models';
import { createForgePolicyConfigurationRepository, ForgePolicyStorage } from './forge-policy-repository';
import { PolicyAuditEvent } from './policy-configuration';

const config = (revision: number): StaffingPolicyConfiguration => ({
  id: 'policy-plant-a', tenantId: 'synthetic-tenant', siteId: 'plant-a', revision,
  site: { id: 'plant-a', tenantId: 'synthetic-tenant', name: 'Synthetic Plant A', timezone: 'Africa/Johannesburg', active: true },
  skills: [{ id: 'engine', name: 'Engine maintenance', credentialRequired: true }],
  posts: [{
    id: 'engine-maintenance', tenantId: 'synthetic-tenant', siteId: 'plant-a',
    name: 'Engine maintenance', minimumStaff: 3, critical: true,
    requiredSkillIds: ['engine'], eligibleGrades: ['technician'], maximumStaff: 4, revision,
  }],
  workingTime: {
    id: 'hours-plant-a', tenantId: 'synthetic-tenant', siteId: 'plant-a',
    minimumRestHours: 11, maximumHoursInRollingPeriod: 48, rollingPeriodDays: 7,
    reviewedByHr: true, revision,
  },
});

const event = (revision: number): PolicyAuditEvent => ({
  type: 'staffing-policy.changed', tenantId: 'synthetic-tenant', siteId: 'plant-a',
  policyId: 'policy-plant-a', policyRevision: revision,
  actorAccountId: 'synthetic-hr-account', actorGrantRevision: 4,
  occurredAt: '2026-11-30T00:00:00.000Z',
});

function makeStorage() {
  const records = new Map<string, unknown>();
  let failNextTransaction = false;
  const storage: ForgePolicyStorage = {
    entity: entityName => ({
      get: async key => records.get(`${entityName}:${key}`),
    }),
    transact: () => {
      const writes: Array<{ key: string; value: unknown; entityName: string; conditions?: unknown }> = [];
      const transaction = {
        set(key: string, value: unknown, entity: { entityName: string; conditions?: unknown }) {
          writes.push({ key, value, ...entity });
          return transaction;
        },
        async execute() {
          if (failNextTransaction) {
            failNextTransaction = false;
            throw new Error('synthetic storage outage');
          }
          // Evaluate every condition before applying any writes, matching the
          // all-or-nothing guarantee the adapter relies on from Forge transactions.
          for (const write of writes) {
            const filter = write.conditions as { filters?: () => Array<{ property: string; condition: string; values: unknown[] }> } | undefined;
            for (const condition of filter?.filters?.() ?? []) {
              const prior = records.get(`${write.entityName}:${write.key}`);
              const actual = typeof prior === 'object' && prior !== null
                ? (prior as Record<string, unknown>)[condition.property]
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
  return {
    storage,
    records,
    failTransaction: () => { failNextTransaction = true; },
  };
}

describe('Forge policy repository adapter', () => {
  it('stores policy and audit in one transaction and reloads by tenant/site scope', async () => {
    const fake = makeStorage();
    const repository = createForgePolicyConfigurationRepository(fake.storage);
    const policy = config(1);
    expect(await repository.commitIfRevisionMatches({
      tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 0,
      configuration: policy, auditEvent: event(1),
    })).toBe(true);

    expect(await repository.load('synthetic-tenant', 'plant-a')).toEqual(policy);
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-audit:'))).toHaveLength(1);
    expect([...fake.records.keys()].some(key => key.includes('synthetic-tenant') || key.includes('plant-a'))).toBe(false);
  });

  it('allows only one concurrent commit from the same expected revision', async () => {
    const fake = makeStorage();
    const repository = createForgePolicyConfigurationRepository(fake.storage);
    const first = config(1);
    await repository.commitIfRevisionMatches({
      tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 0,
      configuration: first, auditEvent: event(1),
    });

    const attempts = await Promise.all([
      repository.commitIfRevisionMatches({
        tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 1,
        configuration: config(2), auditEvent: event(2),
      }),
      repository.commitIfRevisionMatches({
        tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 1,
        configuration: config(2), auditEvent: event(2),
      }),
    ]);
    expect(attempts.sort()).toEqual([false, true]);
    expect(await repository.load('synthetic-tenant', 'plant-a')).toEqual(config(2));
    expect([...fake.records.keys()].filter(key => key.startsWith('shiftwise-audit:'))).toHaveLength(2);
  });

  it('does not misreport a storage outage as a revision conflict', async () => {
    const fake = makeStorage();
    const repository = createForgePolicyConfigurationRepository(fake.storage);
    fake.failTransaction();
    await expect(repository.commitIfRevisionMatches({
      tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 0,
      configuration: config(1), auditEvent: event(1),
    })).rejects.toThrow('synthetic storage outage');
  });

  it('fails closed if a stored record escapes its requested tenant/site', async () => {
    const fake = makeStorage();
    const repository = createForgePolicyConfigurationRepository(fake.storage);
    await repository.commitIfRevisionMatches({
      tenantId: 'synthetic-tenant', siteId: 'plant-a', expectedRevision: 0,
      configuration: config(1), auditEvent: event(1),
    });
    const key = [...fake.records.keys()].find(value => value.startsWith('shiftwise-policy:'))!;
    fake.records.set(key, { tenantId: 'other-tenant', siteId: 'plant-a', revision: 1, configuration: config(1) });
    await expect(repository.load('synthetic-tenant', 'plant-a')).rejects.toThrow('integrity check');
  });
});
