/**
 * Back-to-back interview start times for one or more days, e.g. 13:00 to 16:00 in 60-minute blocks gives 13:00, 14:00, 15:00.
 * Times are read in the viewer's own time zone (the browser's), like the single "Add time" box. Past times are left out.
 */
export function generateSlots(opts: { dates: string[]; from: string; to: string; minutes: number; gap?: number; now?: number }): string[] {
  const step = Math.round(opts.minutes);
  const gap = Math.max(0, Math.round(opts.gap || 0));
  if (!(step >= 10 && step <= 480)) return [];
  const hm = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
  const a = hm(opts.from); const b = hm(opts.to);
  if (a === null || b === null || b <= a) return [];
  const now = opts.now ?? Date.now();
  const out: string[] = [];
  for (const date of opts.dates) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
    if (!d) continue;
    for (let t = a; t + step <= b; t += step + gap) {
      const at = new Date(+d[1], +d[2] - 1, +d[3], Math.floor(t / 60), t % 60).getTime();
      if (Number.isFinite(at) && at > now) out.push(new Date(at).toISOString());
      if (out.length >= 200) break;
    }
  }
  return [...new Set(out)].sort();
}
