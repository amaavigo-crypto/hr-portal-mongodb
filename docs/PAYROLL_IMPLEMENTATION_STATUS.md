# Payroll implementation status

Working branch only. Not a certified payroll system. Main and production unchanged.

## Implemented changes
- Payment instruction snapshots, bank export restriction, exact approval fingerprints and reconciliation gate (previous commit).
- Tenant-specific independently reviewed policy versions, effective month, CA evidence and authorized recovery cap.
- Payroll readiness with salary/bank fingerprint and independent reviewer evidence.
- Controlled approval checks for policy-enabled tenants, required approval chain/SoD/freeze, incomplete inputs, pending leave and unresolved revisions.
- Historical salary lookup and full-calendar-month, fully paid mid-period salary weighting; ambiguous mid-period cases are blocked.
- Single-batch publication of run lines and summary; company-wide payroll POST operation lock; append-only request audit records.
- Policy hash and salary input snapshots, historical employer identity on payslips.
- Governance UI, employee readiness, exception summary, evidence checklist, payroll history and audit view.
- Regression test for policy/salary fingerprint and basic historical proration.
- Branch-only CI, no deploy.

## Deployment and migration
- Existing tenants remain in legacy mode until an independently approved policy is published. Do not treat legacy mode as compliant. Configure HR/Finance/signatory, separation of duties and freeze first. Finance/CA must approve actual statutory and recovery settings.
- Locks do not expire automatically. If an operation is interrupted, inspect its state and evidence before an authorized database administrator clears the lock token. Never clear an active operation.
- Use a replica-set MongoDB deployment with real transactions. The existing standalone/in-memory fallback cannot guarantee distributed atomicity. Atomic publication currently caps batch operations at 400. Larger runs require a version-pointer strategy.
- Existing locked runs may lack new fingerprints/snapshots; reconcile or migrate with documented authorization, never rewrite paid history.

## Earlier release assessment
- Full decimal arithmetic and current statutory rule certification (including wage floors, statutory bonus, ESI contribution continuity, classifications and exemptions).
- Fully dated attendance allocation, historical monetary corrections, exit proration, approved salary revision workflow and mid-month revision form; historical arrears still need statutory recalculation.
- Verified variable earnings/recoveries, legal authorization and approval, reservation and finalization of claims and loan recoveries after actual payment (legacy lock behavior remains).
- Complete immutable calculation versions and input/source snapshots, field-level encryption, fine-grained permission model, independent bank destination change authorization and bank response amount matching.
- Full exception register with owners and resolution workflow; task checklist is evidence tracking only, not automated statutory or accounting integration or Document Governance publication.
- Calendar reminders, workflow coverage, accounting import acknowledgement, bank-specific integrations, settlement payment reconciliation and employee payroll queries. See the current native workflow and acceptance sections below.
- Comprehensive UAT, load/concurrency tests, migration rehearsal and two parallel payroll cycles before live use.

## Follow-up implementation
- Fixed dashboard fixture to use paid rather than locked payroll; added a locked-period privacy regression fixture.
- New locks defer claims and loan recoveries until reconciliation, with atomic updates and legacy-lock compatibility. Unreconciled deferred runs block calculation of a second period.
- Controlled reconciliation requires exact bank amount and unique reference per batch; manual entry now includes evidence and actual amount. CSV imports accept an Amount column.
- Previous CI: typecheck passed, 98 test files passed, 1 dashboard test failed. Latest commit still requires full CI validation. Remaining gaps listed above still apply except deferred recovery finalization and the added amount checks.

## Independent input review follow-up
- Controlled salary revisions and one-off earnings/deductions require a separate Finance/signatory reviewer and evidence; pending inputs block payroll approval. Mid-month revision dates can be entered in controlled mode. Historical revisions remain blocked pending an original-rule arrears implementation; ambiguous dated attendance remains blocked. Legacy behavior remains for tenants without an approved policy.
- Fixed dashboard fixture ordering regression and corrected loan status copy.
- Latest CI must be checked; full specification remains incomplete.

