/** Operational support signals, never employee ratings or employment recommendations. */
export type PerformanceMode = 'BASIC' | 'AUTOMATED' | 'INTELLIGENT';
export const performanceMode = (v: unknown): PerformanceMode => v === 'BASIC' || v === 'INTELLIGENT' ? v : 'AUTOMATED';
export interface GoalSignal { code: 'OVERDUE' | 'CHECK_IN' | 'DUE_SOON' | 'BLOCKED'; message: string; action: string }
export function goalSignals(g: { progress: number; status?: string; startDate?: string; endDate?: string; lastCheckinAt?: string; createdAt?: string }, today: string): GoalSignal[] {
  if (!Number.isFinite(g.progress) || g.progress >= 100 || (g.startDate && g.startDate > today)) return [];
  const days = (a: string, b: string) => (Date.parse(a.slice(0,10) + 'T00:00:00Z') - Date.parse(b.slice(0,10) + 'T00:00:00Z')) / 86400000;
  const out: GoalSignal[] = [];
  if (g.endDate && g.endDate < today) out.push({code:'OVERDUE',message:'Goal deadline has passed',action:'Confirm the remaining work, dependencies and whether the deadline needs review.'});
  else if (g.endDate && days(g.endDate,today) <= 7) out.push({code:'DUE_SOON',message:'Goal deadline is approaching',action:'Confirm the next milestone and any support needed.'});
  if (g.status === 'AT_RISK' || g.status === 'BEHIND') out.push({code:'BLOCKED',message:'Goal marked as needing attention',action:'Discuss documented blockers and resources with the goal owner.'});
  const last = g.lastCheckinAt || g.createdAt || g.startDate;
  if (last && days(today,last) >= 14) out.push({code:'CHECK_IN',message:'No recent progress update',action:'Ask for an updated check-in; missing data is not evidence of poor performance.'});
  return out;
}
export interface TaskEvidenceInput { id: string; assigneeUid?: string; status?: string; requiresReview?: boolean; reviewerUid?: string; reviewedAt?: string; reviewedBy?: string; completedAt?: string; title?: string }
export function isReviewedWork(t: TaskEvidenceInput, uid: string, from: string, to: string): boolean {
  const completed = String(t.completedAt || '').slice(0,10);
  return !!uid && t.assigneeUid === uid && t.status === 'DONE' && t.requiresReview === true && !!t.reviewerUid && t.reviewerUid !== uid && !!t.reviewedAt && !!t.reviewedBy && !!completed && completed >= from && completed <= to;
}
export const GOAL_TEMPLATES = {
  TECHNOLOGY: { title: 'Deliver accepted software milestones', description: 'Agree a list of deliverables and acceptance criteria; count only work accepted by the designated reviewer.', metric: 'NUMBER' },
  SALES: { title: 'Complete qualified customer opportunities', description: 'Agree qualification criteria and the CRM source before counting verified opportunities.', metric: 'NUMBER' },
  RECRUITMENT: { title: 'Complete agreed recruitment milestones', description: 'Define role-specific milestones and verify them against the recruitment records.', metric: 'NUMBER' },
  MARKETING: { title: 'Deliver approved campaign milestones', description: 'Agree the campaign scope and acceptance criteria; verify completed milestones.', metric: 'NUMBER' },
  SUPPORT: { title: 'Complete quality-reviewed support resolutions', description: 'Agree which resolved cases count and verify their quality using approved criteria.', metric: 'NUMBER' },
  LOGISTICS: { title: 'Complete verified shipment documentation', description: 'Agree the documentation requirements and count records accepted by the reviewer.', metric: 'NUMBER' },
  ACCOUNTING: { title: 'Complete approved reconciliations', description: 'Agree the accounts and reconciliation acceptance criteria; count only approved records.', metric: 'NUMBER' },
  AUTOMATION: { title: 'Deliver validated workflow integrations', description: 'Agree reliability and acceptance tests and count integrations that pass the agreed checks.', metric: 'NUMBER' },
  GENERAL: { title: 'Complete agreed deliverables', description: 'Agree the deliverables, evidence source and acceptance criteria with the manager.', metric: 'NUMBER' },
} as const;
export type GoalTemplate = keyof typeof GOAL_TEMPLATES;
