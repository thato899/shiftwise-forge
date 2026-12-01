import { TimeWindow } from './coverage';

export type EmployeeRole = 'employee' | 'shift-manager' | 'hr-admin' | 'auditor';

export interface Site {
  id: string;
  tenantId: string;
  name: string;
  timezone: string;
  active: boolean;
}
export interface SkillDefinition {
  id: string;
  name: string;
  /** Whether a valid credential is mandatory to count this skill for staffing. */
  credentialRequired: boolean;
}
export interface Credential {
  id: string;
  skillId: string;
  issuedAt: string;
  expiresAt: string | null;
  verifiedBy: string;
}
export interface EmployeeProfile {
  id: string;
  tenantId: string;
  siteIds: string[];
  grade: string;
  eligiblePostIds: string[];
  skillIds: string[];
  credentials: Credential[];
  role: EmployeeRole;
  active: boolean;
  /** Do not add salary or personal contact data to this domain profile. */
}
export interface Shift {
  id: string;
  tenantId: string;
  siteId: string;
  name: string;
  window: TimeWindow;
  status: 'draft' | 'published' | 'complete';
  revision: number;
}
export interface PostPolicy {
  id: string;
  tenantId: string;
  siteId: string;
  name: string;
  minimumStaff: number;
  critical: boolean;
  requiredSkillIds: string[];
  eligibleGrades: string[];
  maximumStaff: number | null;
  revision: number;
}
export interface WorkingTimePolicy {
  id: string;
  tenantId: string;
  siteId: string;
  minimumRestHours: number;
  maximumHoursInRollingPeriod: number;
  rollingPeriodDays: number;
  reviewedByHr: boolean;
  revision: number;
}
export interface StaffingPolicyConfiguration {
  id: string;
  tenantId: string;
  siteId: string;
  revision: number;
  site: Site;
  skills: SkillDefinition[];
  posts: PostPolicy[];
  workingTime: WorkingTimePolicy;
}
export interface Assignment {
  id: string;
  tenantId: string;
  employeeId: string;
  shiftId: string;
  postId: string;
  window: TimeWindow;
  status: 'proposed' | 'confirmed' | 'cancelled';
  revision: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validStringList(values: unknown): values is string[] {
  return Array.isArray(values) &&
    values.every(value => typeof value === 'string' && value.trim().length > 0) &&
    new Set(values).size === values.length;
}

/** Validate untrusted profile data before persistence; salary and compensation are never accepted. */
export function validateEmployeeProfile(input: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) return ['Employee profile must be an object.'];

  if (typeof input.id !== 'string' || !input.id.trim() ||
      typeof input.tenantId !== 'string' || !input.tenantId.trim()) {
    errors.push('Employee profile must have an id and tenant.');
  }
  if (!validStringList(input.siteIds) || input.siteIds.length === 0) {
    errors.push('Employee profile must have at least one unique, non-empty site ID.');
  }
  if (typeof input.grade !== 'string' || !input.grade.trim()) {
    errors.push('Employee grade is required for explicit HR eligibility checks.');
  }
  if (!['employee', 'shift-manager', 'hr-admin', 'auditor'].includes(String(input.role))) {
    errors.push('Employee role is invalid.');
  }
  if (typeof input.active !== 'boolean') errors.push('Employee active state must be explicit.');
  if (!validStringList(input.eligiblePostIds)) errors.push('Eligible post IDs must be unique non-empty strings.');
  if (!validStringList(input.skillIds)) errors.push('Skill IDs must be unique non-empty strings.');

