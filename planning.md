# Agile delivery plan

Goal: a judge can install the Forge app on a Jira Cloud test site and demonstrate a complete staffing decision with synthetic data before 22 December 2026, 12:00 Pacific Time (22:00 SAST). Track work in GitHub Issues; short iterations, limited active work and explicit demos.

## Product increments
| Increment | Outcome | Exit gate |
| --- | --- | --- |
| 0 Foundation | Forge Jira app, CI, data model and permissions | Fresh install renders in Jira; app checks green |
| 1 Configuration | HR defines posts, minima, criticality, skills, grade eligibility, qualifications and policy | Manager can configure and view one site safely |
| 2 Planning | Roster with actual post assignments and explainable coverage evaluation | Four engineers/minimum three scenario rejects two overlapping absences |
| 3 Leave | Request, manager decision and audit trail | Pending request cannot alter coverage; conflicting approvals blocked |
| 4 Recovery | Overtime offers, employee response, separate manager assignment | No automatic/forced overtime; accepted offer is revision-checked |
| 5 Delivery | End-to-end demo, judge link, install guide, public video and Devpost submission | Independent clean-site installation works |

## Current implementation notes
- Domain types and deterministic coverage, leave and overtime eligibility helpers are in src/domain.
- The coverage solver now keeps assignments keyed by distinct post slots, searches for a maximum feasible assignment, enforces capacity only for overlapping windows, and bounds search effort; exhausted searches return an explicit human-review error.
- Overtime transition functions model publication, invited-worker response, expiry/cancellation and manager confirmation with optimistic revision checks and audit events.
- Ticket #2 now has a pure authorization policy plus an injected resolver-authorizer service that loads grants from Forge-derived identity and resource scope from a tenant-constrained repository. Synthetic tests cover forged payloads, missing grants, cross-tenant/site access and employee self-service. The Forge grant storage adapter exists; actual resolver wiring and live Jira verification remain open.
- Employee profile validation now rejects malformed identities, duplicate/empty site and qualification IDs, invalid or mismatched credentials, and salary/compensation fields before persistence. It accepts valid credentials with no expiry and keeps grade eligibility explicit.
- Latest ticket #2 increment makes site, post and working-time validators accept `unknown` safely, and adds validation for a complete site-scoped HR policy bundle. It rejects invalid IANA timezones, missing policy, duplicate IDs, unresolved skills, cross-tenant/site records, implicit criticality, and working-time rules without HR review.
- `createPolicyConfigurationService` checks `manage-staffing-policy` before storage, scopes operations to the authorized tenant/site, assigns revisions server-side and rejects stale edits. `createForgePolicyConfigurationRepository` persists site policy and append-only audit records through conditional Forge Custom Entity Store transactions; synthetic tests cover atomic policy-plus-audit writes and concurrent revision races. Protected HR-only load and revision-checked save resolvers use a tenant-scoped site registry. A Jira ADMINISTER-gated bootstrap now atomically establishes the first site, self-only HR grant and one-time marker; HR UI and live-site verification remain open.
- First-HR bootstrap now checks the invoking Jira user's global `ADMINISTER` permission, resolves the requested site inside the Forge tenant, and atomically creates a self-only HR grant plus immutable first-bootstrap marker. It uses the `read:permission:jira` scope. Direct tests now exercise the real verifier boundary for the allowed response, denial, malformed response, API error and missing Forge identity. This is a service and storage slice, not an exposed resolver or a live Jira permission check; HR grant creation for managers, employees and auditors is implemented as a service; resolver wiring and audited grant changes remain open.
- Remaining integration work: connect services through protected resolvers, implement audited grant change/revocation and profile/site storage, and enforce atomic writes across competing offers.
- Root and UI npm lockfiles are generated and reproducibility-checked with clean installs. CI requires both lockfiles, runs the app checks, configures Forge CLI for non-interactive execution, and fails visibly on Forge lint until an actual app ID is registered.
- Lint, typecheck and Jest are now configured explicitly for the TypeScript source and test suite; the existing test suite exposed and corrected an invalid overtime revision assertion.

## Agile cadence
Maintain issues as the prioritized backlog with user story, context, dependencies, implementation notes, acceptance criteria and verification. Limit active work to one or two issues. Demo each increment with synthetic fixtures. Update STATUS.md as truth changes. PRs should identify issue and include command/CI evidence. Record decisions in docs/DECISIONS.md.

## Risk register
Forge app registration and Jira site access; safe HR-grant bootstrap; deadline; bounded matching complexity; policy variations; sensitive employee data; concurrent leave/overtime changes. Mitigate with early install validation, deterministic matching with explicit limits, HR-reviewed policy, tenant/site checks and transactional revision guards. Forge registration remains an external prerequisite; no app ID is fabricated.

## Current access provision slice
HR grant provisioning and revision-checked revocation now authorize manage-access-grants from Forge context, allows only new employee/manager/auditor grants for one authorized site, validates employee links through a tenant/site-scoped reader, and conditionally commits each grant with its append-only audit event. It cannot delegate hr-admin; grant reassignment, resolver wiring, and live Jira validation remain open.
