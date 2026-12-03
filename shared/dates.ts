/** Small text and calendar-day helpers shared by the server and the browser. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const cleanText = (v: unknown, max = 200): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const dayWord = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
/** Today's date in India (YYYY-MM-DD). */
export const istDay = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
