# AI Project Manager V2 — first supervised increment
- The existing manager routes and scheduling remain in place. Today & Assistant prioritizes actual health causes and unassigned work, including live tasks outside the original plan.
- Explicit opt-in chat uses the OpenAI Responses API with gpt-6-luna by default (OPENAI_PROJECT_V2_MODEL). Quick actions and monitoring stay deterministic. Five allowlisted read-only tools can inspect tenant-scoped project status, tasks, staffing, deadline lower bounds and pending decisions. No write tools. The existing authenticated planner/decisions workflow remains authoritative.
- The model receives the question and limited project/task titles when opted in; no employee names from records, salaries or leave reasons. Avoid confidential prompts. Tool data is untrusted; model interpretation is advisory.
- Maximum four provider requests and three sequential tool calls per investigation, 40-second provider loop deadline, 1,800 output tokens per request; each request reserves both existing monthly quotas. Rule fallback on provider/cap failure. This is a call limit, not a monetary guarantee.
- Vacancy options are conservative recommendations, not proven complete schedules. Review and validate in the original planner.
- Tests mock the provider; no live API credentials needed.
- Not yet implemented: CP-SAT solver, generalized write tools/stand-ups, RAG, full monetary budget, premium model escalation, autonomous reallocation, and broader provider integrations. No production certification.
