/**
 * Performance tool pack for the Ask HR agent. Registry, rules and summaries: shared/performanceAgentTools.ts.
 *
 * Read only. Every tool calls the same Performance routes the screens use (`/api/pm/perf-*`), with the signed-in person's own login,
 * so who-sees-what (an employee's own shared review, a manager's own reports, HR and approvers) is decided by that route.
 * Summaries drop ratings and scores on purpose. There is no tool that submits, approves, publishes or changes anything.
 */
import { give, istDay, route, str, type Run } from './agentKit.js';
import {
  PERFORMANCE_AGENT_TOOLS, canRunPerformance, explainPerformance, mayUsePerformanceTool, summarizeAttention, summarizeCycles, summarizeMine,
  summarizeTeam, summarizeTodo,
} from '../../shared/performanceAgentTools.js';

/** Returns the tool result for a Performance tool, or null when `name` is not one of them. */
export async function runPerformanceAgentTool(r: Run, name: string, args: any): Promise<string | null> {
  const def = PERFORMANCE_AGENT_TOOLS.find((t) => t.name === name);
  if (!def) return null;
  if (!mayUsePerformanceTool(r.ctx, def)) return give(r, name, null, { error: 'Not available for your role.' });
  const show = (label: string, j: any, shaped: any) => (j.error ? give(r, name, null, j) : give(r, name, { kind: 'data', label }, shaped));
  switch (name) {
    case 'get_my_performance_todo': { const j = await route(r, 'pm', 'GET', 'perf-home'); return show('Your Performance to-do', j, summarizeTodo(j)); }
    case 'get_my_performance': {
      const [h, v] = await Promise.all([route(r, 'pm', 'GET', 'perf-home'), route(r, 'pm', 'GET', 'perf-reviews')]);
      return h.error ? give(r, name, null, h) : show('Your Performance', v.error ? { reviews: [] } : v, summarizeMine(h, v.error ? {} : v));
    }
    case 'explain_performance': return give(r, name, { kind: 'data', label: 'How Performance works' }, explainPerformance(canRunPerformance(r.ctx)));
    case 'get_my_team_performance': {
      const [v, g] = await Promise.all([route(r, 'pm', 'GET', 'perf-reviews'), route(r, 'pm', 'GET', 'perf-goals', undefined, { scope: 'team' })]);
      return v.error ? give(r, name, null, v) : show('Your team in Performance', v, summarizeTeam(v, g.error ? {} : g));
    }
    case 'get_review_cycles': { const j = await route(r, 'pm', 'GET', 'perf-cycles'); return show('Review cycles', j, summarizeCycles(j)); }
    case 'get_reviews_needing_attention': {
      const want = str(args?.cycle, 40).toLowerCase();
      const cy = await route(r, 'pm', 'GET', 'perf-cycles');
      if (cy.error) return give(r, name, null, cy);
      const open = (Array.isArray(cy.cycles) ? cy.cycles : []).filter((c: any) => ['LAUNCHED', 'CALIBRATION', 'FINALISED', 'RELEASED'].includes(c.status) && (!want || String(c.name || '').toLowerCase().includes(want))).slice(0, 4);
      const items: any[] = [];
      for (const c of open) { const j = await route(r, 'pm', 'GET', 'perf-reviews', undefined, { cycleId: c.id }); if (!j.error) items.push(...(j.all || [])); }
      return show('Reviews needing attention', {}, summarizeAttention({ items }, istDay()));
    }
    default: return null;
  }
}