  const skillIds = validStringList(input.skillIds) ? input.skillIds : [];
  if (!Array.isArray(input.credentials)) {
    errors.push('Credentials must be a list.');
  } else {
    const credentialIds = new Set<string>();
    for (const value of input.credentials) {
      if (!isRecord(value)) {
        errors.push('Each credential must be an object.');
        continue;
      }
      const id = typeof value.id === 'string' ? value.id.trim() : '';
      if (!id || credentialIds.has(id)) errors.push('Credential IDs must be unique and non-empty.');
      credentialIds.add(id);
      const skillId = typeof value.skillId === 'string' ? value.skillId : '';
      if (!skillIds.includes(skillId)) errors.push('Credential skill must exist in the employee skill list.');
      const issued = typeof value.issuedAt === 'string' ? Date.parse(value.issuedAt) : Number.NaN;
      const expires = value.expiresAt === null
        ? Number.POSITIVE_INFINITY
        : typeof value.expiresAt === 'string' ? Date.parse(value.expiresAt) : Number.NaN;
      const expiryValid = value.expiresAt === null || Number.isFinite(expires);
      if (!Number.isFinite(issued) || !expiryValid || issued >= expires) {
        errors.push('Credential validity dates must be valid and expiry must follow issue time.');
      }
      if (typeof value.verifiedBy !== 'string' || !value.verifiedBy.trim()) {
        errors.push('Credential verifier is required.');
      }
    }
  }
  const forbiddenFields = ['salary', 'salaryAmount', 'compensation', 'payRate'];
  if (forbiddenFields.some(field => Object.prototype.hasOwnProperty.call(input, field))) {
    errors.push('Salary and compensation data must not be stored in employee profiles.');
  }
  return errors;
}

/** Validate a site received from an untrusted HR configuration payload. */
export function validateSite(input: unknown): string[] {
  if (!isRecord(input)) return ['Site must be an object.'];
  const errors: string[] = [];
  if (typeof input.id !== 'string' || !input.id.trim() ||
      typeof input.tenantId !== 'string' || !input.tenantId.trim()) {
    errors.push('Site must have an id and tenant.');
  }
  if (typeof input.name !== 'string' || !input.name.trim()) errors.push('Site name is required.');
  if (typeof input.timezone !== 'string' || !input.timezone.trim()) {
    errors.push('Site timezone is required.');
  } else {
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.timezone });
    } catch {
      errors.push('Site timezone must be a valid IANA timezone.');
    }
  }
  if (typeof input.active !== 'boolean') errors.push('Site active state must be explicit.');
  return errors;
}

/** Validate untrusted post policy data without relying on TypeScript runtime types. */
export function validatePostPolicy(input: unknown): string[] {
  if (!isRecord(input)) return ['Post policy must be an object.'];
  const errors: string[] = [];
  if (typeof input.id !== 'string' || !input.id.trim() ||
      typeof input.tenantId !== 'string' || !input.tenantId.trim() ||
      typeof input.siteId !== 'string' || !input.siteId.trim()) {
    errors.push('Post policy must have an id, tenant and site.');
  }
  if (typeof input.name !== 'string' || !input.name.trim()) errors.push('Post name is required.');
  if (typeof input.minimumStaff !== 'number' || !Number.isInteger(input.minimumStaff) || input.minimumStaff < 0) {
    errors.push('Minimum staffing must be a non-negative integer.');
  }
  if (typeof input.critical !== 'boolean') errors.push('Post criticality must be explicit.');
  if (!validStringList(input.requiredSkillIds) || input.requiredSkillIds.length === 0) {
    errors.push('At least one required skill must be configured; otherwise staff cannot be verified.');
  }
  if (!validStringList(input.eligibleGrades) || input.eligibleGrades.length === 0) {
    errors.push('At least one explicitly eligible grade is required.');
  }
  if (input.maximumStaff !== null &&
      (typeof input.maximumStaff !== 'number' || !Number.isInteger(input.maximumStaff) ||
        typeof input.minimumStaff !== 'number' || input.maximumStaff < input.minimumStaff)) {
    errors.push('Maximum staffing must be null or an integer greater than or equal to the minimum.');
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1) {
    errors.push('Policy revision must be a positive integer.');
  }
  return errors;
}

/** Validate HR-reviewed working-time rules before overtime can use them. */
export function validateWorkingTimePolicy(input: unknown): string[] {
  if (!isRecord(input)) return ['Working-time policy must be an object.'];
  const errors: string[] = [];
  if (typeof input.id !== 'string' || !input.id.trim() ||
      typeof input.tenantId !== 'string' || !input.tenantId.trim() ||
      typeof input.siteId !== 'string' || !input.siteId.trim()) {
    errors.push('Working-time policy must have an id, tenant and site.');
  }
  if (typeof input.minimumRestHours !== 'number' || !Number.isFinite(input.minimumRestHours) || input.minimumRestHours < 0) {
    errors.push('Minimum rest hours must be non-negative.');
  }
  if (typeof input.maximumHoursInRollingPeriod !== 'number' ||
      !Number.isFinite(input.maximumHoursInRollingPeriod) || input.maximumHoursInRollingPeriod <= 0) {
    errors.push('Maximum hours must be positive.');
  }
  if (typeof input.rollingPeriodDays !== 'number' ||
      !Number.isInteger(input.rollingPeriodDays) || input.rollingPeriodDays <= 0) {
    errors.push('Rolling period must be a positive number of days.');
  }
  if (input.reviewedByHr !== true) {
    errors.push('Working-time rules require HR review before overtime eligibility can be evaluated.');
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1) {
    errors.push('Working-time policy revision must be a positive integer.');
  }
  return errors;
}

