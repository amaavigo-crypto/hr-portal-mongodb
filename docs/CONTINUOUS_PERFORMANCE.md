# Continuous Performance — initial implementation

One existing Performance module, with grouped navigation and three company modes. Default: Automated. Basic disables new signals/templates/evidence views; Intelligent enables optional generic AI goal drafting with cached calls and a deterministic fallback. Existing reviews and approvals continue unchanged.

- Overview and team action lists compute current deadline, owner-marked risk, and stale check-in signals without an LLM. They are not employee assessments.
- Goals accept explicit reviewed-task links from the employee's manager or HR; only tasks that the viewer could access in Tasks, independently reviewed, still DONE, owned by the employee and completed in the goal period qualify. Existing legacy KPI verification is surfaced as context; no automatic score changes. Current review detail lists accessible reviewed work from the cycle period.
- Goal templates are generic by industry/role; the user sets target, weight and acceptance criteria. AI sends no employee details.
- The legacy engine is retained because Tasks and other existing consumers still depend on it. No destructive migration. Goal evidence links do not rewrite old review snapshots or task records.
- Remaining work: canonical KPI migration, persistent event/snapshot worker and notifications, HRBP/Project Manager evidence adapters, Ask HR route migration, training suggestions and external integrations. Validate role permissions and actual staging with representative tenants before rolling out.
