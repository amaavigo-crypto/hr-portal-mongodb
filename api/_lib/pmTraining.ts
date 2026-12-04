/**
 * SOP training: when an SOP asks for training, the person gets one task per SOP version.
 * Their manager reviews it, which is the manager's verification. The task id is fixed, so it is never created twice.
 */
import { addDays } from '../../shared/pmEngine.js';
import { adminDb } from './firebaseAdmin.js';
import { audit, nameOf, today, type C, type Doc } from './pmCore.js';

export async function assignSopTraining(c: C, plan: Doc): Promise<number> {
  let created = 0;
  for (const x of (plan.sops || []).filter((y: any) => y.trainingRequired && y.versionId)) {
    const id = `pmsop_${c.cid}_${plan.uid}_${x.documentId}_${x.versionId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 150);
    const ref = adminDb().collection('taskItems').doc(id);
    if ((await ref.get()).exists) continue;
    const reviewer = plan.managerUid || '';
    const now = new Date().toISOString();
    await ref.set({
      id, companyId: c.cid, title: `SOP training: ${x.title}`.slice(0, 200), description: `Complete the training for ${x.title} (version ${x.versionNumber || '-'}). Open Performance → Me to read the SOP.`,
      priority: 'NORMAL', status: 'TODO', startDate: today(), dueDate: addDays(today(), 14), tags: ['SOP training'], checklist: [], attachments: [], watchers: [], reminded: {},
      assigneeUid: plan.uid, assigneeName: plan.name, creatorUid: reviewer || plan.uid, creatorName: 'Performance', projectId: '', kpi: null,
      requiresReview: !!reviewer, reviewerUid: reviewer, reviewerName: nameOf(c, reviewer), order: Date.now(), completedAt: '', createdAt: now, updatedAt: now,
    });
    await audit(c, plan.id, 'SOP_TRAINING_ASSIGNED', `${x.title} v${x.versionNumber}`, plan.uid);
    created++;
  }
  return created;
}
