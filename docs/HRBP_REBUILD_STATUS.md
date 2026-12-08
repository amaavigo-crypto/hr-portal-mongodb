# HRBP redevelopment status

Main only. AI Project Planner source is untouched. Existing HRBP records retained; no destructive migration.

Implemented in code: employee mapping, ID-linked business units and cost centres, HRBP rules, per-assignment billability and dated overlap checks, position hierarchy, critical vacancies, independent approval and transfer scheduling, history snapshots, native reconciliation and lifecycle receipts, workforce exception reporting, salary-only reporting, target-based weighted KPI scoring, explicitly linked verified PM evidence count, and aggregate advisory AI insights.

Controlled mode remains company-admin opt-in and requires an independent approver plus MongoDB replica-set transactions. Scheduled transfers revalidate the original employee snapshot and reporting structure, record retry/review status, and are processed by the native server scheduler. No AI write actions and no n8n. Promotion-to-position mapping requires review where a position was not explicitly assigned by the source workflow.

Allocation integration: planner is authoritative per day when its approved allocations exist; manual approved and explicitly dated mapping assignments are used as a payroll fallback after controlled mode is enabled. Unknown planner billability is not inferred. Frozen payroll snapshots are untouched. Storage remains physically separate to preserve the existing planner. Legacy mapping records need review and explicit approval before payroll fallback.

Numeric KPI values may be manually measured or explicitly measured by count of verified evidence for a selected approved PM plan/KPI. No attendance or generic evidence count is used as a score. Weight defaults to 1 and each KPI is capped at 100% when computing the aggregate. Existing manual measurements are preserved.

Remaining acceptance: staging build and full runtime/UAT, legacy data remediation, and visual acceptance of refreshed specialist screens. This is not a production certification or a claim of complete document compliance. The previous CI passed typecheck and 108 tests but failed generated schema documentation; this change updates the generated known-kind line and adds regression coverage.

UI: shared HRBP-specific card/control styling, section-specific page headers, searchable paginated record lists, and specialist workspace styling. The AI Project Planner retains its existing source and styling. Salary cost report also shows planned monthly gross by current project shares. Browser visual verification and UAT remain required.