/**
 * Validate the complete HR-authored site configuration before it is saved or used.
 * Missing, malformed, cross-site, or unresolved policy references fail closed.
 */
export function validateStaffingPolicyConfiguration(input: unknown): string[] {
  if (!isRecord(input)) return ['Staffing policy configuration must be an object.'];
  const errors: string[] = [];
  if (typeof input.id !== 'string' || !input.id.trim() ||
      typeof input.tenantId !== 'string' || !input.tenantId.trim() ||
      typeof input.siteId !== 'string' || !input.siteId.trim()) {
    errors.push('Staffing policy configuration must have an id, tenant and site.');
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1) {
    errors.push('Staffing policy configuration revision must be a positive integer.');
  }
  errors.push(...validateSite(input.site).map(error => `Site: ${error}`));
  if (isRecord(input.site) &&
      (input.site.id !== input.siteId || input.site.tenantId !== input.tenantId)) {
    errors.push('Configured site must match the policy tenant and site IDs.');
  }

  const skills: SkillDefinition[] = [];
  const skillIds = new Set<string>();
  if (!Array.isArray(input.skills) || input.skills.length === 0) {
    errors.push('At least one skill definition is required for staffing policy.');
  } else {
    for (const value of input.skills) {
      if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim() ||
          typeof value.name !== 'string' || !value.name.trim() ||
          typeof value.credentialRequired !== 'boolean') {
        errors.push('Each skill definition requires an id, name and explicit credential rule.');
        continue;
      }
      if (skillIds.has(value.id)) errors.push('Skill definition IDs must be unique.');
      skillIds.add(value.id);
      skills.push(value as unknown as SkillDefinition);
    }
  }

  const posts: PostPolicy[] = [];
  const postIds = new Set<string>();
  if (!Array.isArray(input.posts) || input.posts.length === 0) {
    errors.push('At least one post policy is required; missing policy must be reviewed.');
  } else {
    for (const value of input.posts) {
      errors.push(...validatePostPolicy(value).map(error => `Post: ${error}`));
      if (!isRecord(value)) continue;
      if (typeof value.id === 'string' && value.id.trim()) {
        if (postIds.has(value.id)) errors.push('Post policy IDs must be unique.');
        postIds.add(value.id);
      }
      if (value.tenantId !== input.tenantId || value.siteId !== input.siteId) {
        errors.push('Every post policy must match the configuration tenant and site.');
      }
      if (Array.isArray(value.requiredSkillIds)) {
        for (const skillId of value.requiredSkillIds) {
          if (typeof skillId === 'string' && !skillIds.has(skillId)) {
            errors.push(`Post policy references unknown skill: ${skillId}.`);
          }
        }
      }
      posts.push(value as unknown as PostPolicy);
    }
  }

  errors.push(...validateWorkingTimePolicy(input.workingTime).map(error => `Working time: ${error}`));
  if (isRecord(input.workingTime) &&
      (input.workingTime.tenantId !== input.tenantId || input.workingTime.siteId !== input.siteId)) {
    errors.push('Working-time policy must match the configuration tenant and site.');
  }
  return errors;
}

export function credentialCovers(
  profile: EmployeeProfile,
  skillId: string,
  at: string,
): boolean {
  if (!profile.skillIds.includes(skillId)) return false;
  const timestamp = Date.parse(at);
  if (!Number.isFinite(timestamp)) return false;
  const matching = profile.credentials.filter(credential => credential.skillId === skillId);
  return matching.some(credential => {
    const issued = Date.parse(credential.issuedAt);
    const expires = credential.expiresAt === null ? Number.POSITIVE_INFINITY : Date.parse(credential.expiresAt);
    const expiryValid = credential.expiresAt === null || Number.isFinite(expires);
    return Number.isFinite(issued) && expiryValid && issued <= timestamp && timestamp < expires;
  });
}
