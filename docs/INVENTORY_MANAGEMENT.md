# Inventory Management (pilot)

## Simplified screen (Dec 2026, branch `inventory-simplify`)
The UI is now three pages: **Assets** (one editable table), **Categories**, **My assets**. Goal: as quick as an Excel sheet, plus what Excel can't do (employee receipt confirmation, self-service requests, exit check, Employee 360).
- Assets table: click name/code to edit; pick a person in "Assigned to" to hand over or move (`assign` / new `reassign`); "Take back" returns it (condition + note). Status picker shows five statuses: Available, Assigned, In repair (engine `repair` + `inspection`), Lost, Retired.
- Requests and Charges open as panels on the Assets page. Requests need approval; "Approve" can give an asset in the same step, and HR can still assign directly without a request. Charges (recovery) keep the full approve, record, confirm flow.
- Excel: Import (.xlsx/.csv, preview with problems, missing codes numbered AST-0001…, unknown categories created, "Assigned to" matched by exact employee name) via new engine action `asset-import` (atomic, max 1000 per call); Export to .xlsx with the same columns, so a file round-trips; template download.
- Hidden, data and actions kept: Overview, Assignments, Returns, Maintenance list, Procurement & vendors, Locations & stock, Audits, Reports, activity history.

Based on main 7f774d4; twelve inventory sections, existing violet theme and workspace tabs.
Company admins can register categories, locations, vendors, individual assets and consumable stock. Assign assets, approve employee requests, recover and repair assets, and manage stock movements, purchase approvals and physical audit observations. Four permissions: inventory.manage, inventory.view, inventory.approve, inventory.recovery. Employee users can view their own assets and raise requests. Recovery proposals require independent approval and manual reconciliation; they do not debit payroll automatically.

Inventory writes require MongoDB replica-set transactions. One bounded tenant aggregate (750 KB/5000 records), separate append-only events and idempotency receipts. Reports and exports are CSV. File links obey existing Library permissions. Employee 360 and audit trail integration are included; approved exit blocks new assignment and outstanding assets block exit completion. The exit check is not atomic with other lifecycle writers.

Before using real data, run CI, verify staging and permission/tenant isolation, real Mongo transactions, concurrency, UI and lifecycle integration. Standalone engine tests were run on the local bundle. Full app build was not available in the local environment.
Outstanding: scale beyond pilot storage, configurable approval chains, bulk Excel imports, lost-asset resolution, custom fields, QR scanning, automatic onboarding tasks, Home/Tasks/HRBP connections, automatic payroll posting and payment verification, automated warranty reminders, procurement reconciliation and subscription gating. No production certification.
