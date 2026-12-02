/**
 * The company's saved default meeting link, a stand-in until Google (or Teams) is set up (reached as /api/recruitment/meetlink-*):
 *   meetlink-get    the saved link, and whether links are made automatically instead (hiring managers and Company Admins)
 *   meetlink-save   Company Admin only; an empty link removes it
 * A video interview uses it only when no link was typed and neither Google nor Teams is set up. Because everyone shares one room,
 * interviews that use it must be kept apart.
 */
import { adminDb } from './firebaseAdmin.js';
import { authErrorResponse, requireActiveTenant } from './authContext.js';
import { MANAGE_PERMS, listItems, putItem, whoIs, type PipeRequest } from './pipelineApi.js';
import { googleStatus } from './googleCalendar.js';
import { teamsOn } from './integrations.js';
import { SHARED_ROOM_GAP_MINUTES, type Busy } from '../../shared/booking.js';

type Res = { status: number; json: any };
const docId = (cid: string) => `meetdefault_${cid}`;

export interface MeetSetup {
  /** The saved default link, or '' */
  link: string;
  /** Set when links are made by themselves, so the saved link is not filled in. A broken Google connection still counts. */
  automatic: '' | 'google' | 'teams';
}

export async function meetSetup(cid: string): Promise<MeetSetup> {
  const s = await adminDb().collection('hiringItems').doc(docId(cid)).get();
  const d = s.exists ? (s.data() as any) : null;
  const g = await googleStatus(cid);
  return { link: d && d.companyId === cid ? String(d.link || '') : '', automatic: g.connected || g.needsReconnect ? 'google' : teamsOn() ? 'teams' : '' };
}

/** The times the shared room is taken, each widened by the gap on both sides. */
export async function roomBusy(cid: string, link: string, ignoreId = ''): Promise<(Busy & { candidateName: string; at: string })[]> {
  return (await listItems(cid, 'interview'))
    .filter((i) => i.status === 'SCHEDULED' && i.id !== ignoreId && i.mode === 'Video' && i.location === link)
    .map((i) => ({ startIso: new Date(Date.parse(i.startIso) - SHARED_ROOM_GAP_MINUTES * 60_000).toISOString(), durationMinutes: i.durationMinutes + 2 * SHARED_ROOM_GAP_MINUTES, candidateName: i.candidateName, at: i.startIso }));
}

export async function roomClashes(cid: string, link: string, startIso: string, minutes: number, ignoreId = ''): Promise<{ candidateName: string; at: string }[]> {
  const a = Date.parse(startIso);
  return (await roomBusy(cid, link, ignoreId))
    .filter((b) => a < Date.parse(b.startIso) + b.durationMinutes * 60_000 && Date.parse(b.startIso) < a + minutes * 60_000)
    .map((b) => ({ candidateName: b.candidateName, at: b.at }));
}

/** A tidy https address, or null. */
export function cleanMeetingLink(v: unknown): string | null {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw || raw.length > 300 || /[\s<>"'\\]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? raw : null;
  } catch { return null; }
}

export async function routeMeetLink(r: PipeRequest): Promise<Res | null> {
  if (r.action !== 'meetlink-get' && r.action !== 'meetlink-save') return null;
  const fail = (status: number, error: string): Res => ({ status, json: { success: false, error } });
  try {
    if (r.method !== (r.action === 'meetlink-get' ? 'GET' : 'POST')) return fail(405, 'Method not allowed.');
    const ctx = await requireActiveTenant(r.headers);
    if (!ctx.companyId) return fail(403, 'Open this as a company user.');
    const cid = ctx.companyId;
    if (r.action === 'meetlink-get') {
      if (!ctx.isCompanyAdmin && !MANAGE_PERMS.some((p) => ctx.perms.includes(p))) return fail(403, 'Only the people who manage hiring can see this.');
      return { status: 200, json: { success: true, ...(await meetSetup(cid)), canEdit: ctx.isCompanyAdmin, gapMinutes: SHARED_ROOM_GAP_MINUTES } };
    }
    // Every candidate booked this way is sent to this address, so only a Company Admin may set it.
    if (!ctx.isCompanyAdmin) return fail(403, 'Only a Company Admin can change the default meeting link.');
    const given = typeof r.body?.link === 'string' ? r.body.link.trim() : null;
    if (given === null) return fail(400, 'Send the link, or an empty value to remove it.');
    const link = given === '' ? '' : cleanMeetingLink(given);
    if (link === null) return fail(400, 'Paste a full meeting link that starts with https://');
    await putItem({ id: docId(cid), companyId: cid, kind: 'meetDefault', link, updatedBy: await whoIs(ctx), updatedAt: new Date().toISOString() });
    return { status: 200, json: { success: true, ...(await meetSetup(cid)), canEdit: true, gapMinutes: SHARED_ROOM_GAP_MINUTES } };
  } catch (err: any) {
    const known = authErrorResponse(err);
    if (known) return known;
    console.error('[MeetLink] error:', err);
    return fail(500, 'The meeting link request failed.');
  }
}
