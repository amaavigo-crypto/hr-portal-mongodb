/** Read-only project assistant: route common requests without a paid model. */
export type ProjectIntent = 'BRIEFING'|'STATUS'|'RISKS'|'DECISIONS'|'AVAILABILITY'|'REPORT'|'WHAT_IF'|'PLAN'|'HELP';
export const PROJECT_INTENTS: ProjectIntent[] = ['BRIEFING','STATUS','RISKS','DECISIONS','AVAILABILITY','REPORT','WHAT_IF','PLAN','HELP'];
export function projectIntent(query: string): ProjectIntent {
 const s=query.toLowerCase().trim();
 if(/\b(what if|simulate|simulation|what happens|impact)\b/.test(s))return 'WHAT_IF';
 if(/^(please\s+)?(approve|reject|delete|archive|close|reassign|assign|change|move|send|pay|transfer)\b/.test(s))return 'HELP';
 if(/\b(create|start|new|build|plan)\b/.test(s)&&/\b(project|website|app|platform|system|campaign)\b/.test(s))return 'PLAN';
 if(/\b(risks?|blocked|blockers?|overdue|late|delays?|behind|attention|problems?|fix|recover|recovery|unblock|remediate|root cause)\b/.test(s))return 'RISKS';
 if(/\b(availability|available|capacity|replacement|coverage|replace|staffing|resource)\b/.test(s))return 'AVAILABILITY';
 if(/\b(decisions?|approvals?|proposals?|approve|reject)\b/.test(s))return 'DECISIONS';
 if(/\b(report|client update|management update)\b/.test(s))return 'REPORT';
 if(/\b(briefing|today|morning|priorities|focus|summary|daily)\b/.test(s))return 'BRIEFING';
 if(/\b(status|progress|projects?|tracking|track|complete|completed|tasks|deadline)\b/.test(s))return 'STATUS';
 return 'HELP';
}