## Dated attendance follow-up
- Calendar-basis mid-month salary revisions now use reconciled daily payable units for absences, half-days, approved unpaid leave and joining dates. The date allocation is saved with the calculated line. Mismatched totals, fixed-30 periods, late-mark deductions and undated overrides/corrections remain blocked for mid-month changes rather than guessed. Statutory eligibility on segmented salaries still requires CA review. Historical arrears, encryption, DVC, automation and broader UI redesign remain incomplete. Added a unit regression case; CI not yet verified.

## Controlled attendance allocation
- Calendar and fixed-30 payroll, joining/approved exit boundaries, half-day and unpaid leave overlap, dated late-mark deductions and date-specific manual overrides are calculated from a single daily allocation. Fixed-30 uses 30/calendar-days per calendar date; this explicit convention requires Finance approval. Legacy payroll retains old calculations. Controlled final settlement excludes post-exit attendance and rejects incomplete inputs. Historical monetary leave corrections are intentionally blocked until original-period recalculation is implemented. Independent statutory review, multiple manual overrides per employee and integration/CI verification remain outstanding.

## Multiple date-specific attendance adjustments
Controlled payroll supports multiple dated overrides per employee/month, one per date, with upsert/remove, reason and last editor metadata, legacy record normalization, validation against the actual employment window and available day units, and approved-run snapshot inclusion. UI supports listing, editing and removing records. Legacy payroll retains a single aggregate override. Historical monetary corrections remain separate. Previous attendance commit CI succeeded; new CI is pending.

## Draft v1.0 specification review

