# AI Project Manager — supervised industry delivery

Runs inside HRBP with the original approved Project Planner and Tasks boards. Company admins provision one industry profile (Technology, Marketing, AI Automation, Creative). These profiles specialize reasoning instructions, not provider-specific integrations.

## Capabilities
- Native 15-minute reviews, durable daily snapshots, proposal memory and advisory API-key AI (aggregate facts, no salaries or leave reasons).
- Verified skill, leave, employment, task and capacity checks. Approved absence coverage can include an explicitly flexible LOW untouched task from another project, shifting only its start date within its existing due date. One shift maximum; only if remaining effort fits reserved capacity after coverage, no dependencies, no other outstanding overlapping tasks, and spare allocation exists for the replacement. Other cases require human scheduling.
- Approve validated reassignments and shifts together in one atomic transaction, audit Tasks changes, reserve temporary capacity and notify the replacement. Return and closure remain supervised. MongoDB replica set required for execution.
- Explicit remaining-effort DAG lower-bound forecast, unknown estimates displayed as unknown; not a capacity-constrained critical-path commitment.
- Finance-authorized budget extrapolation based on entered cumulative actual spend and accepted weighted progress. No automatic accounting feed.
- Scope change intake and independent approval with cost and effort estimates. Approval is recorded, not a contractual amendment or automated task creation.
- Authenticated manual/API signal intake for GitHub, Jira, vendor, client and manual events, deduplicated by project/source/reference; open blockers prevent closure. Client status draft for human review.
- Rule fallback; AI model cannot execute writes.

## Outstanding limits
Native direct provider GitHub/Jira integrations and webhook verification, general multi-resource constraint optimization, automatic transfer of fully booked allocations, domain-specific external tools, semantic document RAG, and broader autonomous routine execution remain unimplemented. Cross-writer races with original planner, leave and Tasks still require shared transaction coordination. No external communication is sent without human action except the existing internal approved assignment notification. No production certification; run CI, validate staging, and use real task/leave/capacity data for acceptance.

Task writes, selected leave mutations and manager controls now enqueue a coalesced durable tenant review marker. The persistent server checks these every minute with the original 15-minute full review as fallback. This is near-real-time polling, not a push webhook or full event-sourced queue. Company admins can supply up to ten explicitly enabled project reference notes; the advisory model receives the notes as untrusted context. This is curated context retrieval rather than vector/document RAG. Do not enter confidential or personal information into notes.

An opt-in bounded autonomous routine sends at most one in-app risk/closure reminder per project/day to the active original project owner. This uses the existing inbox, not email or external communication. All resource changes remain supervised.

## Project assistant and cost controls
Common project questions use a read-only allowlisted dispatcher over live project data, with optional AI intent classification only. Deadline simulation uses the existing dependency-only lower bound and refuses to invent effort. Project creation returns a draft handoff, not a write. Existing permission and approval checks remain in place.

PROJECT_AI_MONTHLY_CALLS defaults to 100 (zero disables uncached project calls), subject to the existing shared monthly ceiling. The project counter uses the same atomic usage document. Paid risk briefings are opt-in and limited to one attempt per project/day in normal operation. Planning defaults to the economical read model unless OPENAI_PLANNER_MODEL overrides it, and caches identical plan inputs. This is a call-count ceiling, not a rupee spending guarantee. Rule-based monitoring works without an API key; AI plan creation still needs a key and allowance. Avoid confidential input. Full resource-constrained optimization, persistent conversational memory, voice and external integrations remain pending.

The unified HRBP AI Project Assistant includes four tabs: Assistant, Projects, Decisions, Settings. The planner opens from New project or All plans and drafts. Reports can be copied; conversations remain in the mounted UI session, not durable cross-session chat memory. The project counter and cache behavior are covered by a mocked-provider regression test; no real API charges occur in that test. Configure the optional project cap in the deployment environment (see .env.example).

## Capacity-aware scenarios and private memory
The read-only portfolio scheduler uses recorded allocations, task owners, dependencies, leave, and remaining effort. It compares two bounded scheduling heuristics and allows a temporary allocation transfer simulation, not a live change. Unknown estimates, unmodelled competing work and overbooking are treated conservatively. It does not search every possible assignment combination or guarantee deadlines. Optional private conversation history retains at most 24 truncated turns per tenant/user; can be cleared and is not sent wholesale to a model. Simple follow-ups reuse the prior scope/intent. Existing project memory and audit trails remain authoritative.

The UI now exposes the capacity comparison in Projects, plus optional private saved conversation history, clear controls, voice dictation and read-aloud in Assistant. Voice depends on the browser and may use its speech provider; no separate application speech API is required. Resource transfers in simulation change booked capacity only; they do not assign work to new owners, and the user must separately review any live changes.
