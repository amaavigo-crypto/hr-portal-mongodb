/** "Meet link automation": who picks an interview time, and the rules for slots a candidate can choose from. Pure (browser + API). */
export type Scheduling = 'hr' | 'candidate' | 'ask';
export const schedulingOf = (s: Record<string, any> | undefined): Scheduling => (s?.scheduling === 'candidate' || s?.scheduling === 'ask' ? s.scheduling : 'hr');

/** Free time kept between two interviews that share the saved default meeting link. */
export const SHARED_ROOM_GAP_MINUTES = 15;
export const DEFAULT_BOOKING_DAYS = 3;
export const MAX_BOOKING_DAYS = 14;
export const MAX_SLOTS = 40;
/** A candidate cannot pick a time that starts sooner than this. */
export const MIN_NOTICE_MINUTES = 60;
export const MAX_SLOT_DAYS_AHEAD = 90;

export const bookingDays = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_BOOKING_DAYS, Math.round(n)) : DEFAULT_BOOKING_DAYS;
};

/** Valid, future, unique slot start times in order. Anything else is dropped. */
export function cleanSlots(raw: unknown, nowMs: number): string[] {
  const out = new Set<string>();
  for (const v of Array.isArray(raw) ? raw.slice(0, 200) : []) {
    const t = Date.parse(String(v));
    if (Number.isFinite(t) && t > nowMs && t < nowMs + MAX_SLOT_DAYS_AHEAD * 86_400_000) out.add(new Date(t).toISOString());
  }
  return [...out].sort().slice(0, MAX_SLOTS);
}

export interface Busy { startIso: string; durationMinutes: number }

/** The slots that are still far enough ahead and do not clash with anything the interviewers already have. */
export function freeSlots(slots: string[], minutes: number, busy: Busy[], nowMs: number): string[] {
  return slots.filter((s) => {
    const a = Date.parse(s);
    if (a < nowMs + MIN_NOTICE_MINUTES * 60_000) return false;
    return !busy.some((b) => { const c = Date.parse(b.startIso); return a < c + b.durationMinutes * 60_000 && c < a + minutes * 60_000; });
  });
}

export const roundKey = (s: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
