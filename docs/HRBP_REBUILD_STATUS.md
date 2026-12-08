# HRBP redevelopment — initial foundation

Scope: main branch; existing AI Project Planner is unchanged. This is an incremental foundation change, not completion of HRBP-001/002.

Implemented: strict 100% cap within a People Mapping record, per-row billability with legacy fallback, structured allocation editing, cost centre registry, additional position statuses and duplicate incumbent validation, search and UI improvements. Existing records are preserved. Existing overallocated mappings are reported and must be corrected manually.

Open: dated unified allocation records shared with the planner and payroll (without rewriting planner), target achievement from PM, salary-only costing, ID-linked business masters and HRBP matrix, effective-date and position-based hierarchy, approval workflows, reliable lifecycle events, immutable audit/history, AI tools and full UI redesign/UAT. Cost centres are currently a registry; mapping references remain legacy text. Position validation is not yet concurrency-safe. No production readiness claim.
