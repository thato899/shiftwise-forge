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

`src/services/forge-policy-repository.ts` now implements the policy repository with Forge Custom Entity Store transactions. A site policy row and append-only policy audit record are written in one conditional transaction; the policy row condition compares the expected revision (or requires no prior row on first save). Tenant/site values are checked against the hashed storage key's row before returning data. The adapter is covered by a synthetic transaction double. This adapter persists policy only: no grant repository, HR-controlled grant bootstrap or protected resolver wiring exists, so sensitive workflows remain unavailable.

`src/services/policy-configuration.ts` composes the authorizer and policy-bundle validator for HR-only save/load. It authorizes before storage access, assigns revisions server-side, checks the caller's expected revision and requires a repository operation that atomically saves policy plus audit event. Synthetic tests use an in-memory repository only. No Forge KVS implementation is wired, and a last-write-wins adapter must not be treated as satisfying the atomic contract.

`src/domain/models.ts` also validates untrusted site/post/working-time configuration and the complete `StaffingPolicyConfiguration` bundle. Bundle validation checks tenant/site consistency, explicit minima/criticality/grade/skill rules, unique skill and post IDs, resolved skill references, valid IANA timezones, and HR review of working-time rules. These are preconditions for the future save/load service; no persistent HR editor is wired yet.

## CI
Install exact dependencies from both root and UI package lockfiles; run lint, typecheck, unit tests for matching/authorization/concurrency, UI build and Forge lint. CI never deploys to production or exposes Forge credentials to untrusted PRs. Deployment remains a documented manual action.
