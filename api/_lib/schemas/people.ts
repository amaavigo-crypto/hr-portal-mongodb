/** HR business partner, lifecycle (joining and exit), performance, tasks, wellbeing and the Ask HR assistant. */
import { collection, defineSchema, oneOf, reqStr, tenant, Mixed } from './helpers.js';

export const people = {
  hrbpItems: collection(
    'HR Business Partner and talent-cycle records of many kinds (see HRBP_KINDS in ./hiring.ts): mapping, PIP, survey, recognition, OKR, probation, promotion ...',
    defineSchema({ id: String, ...tenant, kind: reqStr, createdAt: String, updatedAt: String }, [[{ companyId: 1, kind: 1 }]]),
    { pip: defineSchema({ status: oneOf(['DRAFT', 'ACTIVE', 'COMPLETED', 'EXTENDED', 'FAILED', 'CANCELLED']) }) },
  ),

  lifecycleSettings: collection('Joining / exit configuration per company. Document id = companyId.', defineSchema({ companyId: String, updatedAt: String })),
  lifecycleTasks: collection('Joining and exit checklist tasks assigned to employee / HR / manager / IT.', defineSchema({ id: String, ...tenant, uid: String, assigneeUid: String, status: String, kind: oneOf(['DOCUMENT', 'ASSET', 'BANK', 'POLICY', 'GENERAL']), createdAt: String }, [[{ companyId: 1, uid: 1 }], [{ companyId: 1, status: 1 }]])),
  lifecycleExits: collection('Resignation / exit requests and clearance.', defineSchema({ id: String, ...tenant, uid: reqStr, status: oneOf(['SUBMITTED', 'MANAGER_APPROVED', 'APPROVED', 'COMPLETED', 'REJECTED', 'WITHDRAWN']), createdAt: String })),
  lifecycleExitFiles: collection('Files attached to an exit.', defineSchema({ ...tenant, exitId: String, dataUrl: String })),
  lifecycleLetters: collection('Generated letters (offer, confirmation, relieving ...).', defineSchema({ ...tenant, uid: reqStr, createdAt: String }, [[{ companyId: 1, uid: 1 }]])),
  lifecycleBank: collection('Bank details collected at joining. Account numbers are never stored in plain form in logs.', defineSchema({ ...tenant, uid: String })),

  pmSettings: collection('Performance setup per company. Document id = companyId.', defineSchema({ companyId: String })),
  pmTemplates: collection('KRA / KPI templates per designation.', defineSchema({ ...tenant, designation: String })),
  pmPlans: collection('A person\'s performance plan (KPIs, weights, SOPs).', defineSchema({ ...tenant, uid: String, status: String })),
  pmEvidence: collection('Work recorded against a KPI (manual, CSV, sheet feed, or an approved task).', defineSchema({ ...tenant, uid: String, source: String })),
  pmCheckins: collection('Monthly check-ins.', defineSchema({ ...tenant, uid: String })),
  pmCycles: collection('Review cycles (quarter, half year or year).', defineSchema({ ...tenant, key: String })),
  pmReviews: collection('Quarter reviews with a frozen copy of the plan and weights.', defineSchema({ ...tenant, uid: String, status: String })),
  pmDevPlans: collection('Development / improvement / recognition plans drafted from a review.', defineSchema({ ...tenant, uid: String })),
  pmLog: collection('Audit trail and exceptions of the performance module.', defineSchema({ ...tenant, at: String })),
  pmProbation: collection('Probation reviews, only for companies without HR Business Partner.', defineSchema({ ...tenant, uid: String, status: String })),
  pmAnnual: collection('Saved year record of one person.', defineSchema({ ...tenant, uid: String, year: String })),
  pmItems: collection('Older single-collection performance records, kept for existing data.', defineSchema({ ...tenant })),

  perfIntelligenceSettings: collection('Optional intelligence mode for the current Performance module.', defineSchema({ companyId: String, mode: oneOf(['BASIC','AUTOMATED','INTELLIGENT']), updatedAt: String, updatedBy: String })),
  perfGoals: collection('Performance goals (individual / department / company): target, weight, key results, alignment to a parent goal.', defineSchema({ id: String, ...tenant, scope: oneOf(['INDIVIDUAL', 'DEPARTMENT', 'COMPANY']), ownerUid: String, timeframe: String, parentId: String, weight: Number, keyResults: [Mixed], createdAt: String }, [[{ companyId: 1, ownerUid: 1 }], [{ companyId: 1, timeframe: 1 }]])),
  perfCheckins: collection('Progress updates on a goal or one of its key results.', defineSchema({ id: String, ...tenant, goalId: String, value: Number, at: String }, [[{ companyId: 1, goalId: 1 }]])),
  perfFeedback: collection('Praise (public), private feedback, internal notes and feedback requests.', defineSchema({ id: String, ...tenant, kind: oneOf(['PRAISE', 'FEEDBACK', 'NOTE', 'REQUEST']), fromUid: String, toUid: String, aboutUid: String, at: String })),
  perfMeetings: collection('1:1 meetings between a manager and a report: agenda, shared notes, private notes per person, action items.', defineSchema({ id: String, ...tenant, managerUid: String, employeeUid: String, date: String, status: oneOf(['UPCOMING', 'DONE', 'CANCELLED']), agenda: [Mixed], actions: [Mixed] }, [[{ companyId: 1, employeeUid: 1 }]])),
  perfCycles: collection('Review cycles: reviewers, form sections and weights, competencies, questions, deadlines, increment rules.', defineSchema({ id: String, ...tenant, name: String, status: oneOf(['DRAFT', 'LAUNCHED', 'CALIBRATION', 'FINALISED', 'RELEASED']), createdAt: String })),
  perfReviews: collection('One review per employee per cycle: self, manager and peer input, score, calibration, increment.', defineSchema({ id: String, ...tenant, cycleId: String, uid: String, managerUid: String, stage: oneOf(['SELF', 'MANAGER', 'CALIBRATION', 'DONE']), peerUids: [String] }, [[{ companyId: 1, cycleId: 1 }], [{ companyId: 1, uid: 1 }]])),
  perfPips: collection('Performance improvement plans with tasks, check-ins and an approval chain.', defineSchema({ id: String, ...tenant, uid: String, status: oneOf(['PENDING', 'ACTIVE', 'EXTENDED', 'PASSED', 'FAILED', 'CANCELLED', 'REJECTED']), tasks: [Mixed], approvals: [Mixed] }, [[{ companyId: 1, uid: 1 }]])),

  bpRoles: collection('Business Partner roles (HRBP Default, Finance BP ...) and what each may do.', defineSchema({ id: String, ...tenant, name: String, perms: [String], system: Boolean })),
  bpScopes: collection('Business Partner scopes: rules on department / designation / location / business unit, with one partner each.', defineSchema({ id: String, ...tenant, roleId: String, bpUid: String, conditions: [Mixed] }, [[{ companyId: 1, roleId: 1 }]])),
  bpSettings: collection('Business Partner approval routing and email triggers per company. Document id = companyId.', defineSchema({ id: String, companyId: String, routes: Mixed, triggers: [Mixed] })),

  taskProjects: collection('Company-wide task projects.', defineSchema({ id: String, ...tenant, name: String })),
  taskItems: collection('Tasks: assignee, reviewer, status (TODO, IN_PROGRESS, IN_REVIEW, REWORK, DONE), checklist, attachments.', defineSchema({ id: String, ...tenant, status: oneOf(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'REWORK', 'DONE']), priority: oneOf(['URGENT', 'HIGH', 'NORMAL', 'LOW']), checklist: [Mixed] })),
  taskLog: collection('Comments and activity trail of tasks.', defineSchema({ ...tenant, taskId: String, at: String })),

  wbConsent: collection('Wellbeing games consent (or opt-out) per person.', defineSchema({ ...tenant, uid: String })),
  wbSessions: collection('Each game session; the server replays the seed and computes the score itself.', defineSchema({ ...tenant, uid: reqStr, game: String }, [[{ companyId: 1, uid: 1 }]])),
  wbDaily: collection('Per-person daily points and streaks.', defineSchema({ ...tenant, uid: String, date: String })),
  wbRoleProfiles: collection('Which skills matter for which job title.', defineSchema({ ...tenant })),
  wbSettings: collection('Wellbeing module settings. Document id = companyId.', defineSchema({ companyId: String })),
  wbAudit: collection('Audit of HR views of individual game results.', defineSchema({ ...tenant, at: String })),

  assistantLogs: collection('Ask HR questions and answers (for quality and cost review).', defineSchema({ ...tenant, uid: String, at: String })),
  agentProposals: collection('Actions Ask HR prepared for a person to confirm (approve/reject, apply leave): status, params, result. Server-only.', defineSchema({ ...tenant, uid: reqStr, action: String, status: oneOf(['PENDING', 'EXECUTING', 'DONE', 'FAILED', 'DISMISSED']) })),
  agentWatchLog: collection('Daily watcher summaries Ask HR sent to a person (one per person per day), shown in the Ask HR panel until dismissed. Server-only.', defineSchema({ ...tenant, uid: reqStr, date: String, seen: Boolean })),
  assistantUsage: collection('Ask HR usage counters per company and month.', defineSchema({ ...tenant })),
};