Baseline: `7ddc23e` on `payroll-rebuild`. GitHub Actions [run 47093840911](https://github.com/amaavigo-crypto/hr-portal-mongodb/actions/runs/47093840911) passed TypeScript, tests and production build. The table compares the branch and this follow-up against *HR Payroll Management & Automation System*, Draft v1.0.

| Module | Implementation available | Remaining work |
| --- | --- | --- |
| HR-PAY-001 — Policy and statutory configuration | Company-scoped settings, independently reviewed effective-month policy and recovery cap | Mandatory effective configuration across tenants, richer employee categories and rule classification, overlap/registration validation, retention policy and policy publication workflow |
| HR-PAY-002 — Employee payroll master | Employee, salary and bank readiness checks, accepted-offer compensation assignment and native receipt | Joined-employee activation tracking, effective statutory and bank profile history, separate destination authorization, encryption rollout and field-level access |
| HR-PAY-003 — Salary structure and CTC | Components, atomic offer-to-salary assignment, effective dates and controlled revision approval | Document Governance linkage, employer provisions and non-monthly CTC modelling, overlapping-version and reconciliation controls |
| HR-PAY-004 — Calendar and cut-off | Calendar settings, input freeze and signatory period closure | Scheduled period opening, tasks and reminders, and the full staged period state |
| HR-PAY-005 — Attendance and payable days | Dated calendar and fixed-30 allocation, joining and exit boundaries, leave, manual overrides and reviewed historical corrections | Older source reconstruction and exception escalation |
| HR-PAY-006 — Earnings and reimbursements | Fixed earnings, one-off items, expense claims and deferred finalization | Approved performance/commission and overtime sources, effective bonus classifications and rules, verified tax/wage-base treatment and source deduplication |
| HR-PAY-007 — Deductions and recoveries | Adjustments, independently authorized loan and advance recovery, scheduled instalments, pause/resume, recovery caps and payment-based finalization | Employer-approved priority by recovery type and escalation |
| HR-PAY-008 — Statutory compliance | PF, ESI, PT, LWF, TDS, challans, exports, confirmed remittances, an audited statutory filing register, configurable minimum wages and ESI continuity | Verified wage categories, component bases and exemptions, statutory bonus and additional classifications, additional verified formats, official return submission and provider acknowledgements |
| HR-PAY-009 — Calculation | Deterministic single-employee engine and run totals, transaction-backed draft publication, immutable locked versions and original-rule replay with saved annual-tax inputs | Draft version retention, expanded historical source lineage, decimal coverage in surrounding services and large-run publication |
| HR-PAY-010 — Validation and approval | Three-stage approval and separation of duties for controlled tenants, fingerprint and change detection, guided monthly processing and account-bound funding review | Finer permissions for legacy payroll transitions |
| HR-PAY-011 — Payments | Bank batch statuses, exact amount and independent reference checks, retry, reconciliation and close gate | Verified bank-specific formats/connectors, bank-authorized submission and acknowledgement, controlled destination changes, retry escalation and reversals |
| HR-PAY-012 — Employee self-service | Authenticated released payslips, employee tax views and declarations, employee queries and manager resolution inbox, employee salary history and payslip access logs | Payroll query SLA and notification integration, versioned payslip documents and secure publication workflow |
| HR-PAY-013 — Accounting and cost centres | Ledger mappings, manual allocations, dated HRBP project allocations and frozen Tally/QuickBooks journals with independent import acknowledgement | Approved effective chart-of-accounts mappings, project-level ledger postings, direct accounting integration and provisions |
| HR-PAY-014 — Revisions, arrears and settlement | Reviewed revisions and dated salary weighting, historical replay, original-period disposition and correction posting, settlement calculation, approval and payment reconciliation | Pre-archive historical reconstruction, official statutory amendments, post-exit earnings/dues, bank connector acknowledgements, settlement statement publication and closure |
| HR-PAY-015 — MIS and HRBP insights | Company totals, paid month comparison, variance flags, department and HRBP project costing, paid-period trends, rolling-average baseline and statutory/attendance summaries | Remaining role-scoped MIS reports, variance evidence and management narratives |
| HR-PAY-016 — Audit and governance | Request audit events, checklist, readiness and role-owned exception register | Payment and filing exception intake and escalation, global technical exception handler, richer event lineage and application-level write controls, approval/publication of the 15 submitted Document Governance templates, restricted evidence attachments, retention and restore verification |

The implementation uses MongoDB and native application code for automation. The branch registers PAY-WF-001 through PAY-WF-020 against the existing, authorized payroll actions. The Express payroll scheduler refreshes the prior wage period calendar every 30 minutes. Controlled payroll milestones trigger input and readiness checks, draft calculation after freezing, bank batch and journal preparation after locking, statutory remittance checks after payment, and management summaries after closure. The automation register records each result. Remaining automation work includes proactive source-event wiring across HR modules, escalation delivery, release-document generation and live provider integrations. The comprehensive payroll UI redesign remains open.

### External inputs and production acceptance

- Each employer must supply approved payroll policies, payment dates, pay and recovery rules, statutory registrations, and Finance/CA sign-off on current statutory rules.
- Bank, accounting and filing integrations require employer-approved destinations, formats, identities and test environments.
- The deployment key-management configuration, replica-set MongoDB, and authorized migration and restoration rehearsals require provisioning.
- The specification requires two reconciled parallel payroll cycles using approved payroll records, with material differences reviewed by HR and Finance.

### Calculation follow-up

CTC splits, monthly payroll line calculations, run totals and annual tax projection now use decimal arithmetic internally. Existing numeric API and storage fields are retained. Exact half ties round toward positive infinity, preserving the former rounding direction. The rules and rate values are preserved. New payroll calculations record the effective settings, fixed-pay inputs, statutory eligibility flags, adjustment IDs and computed automatic TDS. The existing lock fingerprint covers the line inputs and verifies the saved rules before locking. The replay regression recomputes monthly net and statutory totals from saved data. Historical calculations already locked without these inputs keep their existing records.

Employee payroll queries now support a tenant-scoped manager inbox, threaded replies, resolution and employee reopening. The route validates scope and ownership on the server.

Period closure requires the controlled approvals, reconciled payments, separate signatory review and references for all six evidence tasks. The close operation snapshots those references and prevents edits to the closure checklist and period challans. Filing acknowledgements, accounting import reconciliation and Document Governance publication still require external evidence entry.

## Settlement reconciliation, encryption and monthly processing

- Settlement reconciliation verifies the actual amount to the paise, the date and evidence, and captures the bank reference for positive payments. Controlled payroll requires a separate Finance or signatory reviewer. Settlement status, linked claims and loan recoveries, and leave encashment are committed together on a replica-set MongoDB deployment.
- The Monthly payroll screen guides the operator through the existing input, calculation, approval, payment, filing, accounting and closure controls with one selected period.
- MongoDB supports AES-256-GCM field encryption for selected payroll identifiers, salaries, calculation data, tax declarations and query messages. Authentication binds encrypted data to its document and field. Provision the keyring through the deployment secret manager and set its active key ID. Set `PAYROLL_ENCRYPTION_REQUIRED=true` in environments that must reject protected writes without a key. Legacy plaintext remains readable for migration. Retain older keys until all records and required backups have been re-encrypted or retired.
- For existing MongoDB data, stop legacy application writers and take a tested backup. Use `npx tsx --env-file=.env scripts/reencrypt-payroll.ts COMPANY_ID` to dry-run and add `--apply` to migrate. Apply the rollout separately for each company. Firestore-only deployments require a separate encryption implementation or migration to MongoDB.

The exception register records controlled payroll calculation blockers, assigns cases to HR or Finance, retains status changes and evidence, and blocks period closure while any recorded case is open. The existing calculation blockers remain authoritative independently of register status.

Accounting journals prepared from locked payroll retain the approved run fingerprint and mapping. Finance or a signatory independently records the accounting import acknowledgement after matching the posted debit total. Import into Tally or QuickBooks remains a manual step.

Statutory remittance confirmation matches deposits to locked payroll liability and requires an independent Finance or signatory reviewer. Confirmed deposits become read-only. Return submission and official portal acceptance remain separate.

## Calculation archive, historical review and governed documentation

- Payroll locking atomically creates a tenant-scoped version header and employee calculation snapshots. New snapshots retain original rules, dated payable inputs, applicable withholding projection inputs, and calculated results. Historical replay verifies the source integrity and reconciles its original results before accepting proposed salary or attendance changes.
- Finance and signatory reviewers can confirm or reject a historical replay with evidence. The worksheet calculates separate differences for gross, net, deductions, employer cost and statutory amounts. Reviewed corrections can be scheduled after Finance records original-period accounting and statutory disposition evidence. The next reconciled payroll posts the net amount through the configured historical clearing ledger. New segmented runs retain the effective component values for replay. A dated source leave correction can be linked to the reviewed proposal and reconciled in the same bank-payment transaction. Official statutory submission and reconstructing older runs without the original archive remain open.
- The payroll Document Governance register submits the 15 blank specification templates to the native review queue. Payroll and document-creation permissions are required. Existing records are preserved, and publication remains subject to the native Document Governance review process.
- Analytics compares paid periods and reports employer cost by department and approved HRBP Project Planner allocations. Shares are recorded with the original payroll inputs. Dated attendance weights allocations when available. Unbooked, overbooked or unsupported dates remain unallocated so the report reconciles with employer cost.
- Archive, template creation and settlement finalization require transactions on MongoDB. Use a replica set or Atlas.

Separate roles can grant aggregate analytics or payroll query resolution without granting access to employee salary records or payroll runs. The analytics-only role suppresses totals for periods with fewer than three employees and breakdowns that contain such a small group.

## Native workflow operation

The payroll automation register accepts authorized workflow events through `POST /api/leave/payroll-automation`. Supply `workflow`, `month`, a stable `eventId`, and the native action's `input` where required. The company and actor come from the verified portal identity. The register deduplicates by tenant, workflow and event ID. The originating actor can replay the same request. A changed request or a different actor receives a conflict. Review an interrupted `PROCESSING` receipt against the payroll audit before resubmitting a write. Workflow results exclude employee salaries, IDs and banking details.

The scheduler runs in the Express service and records calendar stages and overdue attention flags. Approval steps, payment submission, and statutory filings retain their authorized human or provider evidence.

Historical clearing separates original-period entries from current-period taxable earnings and deductions. Finance records the source journal and statutory disposition, and configures the clearing ledger before queuing a payment. Recoveries also require authorization evidence and a reviewed policy in the target period. The correction remains queued until payment reconciliation and is presented in the payslip with its source period.

The statutory filing register validates each filing against the locked payroll fingerprints and remittance reviews. It preserves failed attempts and records official acknowledgements supplied by Finance. Provider submission requires the employer’s approved filing process and credentials.

New controlled payroll runs require independently recorded Finance funding evidence, bound to the approved calculation fingerprint and company debit account, before signatory approval or bank batch preparation.

The parallel payroll comparison accepts an approved baseline CSV and compares employee gross, deductions, net pay, employer cost and statutory amounts to the locked payroll fingerprint. Every discrepancy requires an HR explanation and independent Finance sign-off. The two live comparison periods still require each employer’s approved baseline records.

The effective payroll policy may specify minimum wages by state and employee category, the earnings that qualify, and an ESI contribution-period anchor and duration. The payroll engine blocks unmet wage floors and can retain covered ESI workers within the configured period. No new statutory rates or contribution periods are prefilled.

Controlled loan and advance recoveries start only after independent Finance review of employee authorization and disbursement evidence. Finance can pause or resume an outstanding recovery through an audited decision. Approved or locked payroll protects the reserved instalment.

General payroll viewers receive masked bank and statutory identifiers on salary profiles. Controlled statutory exports require Finance/signatory authority or dedicated statutory-export access.

A disposable MongoDB 8 replica-set smoke passed two synthetic payroll cycles with encrypted fields, immutable archival, historical correction posting and the native calendar. Employer-approved parallel baselines and sign-off are separate acceptance work.


## Workflow follow-up and finance operations

- Approved adjustments and authorized recovery changes refresh the source workflow counts. Manual draft calculations and overrides refresh validation and approval readiness. Verified bank imports record sanitized outcomes once. Reconciled payment verifies that each payroll line is released through the authorized payslip endpoint. Versioned paid payslips read the integrity-checked archive. New paid settlement statements retain the employer details recorded at reconciliation.
- The in-app workflow register flags overdue approvals, processing interruptions and rejected events. Unexpected failures receive tenant-scoped correlation IDs. Finance or a signatory can record reconciliation evidence for events requiring review.
- Bank failures, returns and failed statutory filing attempts create Finance-owned business exceptions in the same transaction that records the source event. Each exception requires disposition before period closure.
- The settlement workspace lists approved exits awaiting settlement directly from employee lifecycle records. Opening an exit starts its review using the saved dates and clearance inputs.
- The reporting workspace adds variable earnings detail, current recovery balances, settlement totals, open business cases and workflow status counts. Operational details require full payroll view. Settlement and earnings reports support CSV export.
- Remaining engineering work includes unattended retrospective-revision proposal creation, automatic offline escalation delivery, persisted governed release documents and the wider redesign, plus the outstanding module-specific gaps above. Production acceptance still requires the external inputs listed separately.


### Backdated salary revisions

Select an independently approved revision in Historical Payroll Corrections for each affected paid period. The replay uses the archived policy and daily payroll inputs, including the approved effective date for a mid-month revision. Finance reviews the result and records the original accounting and statutory disposition before queuing it. A controlled revision can then be applied to salary history once every affected paid period has a matching queued or posted correction. The regular payroll reads the queued net movement, and application creates no duplicate earnings adjustment. Overlapping salary versions and missing archival evidence require reconciliation before application.


### Approved exit automation

For controlled payroll, an approved exit prepares a provisional full-and-final calculation when the necessary employee, salary and attendance data is available. The receipt records when an operator needs to reconcile missing inputs. Payroll must review the latest exit dates and clearance, recalculate and save before approval. A provisional draft leaves regular salary eligibility intact. Lifecycle date changes refresh provisional drafts and preserve manually reviewed settlements.
