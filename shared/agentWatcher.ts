/**
 * The daily watcher: who gets nudged about what. Pure code (no database, no network, no AI), so it is tested on its own
 * (tests/agentWatcher.test.ts). api/_lib/agentWatcher.ts feeds it the records and delivers what it returns.
 *
 *   HR         versions waiting for review 3+ days, policies due for review, low acknowledgement a week after publishing
 *   Everyone   policies they have had to acknowledge for a week or more
 *
 * One digest per person. People with nothing to look at get nothing.
 */
import { dayWord } from './dates.js';
import { type DocumentWatch } from './documentAgentTools.js';

export const WATCH_MAX_LINES = 6;

export interface WatchInput {
  today: string;
  people: { uid: string; name: string; email: string }[];
  hrUids: string[];
  documents?: DocumentWatch | undefined;
}

export interface DigestSection { heading: string; lines: string[] }
export interface Digest { uid: string; name: string; email: string; sections: DigestSection[]; count: number; title: string; short: string }

const cap = (lines: string[], max = WATCH_MAX_LINES) => (lines.length > max ? [...lines.slice(0, max), `and ${lines.length - max} more`] : lines);
const cut = (s: string, n: number) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function buildDigests(inp: WatchInput): Digest[] {
  const hr = new Set(inp.hrUids);
  const sections = new Map<string, DigestSection[]>();
  const add = (uid: string, s: DigestSection) => { if (uid && s.lines.length) sections.set(uid, [...(sections.get(uid) || []), s]); };

  // Documents: HR sees the pipeline; each person sees their own pending acknowledgements.
  const dw = inp.documents;
  if (dw) {
    for (const uid of hr) {
      add(uid, { heading: `Document ${plural(dw.reviewWaiting.length, 'version', 'versions')} waiting for review (${dw.reviewWaiting.length})`, lines: cap(dw.reviewWaiting.map((d) => `${d.document} v${d.version}, created ${dayWord(d.days)} ago`)) });
      add(uid, { heading: `${plural(dw.reviewDue.length, 'Policy', 'Policies')} due for review (${dw.reviewDue.length})`, lines: cap(dw.reviewDue.map((d) => `${d.document} v${d.version}: ${d.days < 0 ? `overdue by ${dayWord(-d.days)}` : d.days === 0 ? 'due today' : `due in ${dayWord(d.days)}`}`)) });
      add(uid, { heading: `Low acknowledgement (${dw.lowAcknowledged.length})`, lines: cap(dw.lowAcknowledged.map((d) => `${d.document} v${d.version}: ${d.percent}% acknowledged, ${d.pending} pending`)) });
    }
    const mine = new Map<string, typeof dw.pendingAcks>();
    for (const a of dw.pendingAcks) mine.set(a.uid, [...(mine.get(a.uid) || []), a]);
    for (const [uid, list] of mine) add(uid, { heading: `${plural(list.length, 'Policy', 'Policies')} to acknowledge (${list.length})`, lines: cap(list.map((a) => `${a.document} v${a.version}, waiting ${dayWord(a.days)}`)) });
  }
  const out: Digest[] = [];
  const known = new Map(inp.people.map((p) => [p.uid, p]));
  for (const [uid, list] of sections) {
    const p = known.get(uid);
    if (!p) continue; // inactive or unknown people are not messaged
    const count = list.reduce((n, s) => n + Number((/\((\d+)\)$/.exec(s.heading) || [])[1] || 0), 0);
    out.push({
      uid, name: p.name, email: p.email, sections: list, count,
      title: `Ask HR: ${count} ${plural(count, 'thing needs', 'things need')} your attention`,
      short: cut(list.map((s) => s.heading).join('. '), 380),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The email text. Plain, short, and says where to act. */
export function emailBody(d: Digest, company: string, link = ''): string {
  return [
    `Good morning ${d.name.split(' ')[0] || ''}`.trim() + ',',
    '',
    `Here is what is waiting at ${company} today:`,
    ...d.sections.flatMap((s) => ['', s.heading, ...s.lines.map((l) => `- ${l}`)]),
    '',
    `Open the portal and ask Ask HR to help with any of these.${link ? ` ${link}` : ''}`,
  ].join('\n');
}
