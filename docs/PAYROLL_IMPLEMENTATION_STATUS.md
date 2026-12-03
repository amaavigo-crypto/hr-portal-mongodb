# Payroll specification implementation — working branch

This branch is a **partial implementation**, not production-ready. It retains the existing MongoDB/TypeScript architecture pending stakeholder approval of the specification's PostgreSQL/n8n proposal.

## Implemented in this commit

- Incorporates the existing payment-integrity branch's bank destination snapshots, masked payment views and required bank reference on imported paid results.
- Requires an exact calculation fingerprint for single-step approvals; the fingerprint includes employee bank destination details.
- Checks the approved fingerprint before locking and requires a bank payment batch for paid status.
- Uses a transaction to close payment and payroll records together; rejects stale payment-event writes.
- Restricts raw payment exports to payroll managers.
- Releases employee payslips only after payment reconciliation.
- Updates UI and regression tests for the changed workflow.

## Remaining implementation and release blockers

- PAY-001/008: approved effective-dated policy and statutory rule versions, CA-reviewed rules, statutory exceptions.
- PAY-002/003/005: verified employee activation and bank changes; date-aware salary/attendance/exit inputs; historical correction calculation.
- PAY-004/006/007: mandatory calendar and input reconciliation, transaction approvals, recovery limits and reservation/finalization of claims and loans.
- PAY-009/010: precise decimal arithmetic, immutable input/rule snapshots, database-backed run locks, mandatory three-stage separation of duties, audit trail.
- PAY-011/012: independent bank evidence verification, strict payment state transitions and idempotency, encrypted bank data, partial payment handling, historical payslip templates.
- PAY-013/014: approved accounting integration, mid-month revisions and original-rule arrears, settlement reconciliation.
- PAY-015/016: consolidated reporting and exception/audit ledger, full Document Governance integration, scheduled workflows.
- Validate actual company configuration, bank formats, legal calculations and two parallel payroll cycles before release.
- Run typecheck, all tests and build; no production deployment is authorized by this branch.

Existing paid history must not be rewritten. Older locked/approved runs may need an authorized review or migration because the fingerprint format changed.
