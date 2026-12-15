/**
 * Works out each candidate's stage from everything recorded about them (see shared/hiringStage.ts).
 * One read per kind of record, so it is cheap to call for a whole board.
 */
import { adminDb } from './firebaseAdmin.js';
import { listItems } from './pipelineApi.js';
import { deriveStage, type StageIndex } from '../../shared/hiringStage.js';

const db = () => adminDb();

export interface StageInfo { stage: StageIndex | null; runStatus: string; offerStatus: string }

export async function stagesFor(cid: string, apps: { id: string; status: string }[]): Promise<Map<string, StageInfo>> {
  const [screening, assessments, interviews, offers, runs, onb] = await Promise.all([
    listItems(cid, 'screening'), listItems(cid, 'assessment'), listItems(cid, 'interview'), listItems(cid, 'offer'), listItems(cid, 'flowRun'),
    db().collection('onboardings').where('companyId', '==', cid).get().then((s: any) => s.docs.map((d: any) => d.data())).catch(() => [] as any[]),
  ]);
  const ids = (list: any[]) => new Set(list.map((x) => String(x.applicationId || '')));
  const screened = ids(screening);
  const tested = ids(assessments);
  const interviewed = ids(interviews.filter((i: any) => i.status !== 'CANCELLED'));
  const joining = ids(onb.filter((o: any) => !['HR_STOPPED', 'REJECTED'].includes(String(o.status || ''))));
  const offerOf = new Map<string, string>();
  for (const o of [...offers].sort((a: any, b: any) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))) offerOf.set(String((o as any).applicationId || ''), String((o as any).status || ''));
  const runOf = new Map<string, string>(runs.map((r: any) => [String(r.applicationId || ''), String(r.status || '')]));
  const out = new Map<string, StageInfo>();
  for (const a of apps) {
    const offerStatus = offerOf.get(a.id) || '';
    const runStatus = runOf.get(a.id) || '';
    out.set(a.id, {
      stage: deriveStage({ status: a.status, screened: screened.has(a.id), tested: tested.has(a.id), interviewed: interviewed.has(a.id), offerStatus, joining: joining.has(a.id), runStatus }),
      runStatus, offerStatus,
    });
  }
  return out;
}
