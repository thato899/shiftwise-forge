# Security and privacy baseline

This is a development prototype. Do not connect real HR data until an access-control and privacy review is complete.

## Data and access
- Use synthetic employees in fixtures and public demonstrations.
- Authenticate each operation from trusted Forge invocation context; never trust a client-supplied role, site or employee ID as authorization.
- Scope stored records by Forge tenant/install context and site. Recheck access in every resolver.
- Resolve accountId and tenant identity from Forge resolver context, load the role/site grant server-side, and compare it with the tenant on the server-loaded record before every protected action. The requested site and employee IDs are selectors only.
- Give employees self-service access only to the employee ID linked to their grant. Managers and HR receive explicit site IDs; no cross-site wildcard is valid. HR-only profile/policy mutations, manager leave/assignment actions, and redacted auditor history are distinct permissions.
- Restrict grade, compensation and credential details to HR roles. Never place pay data in Jira issues, notifications, errors or logs.
- Use least privilege in manifest scopes and document each Jira API call.

## Decision safety
- Coverage must be evaluated deterministically with valid qualifications and simultaneous capacity constraints.
- Leave preview is advisory until an authorized manager decides; re-evaluate against current policy/roster revision when persisting.
- Overtime offers are invitations. Employee response and manager assignment are separate actions.
- Missing policy or invalid/expired credentials fail closed and route to human review.
- Validate HR configuration from `unknown` at the trust boundary. Reject malformed, empty, cross-site, unresolved-skill and unreviewed working-time policy before persistence/use; never coerce invalid policy to defaults.
- Persist an audit event for policy changes, leave decisions, offer publication/response and confirmed assignments.

## Before production
Threat model tenant isolation, resolver authorization, concurrency, Jira issue content, retention/deletion, data residency and applicable working-time law. Add a reviewed privacy notice and retention policy. Do not imply legal compliance without qualified review.

The pure authorization policy and an injected resolver-authorizer service now exist. The service derives account/tenant only from Forge context, reads grants through a repository keyed by that identity, loads site and record scope through tenant-constrained readers, and rejects malformed/cross-tenant targets. Synthetic tests cover payload spoofing, missing grants, cross-site access and employee self-service.

The Forge-backed grant repository, HR grant bootstrap and protected resolver wiring are still absent. The HR-only policy configuration service verifies authorization before storage access, derives audit actor metadata from the authorized actor, and uses the Forge Custom Entity Store adapter to commit policy plus audit atomically against the expected revision. Storage uses a SHA-256 key derived from tenant/site and verifies the loaded row's tenant/site/revision before returning its policy. Synthetic tests cover the adapter's conditional transaction behavior; live Forge storage and clean-site installation remain unverified because registration is blocked. The authorizer and policy service are not wired into `src/index.ts`, so no protected resolver is exposed.

The first-HR bootstrap slice now uses Jira's current-user permission endpoint to require global `ADMINISTER`, then grants HR-admin only to that same Forge-context account and only for a site returned by a tenant-constrained site reader. The grant and one-time tenant bootstrap marker are committed conditionally in a single Custom Entity Store transaction. Jira API/network failures deny bootstrap. The manifest adds `read:permission:jira`; no `manage:jira-configuration` scope is needed for this current-user permission query. This service is still unwired and has not been exercised against a live Jira tenant. Further role grants require an HR-authorized, audited administration path before employees/managers can use the app.


## Grant provisioning boundary (ticket #2)
An HR admin can create a new, one-site employee, shift-manager or auditor grant. The operation is server-authorized from Forge identity and the tenant/site grant; employee links are checked against the same server-loaded site. It rejects self-grants and does not permit HR-admin delegation. Grant plus append-only audit is committed conditionally as one transaction. Existing grants cannot be reassigned or revoked yet. The service is not wired into a resolver, so this is not deployed access control.

## Grant revocation
HR may revoke only a non-HR grant for the authorized site with an expected revision. A conditional transaction writes an inactive tombstone and append-only audit event. Inactive grants fail authorization; stale writes fail rather than silently restoring access. Live Forge KVS and resolver verification remain pending.

## First-site bootstrap
Only the invoking Jira account with global ADMINISTER may create the first site. The requested site ID is a selector validated at the resolver service; tenant/account/role cannot come from payload. Site, HR grant and one-time marker are conditionally stored together. Live Jira permission and KVS transaction tests remain necessary after app registration.
