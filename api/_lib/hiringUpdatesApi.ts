/**
 * A signed-in person's own hiring updates, shown under the bell (reached as /api/recruitment/hupdates-<action>):
 *   hupdates-list, hupdates-read
 * They are stored with the other in-app messages (leaveNotifications) and told apart by a link starting "hiring".
 */
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant } from './authContext.js';
import type { PipeRequest } from './pipelineApi.js';

type Res = { status: number; json: any };

export async function routeHiringUpdates(r: PipeRequest): Promise<Res | null> {
  if (r.action !== 'hupdates-list' && r.action !== 'hupdates-read') return null;
  try {
    if (r.method !== (r.action === 'hupdates-list' ? 'GET' : 'POST')) return { status: 405, json: { success: false, error: 'Method not allowed.' } };
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return { status: 200, json: { success: true, items: [], unread: 0 } };
    // Only ever this person's own messages in their own company.
    const snap = await adminDb().collection('leaveNotifications').where('companyId', '==', ctx.companyId).where('uid', '==', ctx.uid).get();
    const mine = snap.docs.map((d: any) => ({ ref: d.ref, n: d.data() as any })).filter((x) => String(x.n.link || '').startsWith('hiring'));
    if (r.action === 'hupdates-read') {
      const ids: string[] = Array.isArray(r.body?.ids) ? r.body.ids.slice(0, 100).map(String) : [];
      for (const x of mine) if (!x.n.read && (r.body?.all === true || ids.includes(x.n.id))) await x.ref.update({ read: true });
      return { status: 200, json: { success: true } };
    }
    const items = mine.map((x) => x.n).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { status: 200, json: { success: true, items: items.slice(0, 20).map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, read: !!n.read, createdAt: n.createdAt })), unread: items.filter((n) => !n.read).length } };
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[HiringUpdates] error:', err);
    return { status: 500, json: { success: false, error: 'Updates could not be loaded.' } };
  }
}
