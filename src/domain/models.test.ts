import { credentialCovers, EmployeeProfile, PostPolicy, validateEmployeeProfile, validatePostPolicy, validateWorkingTimePolicy, WorkingTimePolicy } from './models';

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
