import { credentialCovers, EmployeeProfile, PostPolicy, validateEmployeeProfile, validatePostPolicy, validateWorkingTimePolicy, validateSite, validateStaffingPolicyConfiguration, WorkingTimePolicy } from './models';

const policy: PostPolicy = {
  id: 'engine', tenantId: 'tenant-a', siteId: 'plant-a', name: 'Engine maintenance',
  minimumStaff: 3, critical: true, requiredSkillIds: ['engine'], eligibleGrades: ['technician'],
  maximumStaff: 5, revision: 1,
};
const working: WorkingTimePolicy = {
  id: 'hours', tenantId: 'tenant-a', siteId: 'plant-a', minimumRestHours: 11,
  maximumHoursInRollingPeriod: 48, rollingPeriodDays: 7, reviewedByHr: true, revision: 1,
};
const profile: EmployeeProfile = {
  id: 'worker-a', tenantId: 'tenant-a', siteIds: ['plant-a'], grade: 'technician',
  eligiblePostIds: ['engine'], skillIds: ['engine'], role: 'employee', active: true,
  credentials: [{ id: 'cert-a', skillId: 'engine', issuedAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z', verifiedBy: 'hr-a' }],
};

const configuration = {
  id: 'configuration-a', tenantId: 'tenant-a', siteId: 'plant-a', revision: 1,
  site: { id: 'plant-a', tenantId: 'tenant-a', name: 'Plant A', timezone: 'Africa/Johannesburg', active: true },
  skills: [{ id: 'engine', name: 'Engine maintenance', credentialRequired: true }],
  posts: [policy],
  workingTime: working,
};

describe('staffing policy validation', () => {
  it('accepts explicit, bounded post rules', () => expect(validatePostPolicy(policy)).toEqual([]));
  it('rejects empty skills and grade eligibility', () => {
    expect(validatePostPolicy({ ...policy, requiredSkillIds: [], eligibleGrades: [] })).toHaveLength(2);
  });
  it('requires HR review before working-time rules are used', () => {
    expect(validateWorkingTimePolicy({ ...working, reviewedByHr: false })).toContain('Working-time rules require HR review before overtime eligibility can be evaluated.');
  });
  it('accepts a complete synthetic employee profile and credentials with no expiry', () => {
    expect(validateEmployeeProfile(profile)).toEqual([]);
    expect(validateEmployeeProfile({ ...profile, credentials: [{ ...profile.credentials[0], expiresAt: null }] })).toEqual([]);
  });
  it('rejects malformed profile fields, invalid credentials, and compensation data', () => {
    const invalid = {
      ...profile,
      siteIds: ['plant-a', 'plant-a'],
      grade: ' ',
      credentials: [{ ...profile.credentials[0], skillId: 'welding', issuedAt: 'bad', expiresAt: '2025-01-01T00:00:00Z' }],
      salary: 12345,
    };
    const errors = validateEmployeeProfile(invalid);
    expect(errors).toEqual(expect.arrayContaining([
      'Employee profile must have at least one unique, non-empty site ID.',
      'Employee grade is required for explicit HR eligibility checks.',
      'Credential skill must exist in the employee skill list.',
      'Credential validity dates must be valid and expiry must follow issue time.',
      'Salary and compensation data must not be stored in employee profiles.',
    ]));
  });
  it('validates malformed policy payloads without throwing', () => {
    expect(validatePostPolicy(null)).toContain('Post policy must be an object.');
    expect(validateWorkingTimePolicy(undefined)).toContain('Working-time policy must be an object.');
    expect(validateStaffingPolicyConfiguration(null)).toContain('Staffing policy configuration must be an object.');
    expect(validatePostPolicy({ ...policy, minimumStaff: '3', critical: undefined })).toEqual(expect.arrayContaining([
      'Minimum staffing must be a non-negative integer.',
      'Post criticality must be explicit.',
    ]));
  });
  it('accepts a complete site-scoped policy bundle with HR-reviewed working time', () => {
    expect(validateSite(configuration.site)).toEqual([]);
    expect(validateStaffingPolicyConfiguration(configuration)).toEqual([]);
  });
  it('fails closed on invalid sites, cross-site rules, unresolved skills, and unreviewed hours', () => {
    const invalid = {
      ...configuration,
      site: { ...configuration.site, timezone: 'Mars/Olympus_Mons' },
      posts: [{ ...policy, siteId: 'plant-b', requiredSkillIds: ['unknown'] }],
      workingTime: { ...working, reviewedByHr: false, siteId: 'plant-b' },
    };
    expect(validateStaffingPolicyConfiguration(invalid)).toEqual(expect.arrayContaining([
      'Site: Site timezone must be a valid IANA timezone.',
      'Every post policy must match the configuration tenant and site.',
      'Post policy references unknown skill: unknown.',
      'Working time: Working-time rules require HR review before overtime eligibility can be evaluated.',
      'Working-time policy must match the configuration tenant and site.',
    ]));
  });
  it('requires explicit policy instead of silently accepting an empty bundle', () => {
    expect(validateStaffingPolicyConfiguration({
      ...configuration, posts: [], skills: [],
    })).toEqual(expect.arrayContaining([
      'At least one skill definition is required for staffing policy.',
      'At least one post policy is required; missing policy must be reviewed.',
    ]));
  });
  it('validates untrusted profile shapes without throwing', () => {
    expect(validateEmployeeProfile(null)).toContain('Employee profile must be an object.');
    expect(validateEmployeeProfile({ ...profile, siteIds: null, credentials: [null] }))
      .toEqual(expect.arrayContaining(['Each credential must be an object.', 'Employee profile must have at least one unique, non-empty site ID.']));
  });
  it('only accepts valid credentials at the time of the shift', () => {
    expect(credentialCovers(profile, 'engine', '2026-11-25T12:00:00Z')).toBe(true);
    const noExpiry = { ...profile, credentials: [{ ...profile.credentials[0], expiresAt: null }] };
    expect(credentialCovers(noExpiry, 'engine', '2027-01-01T00:00:00Z')).toBe(true);
    expect(credentialCovers(profile, 'engine', '2027-01-01T00:00:00Z')).toBe(false);
    expect(credentialCovers(profile, 'welding', '2026-11-25T12:00:00Z')).toBe(false);
  });
});
