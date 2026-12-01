# Staffing data model

The initial domain types live in src/domain/models.ts. HR policy and the first actor grant now have Forge Custom Entity Store adapters, but protected resolver wiring and production authorization are not yet present. HR configuration payloads must pass validateStaffingPolicyConfiguration before persistence or use.

## Boundaries
- Every operational record carries tenantId; siteId scopes manager authority and employee eligibility.
- Employee profiles contain grade, eligible posts, skills and credentials only. Do not store pay, phone, or home address in this model.
- A skill can count only when the profile declares it and any required credential covers the complete assignment window.
- Post rules require explicit minima, critical flag, required skill IDs and eligible grades. Empty/unreviewed policy cannot silently count workers.
- Working-time policy includes HR review state; overtime checks must fail closed until approved.
- Revisions support stale-preview detection. Before writing a decision, compare the submitted revision with current server-side state.
- All authorization is performed server-side from trusted Forge context; IDs supplied by UI are selectors, never proof of authorization.

## Actor grant contract
`ActorGrant` is the server-managed link between one Forge account and its Shiftwise role. It carries tenantId, accountId, role, explicit siteIds, optional employeeId for self-service, active state and revision. The grant must be fetched using trusted Forge context identity and scoped to the tenant before authorization. Never accept a grant object from UI payloads. The one-time first-HR bootstrap checks Jira's current-user `ADMINISTER` permission, resolves the site in the current tenant, and atomically stores a self-only HR grant and immutable bootstrap marker. The verifier uses `read:permission:jira` and denies on missing identity, denied permission, malformed response or API failure. HR grants are still site-scoped; employees are limited to their linked employeeId; auditor permission is limited to redacted history.

## Configuration validation
`StaffingPolicyConfiguration` is a versioned, site-scoped bundle containing the site, skill definitions, post minima/criticality/skill and grade rules, and working-time policy. Runtime validators accept `unknown`, reject malformed shapes, duplicate or unresolved skill references, cross-site records, invalid timezones and missing HR review. Empty or incomplete configuration returns review-required errors; callers must not treat these messages as successful coverage or an overtime policy.

## Current limits
The HR policy service defines the authorized load/save boundary and the Forge Custom Entity Store adapter persists versioned site policy with audit events in conditional transactions. There is still no HR configuration screen, manager/employee grant-administration flow or resolver wiring. The initial grant bootstrap is only a tested service/storage boundary, not deployed access control; the Jira permission request has not been verified on a registered site. These definitions and validation helpers do not constitute production authorization or legal compliance. Implementation proceeds through issues #1 and #2.


## Grant provisioning
New employee, shift-manager and auditor grants carry exactly one authorized site; employee grants also carry the HR-selected employeeId after a server-side tenant/site existence check. Grant creation is append-only and atomically audited. The bootstrap HR admin cannot delegate another HR-admin. Reassignment/revocation and protected resolver integration are not implemented.
