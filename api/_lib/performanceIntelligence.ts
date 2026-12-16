import { adminDb } from './firebaseAdmin.js';
import { hasFeature } from './access.js';
import { aiJson } from './openaiHelper.js';
import { canSeeTask, loadT, tList } from './taskCore.js';
import { list as pmList, type C, str } from './pmCore.js';
import { GOAL_TEMPLATES, isReviewedWork, performanceMode, type GoalTemplate, type PerformanceMode } from '../../shared/performanceIntelligence.js';

export async function readPerformanceMode(cid: string): Promise<PerformanceMode> {
  const d = await adminDb().collection('perfIntelligenceSettings').doc(cid).get();
  return performanceMode(d.data()?.mode);
}
export async function writePerformanceMode(c: C, mode: PerformanceMode) {
  await adminDb().collection('perfIntelligenceSettings').doc(c.cid).set({companyId:c.cid, mode, updatedBy:c.ctx.uid, updatedAt:new Date().toISOString()});
}

/** Only task records the caller could read in Tasks. No private notes, attachments, or employee scoring. */
export async function reviewedWork(c: C, uid: string, from: string, to: string) {
  if (!(await hasFeature(c.cid, 'tasks'))) return [];
  const tc = await loadT(c.ctx);
  const [tasks, boards, evidence] = await Promise.all([tList(c.cid, 'items', {assigneeUid:uid}), tList(c.cid, 'projects'), pmList(c.cid, 'evidence', {uid})]);
  const projects = new Map(boards.map(t => [t.id,t]));
  const byTask = new Map(evidence.filter(e => e.source === 'TASK' && e.taskId).map(e => [String(e.taskId),e]));
  return tasks.filter(t => isReviewedWork(t,uid,from,to) && canSeeTask(tc,t,projects))
    .map(t => ({id:t.id,title:str(t.title,200),at:String(t.completedAt),reviewedBy:str(t.reviewedBy,100),kpiName:str(byTask.get(t.id)?.kpiName,100),verification:byTask.get(t.id)?.status === 'VERIFIED' ? 'KPI_VERIFIED' : 'TASK_REVIEWED'}))
    .sort((a,b)=>b.at.localeCompare(a.at)).slice(0,100);
}

/** Generic role templates only; never send employee identifiers or performance records to the model. */
export async function draftGoal(c: C, profile: GoalTemplate, useAi: boolean) {
  const fallback = GOAL_TEMPLATES[profile];
  if (!useAi) return {draft:fallback,source:'template'};
  const response = await aiJson({cid:c.cid,feature:'performance-goal-template',system:'Draft one generic, measurable work objective for a role category. Return JSON with title and description. No numeric target, rating, personal attributes, employee assessment, pay, promotion or discipline recommendations. Include a verifiable acceptance criterion. Do not invent facts.',user:JSON.stringify({profile,example:fallback}),cacheKey:'v1:'+profile,maxTokens:250,timeoutMs:12000});
  const title=str(response.data?.title,160),description=str(response.data?.description,1000);
  return title && description ? {draft:{title,description,metric:'NUMBER'},source:'ai'} : {draft:fallback,source:'template'};
}
