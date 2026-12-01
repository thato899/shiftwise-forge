# Architecture and data contracts

Forge app with Jira global page for manager/HR workflows and employee-facing views. Forge resolver owns all mutations and authorization; Jira issues will record operational coverage exceptions and link decisions. Forge hosted storage will persist tenant-scoped records. Exact APIs and scopes are validated against current official Forge docs during foundation implementation.

## Domain and services
Entities: Site, PostRequirement, Shift, EmployeeProfile, Credential, Assignment, LeaveRequest, CoverageEvaluation, OvertimeOffer, OvertimeResponse, DecisionEvent. Records carry tenant/site identifiers, revision and timestamps. EmployeeProfile stores only necessary fields; grade/compensation policy remains HR-only.

Service boundaries: PolicyRepository; EligibilityService; CoverageSolver; LeaveDecisionService; OvertimeService; AuditService; JiraGateway. CoverageSolver evaluates a feasible matching for every required slot. Workers can cover multiple non-overlapping windows, but cannot cover two simultaneous slots. The current bounded search returns an explicit human-review error when it reaches its node limit. It does not silently claim infeasibility when the search is exhausted.

LeaveDecisionService must re-evaluate against current roster and policy revision before commit. OvertimeService creates invitations, records voluntary employee response separately from manager assignment, and checks that another active assignment does not conflict. Persistence must enforce cross-offer claims atomically; a pure domain revision check cannot prevent concurrent writes across separate records.

JiraGateway will use least privilege and idempotent issue creation for unresolved gaps.

## Security and consistency
Use trusted Forge invocation context for actor role and site checks on every resolver. Scope storage keys by installation/tenant and site. Validate inputs; audit policy and approval changes; never place salary values in Jira issues, notifications or logs. Stale decisions fail and trigger reevaluation. Unknown policy and qualifications are ineligible. Use synthetic fixtures only.

### Authorization contract (ticket #2)
Resolver services derive the actor from Forge's trusted `context.accountId` and `context.cloudId`. They load an `ActorGrant` by that identity from server-side storage, then authorize the requested permission against the record's server-loaded tenant and the grant's explicit site IDs. A payload-supplied role, account ID or tenant ID is never authority. Employee self-service additionally matches the employee ID linked in the grant. Site grants have no wildcard form.

`src/domain/authorization.ts` implements and tests this policy contract. `src/services/authorization.ts` composes it with a grant repository keyed only by Forge-derived account/tenant identity and a scope repository that resolves both site and record selectors inside that tenant. It rejects malformed selectors and cross-tenant resource scopes before returning an `AuthorizedActor`. Tests use synthetic repository doubles to verify the boundary.

`src/services/forge-policy-repository.ts` persists site policy and append-only audit records in one conditional Custom Entity Store transaction, checking tenant/site scope and expected revision. `src/services/forge-actor-grant-repository.ts` now persists the initial site registry row, HR grant and immutable one-time tenant bootstrap marker in one conditional transaction. `src/services/jira-admin-verifier.ts` checks the invoking Jira account's global `ADMINISTER` permission using `read:permission:jira`; its service and storage boundaries have synthetic tests. An HR-only load resolver and a self-only access summary resolver now use these repositories; bootstrap and grant mutations remain unwired. The Jira permission check has not been verified on a registered site.

`src/services/policy-configuration.ts` composes the authorizer and policy-bundle validator for HR-only save/load. It authorizes before storage access, assigns revisions server-side, checks the caller's expected revision and requires an atomic policy-plus-audit commit. Both an in-memory test repository and a Forge Custom Entity Store adapter exist. Protected HR load and revision-checked save resolvers now use the KVS adapter for existing configured sites. Initial site setup and HR UI remain open; last-write-wins storage does not satisfy the concurrency contract.

`src/domain/models.ts` also validates untrusted site/post/working-time configuration and the complete `StaffingPolicyConfiguration` bundle. Bundle validation checks tenant/site consistency, explicit minima/criticality/grade/skill rules, unique skill and post IDs, resolved skill references, valid IANA timezones, and HR review of working-time rules. These are preconditions for the future save/load service; no persistent HR editor is wired yet.

## CI
Install exact dependencies from both root and UI package lockfiles; run lint, typecheck, unit tests for matching/authorization/concurrency, UI build and Forge lint. CI never deploys to production or exposes Forge credentials to untrusted PRs. Deployment remains a documented manual action.


src/services/grant-management.ts provides an HR-only one-site grant creation flow for new employees, managers and auditors. The authorizer validates Forge-context actor, tenant, capability and site before directory reads. Employee linkage requires a site-scoped existence check. createForgeActorGrantRepository conditionally writes the grant and an append-only access audit event together; an existing account grant is a conflict. HR-admin delegation, revocation/reassignment, resolver integration and live storage verification remain open.

### First-site setup
The bootstrapFirstSite resolver accepts only a bounded site ID. It derives tenant and account from Forge context, verifies the invoking Jira user's global ADMINISTER permission, then atomically writes the tenant-scoped site registry, HR grant and bootstrap marker. Policy save uses the site registry for authorization and still requires the full HR-reviewed policy bundle. No registered Forge app or live Jira test has validated this path yet.
