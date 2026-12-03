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

## Remaining gaps / release blockers
- Full decimal arithmetic and current statutory rule certification (including wage floors, statutory bonus, ESI contribution continuity, classifications and exemptions).
- Fully dated attendance allocation, historical monetary corrections, exit proration, approved salary revision workflow and mid-month revision form; historical arrears still need statutory recalculation.
- Verified variable earnings/recoveries, legal authorization and approval, reservation and finalization of claims and loan recoveries after actual payment (legacy lock behavior remains).
- Complete immutable calculation versions and input/source snapshots, field-level encryption, fine-grained permission model, independent bank destination change authorization and bank response amount matching.
- Full exception register with owners and resolution workflow; task checklist is evidence tracking only, not automated statutory or accounting integration or Document Governance publication.
- Automated calendar reminders and twenty n8n workflows, PostgreSQL architecture if required, accounting system import/acknowledgement, bank-specific integrations, F&F payment reconciliation and payroll query workflow.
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
