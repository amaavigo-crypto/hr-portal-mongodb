/**
 * What is waiting for one person in Document Version Control: policies to acknowledge, versions to review and versions
 * sent back. Pure code, used by the dashboard and the notification bell.
 */
import { canReviewDocuments, summarizeHealth, summarizeReviewQueue, type DocMaster, type DocVersion } from './documentAgentTools.js';
import { hasPerm } from './permissions.js';

export type DocTarget = 'employee' | 'creator' | 'reviewer' | 'compliance';
export interface AttentionItem { id: string; title: string; detail?: string; waitingDays?: number; urgent?: boolean; target: DocTarget }
export interface AttentionGroup { key: 'ack' | 'review' | 'revise' | 'due'; label: string; items: AttentionItem[] }

export interface PendingPolicy { documentId: string; title: string; versionNumber: string }
export interface AttentionInput {
  today: string;
  who: { uid: string; perms?: string[] | null; isCompanyAdmin?: boolean };
  pending: PendingPolicy[];
  versions: DocVersion[];
  documents: DocMaster[];
}

export function documentAttention({ today, who, pending, versions, documents }: AttentionInput): AttentionGroup[] {
  const groups: AttentionGroup[] = [];
  const add = (key: AttentionGroup['key'], label: string, items: AttentionItem[]) => { if (items.length) groups.push({ key, label, items }); };

  add('ack', 'Policies to acknowledge', pending.map((p) => ({ id: `ack:${p.documentId}:${p.versionNumber}`, title: `Acknowledge ${p.title}`, detail: `Version ${p.versionNumber}`, target: 'employee' as const })));

  if (canReviewDocuments(who)) {
    const queue = summarizeReviewQueue(versions, today, who, 100);
    const decides = !!who.isCompanyAdmin || hasPerm(who.perms, 'doc.review');
    if (decides) {
      add('review', 'Waiting for review', queue.items.map((v) => ({ id: `review:${v.documentCode}:${v.version}`, title: `Review ${v.document} v${v.version}`, detail: v.createdBy ? `From ${v.createdBy}` : undefined, waitingDays: v.createdDaysAgo ?? undefined, target: 'reviewer' as const })));
    }
    if (who.isCompanyAdmin || hasPerm(who.perms, 'doc.create')) {
      add('revise', 'Sent back for changes', queue.sentBack.map((v) => ({ id: `revise:${v.documentCode}:${v.version}`, title: `Revise ${v.document} v${v.version}`, waitingDays: v.createdDaysAgo ?? undefined, target: 'creator' as const })));
    }
    const masters = new Map(documents.map((d) => [d.id, d]));
    const published = versions.filter((v) => v.status === 'PUBLISHED').map((v) => ({ v, m: masters.get(String(v.documentMasterId)) }));
    const health = summarizeHealth(published, today, 100);
    add('due', 'Due for review', [...health.reviewOverdueList, ...health.reviewDueSoonList].map((d) => ({
      id: `due:${d.documentCode}:${d.version}`, title: `Re-review ${d.document} v${d.version}`,
      detail: d.days < 0 ? `Review date passed on ${d.date}` : `Due ${d.date}`, urgent: d.days < 0, target: decides && !hasPerm(who.perms, 'doc.create') ? 'reviewer' as const : 'creator' as const,
    })));
  }
  return groups;
}

export const attentionCount = (groups: AttentionGroup[]) => groups.reduce((n, g) => n + g.items.length, 0);
