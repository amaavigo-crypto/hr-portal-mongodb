/**
 * Performance Management: the pieces around the review cycle.
 * Shared behaviours between the organisations of one account, Document Governance registration, the saved year record,
 * and probation reviews for companies that do not use HR Business Partner.
 */
import { calculateSha256 } from '../../shared/documentContentHash.js';
import { hasPerm } from '../../shared/permissions.js';
import { addDays, DEFAULT_SCALE, groupOf, isDate, type Competency } from '../../shared/pmEngine.js';
import { hasFeature } from './access.js';
import { loadProfiles } from './leaveCore.js';
import { approvedTemplate } from './pmSetup.js';
import {
  active, audit, bad, db, denied, frameworkOf, get, hrUids, list, managerOf, nameOf, notFound, nowIso, ok, put, settingsOf, str, tell, today,
  type C, type Doc, type Result, type Route,
} from './pmCore.js';

const SHARED = ['PUBLISHED', 'ACKNOWLEDGED', 'DISPUTED', 'RESOLVED'];
const FINAL = ['PUBLISHED', 'ACKNOWLEDGED', 'RESOLVED'];

// ------------------------------------------------------------------ shared behaviours (organisations of the same account)

/** The approved behaviour lists of the sister organisations. Only definitions: no people, ratings or goals cross over. */
async function sharedBehaviours(c: C): Promise<Result> {
  const me = await db().collection('companies').doc(c.cid).get();
  const accountId = String((me.data() as any)?.accountId || '');
  if (!accountId) return ok({ organisations: [] });
  const snap = await db().collection('companies').where('accountId', '==', accountId).get();
  const organisations: { id: string; name: string; competencies: Competency[] }[] = [];
  for (const d of snap.docs) {
    const x = d.data() as any; const id = String(x.id || d.id);
    if (id === c.cid || x.status !== 'ACTIVE') continue;
    const s = await settingsOf(id);
    if (s.active) organisations.push({ id, name: String(x.name || id), competencies: s.active.competencies });
  }
  return ok({ organisations });
}

// ------------------------------------------------------------------ Document Governance

const GOVERNED = {
  competency: { code: 'HR-PM-DOC-001', title: 'Performance Competency Framework', category: 'Policy' },
  kpi: { code: 'HR-PM-DOC-002', title: 'KRA and KPI Sheet', category: 'Template' },
} as const;
type Kind = keyof typeof GOVERNED;
const cell = (v: unknown) => String(v ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

/** The controlled copy is built only from what an approver already approved, and holds no personal data. */
async function contentFor(c: C, kind: Kind): Promise<string | null> {
  const s = await settingsOf(c.cid);
  if (!s.active) return null;
  const fw = frameworkOf(s);
  const head = [`# ${GOVERNED[kind].title}`, ''];
  if (kind === 'competency') {
    const scale = fw.scale || DEFAULT_SCALE;
    return [...head,
      `Framework version ${fw.version}, in force from ${fw.effectiveFrom}.`, '',
      '## Weights', `Results ${fw.weights.results}, Behaviour ${fw.weights.behaviour}, SOP compliance ${fw.weights.sop}.`,
      ...fw.roleGroups.map((g) => `${g.name} (${g.designations.join(', ')}): Results ${g.weights.results}, Behaviour ${g.weights.behaviour}, SOP ${g.weights.sop}.`), '',
      '## Rating scale', ...scale.words.map((w, i) => `${i + 1}. ${w}: ${scale.help[i]}`), '',
      '## Behaviours', '| Group | Behaviour | Standard | Weight | Expected level |', '|---|---|---|---|---|',
      ...fw.competencies.map((x) => `| ${cell(groupOf(x))} | ${cell(x.name)} | ${cell(x.standard)} | ${x.weight || 1} | ${x.expected || 3} |`),
    ].join('\n');
  }
  const templates = (await list(c.cid, 'templates')).map((t) => approvedTemplate(t)).filter(Boolean) as Doc[];
  if (!templates.length) return null;
  return [...head, ...templates.sort((a, b) => String(a.designation).localeCompare(String(b.designation))).flatMap((t) => [
    `## ${cell(t.designation)} (version ${t.version || 1})`, '| Responsibility area | KPI | How measured | Weight |', '|---|---|---|---|',
    ...(t.kpis || []).map((k: any) => `| ${cell(k.kra)} | ${cell(k.kpi)} | ${cell(k.measure)} | ${k.weight} |`), '',
  ])].join('\n');
}

const num = (v: string) => { const [a, b] = String(v || '1.0').split('.').map(Number); return (a || 0) * 1000 + (b || 0); };
async function versionsOf(cid: string, masterId: string): Promise<any[]> {
  const snap = await db().collection('versions').where('companyId', '==', cid).where('documentMasterId', '==', masterId).get();
  return snap.docs.map((d: any) => d.data()).sort((a: any, b: any) => num(b.versionNumber) - num(a.versionNumber));
}

async function governStatus(c: C): Promise<Result> {
  if (!(await hasFeature(c.cid, 'documents'))) return ok({ available: false, canRegister: false, items: [] });
  const items = [];
  for (const [kind, g] of Object.entries(GOVERNED)) {
    const id = `${c.cid}__${g.code}`;
    const latest = (await versionsOf(c.cid, id))[0];
    const content = await contentFor(c, kind as Kind);
    items.push({
      kind, code: g.code, title: g.title, ready: content !== null, version: latest?.versionNumber || '', status: latest?.status || '',
      changed: content !== null && !!latest && latest.contentHash !== calculateSha256(content),
    });
  }
  return ok({ available: true, canRegister: c.ctx.isCompanyAdmin || hasPerm(c.ctx.perms, 'doc.create'), items });
}

async function governRegister(c: C, b: any): Promise<Result> {
  if (!(await hasFeature(c.cid, 'documents'))) return denied('Document Governance is not part of your company\'s plan.');
  if (!(c.ctx.isCompanyAdmin || hasPerm(c.ctx.perms, 'doc.create'))) return denied('You need the permission to create documents.');
  const kind = str(b.kind, 20) as Kind; const g = GOVERNED[kind];
  if (!g) return bad('Pick which document.');
  const effective = str(b.effective, 10) || today(); const reviewDue = str(b.reviewDue, 10) || addDays(effective, 365);
  if (!isDate(effective) || !isDate(reviewDue) || reviewDue < effective) return bad('Set an effective date and a review date after it.');
  const content = await contentFor(c, kind);
  if (content === null) return bad(kind === 'kpi' ? 'Turn Performance on and approve at least one goal template first.' : 'Turn Performance on first.');
  const id = `${c.cid}__${g.code}`; const hash = calculateSha256(content); const now = nowIso();
  const versions = await versionsOf(c.cid, id);
  if (versions.some((v) => v.status === 'IN_REVIEW')) return bad('A version is already waiting for review in Document Governance.');
  const latest = versions[0];
  if (latest && latest.contentHash === hash && latest.status !== 'REVISION_REQUIRED') return bad('Nothing has changed since the last version.');
  const [major, minor] = String(latest?.versionNumber || '').split('.').map(Number);
  const number = latest ? `${major || 1}.${(minor || 0) + 1}` : '1.0';
  const versionId = `${id}__${number.replace('.', '_')}`;
  const fileName = `${g.code}_v${number}.md`; const storagePath = `/HR Documents/${g.category}/${g.code}/v${number}/`;
  const meta = { companyId: c.cid, documentId: g.code, createdAt: now, createdById: c.ctx.uid, createdByName: c.who };
  for (const v of versions.filter((x) => x.status === 'REVISION_REQUIRED')) await db().collection('versions').doc(v.id).set({ ...v, status: 'SUPERSEDED' });
  await db().collection('versions').doc(versionId).set({
    ...meta, id: versionId, documentMasterId: id, documentTitle: g.title, versionNumber: number, versionType: latest ? 'MINOR' : 'INITIAL', status: 'IN_REVIEW',
    effectiveFrom: effective, reviewDueDate: reviewDue, fileName, mimeType: 'text/markdown', rawContent: content, fileSize: Buffer.byteLength(content),
    storagePath, storageKey: storagePath + fileName, fileUrl: `data:text/markdown;base64,${Buffer.from(content).toString('base64')}`, contentHash: hash,
    changeSummary: latest ? 'Updated from the approved Performance settings' : 'Registered from the approved Performance settings', locked: false,
  });
  const master = await db().collection('documents').doc(id).get();
  const company = String(((await db().collection('companies').doc(c.cid).get()).data() as any)?.name || '');
  await db().collection('documents').doc(id).set(master.exists ? { ...(master.data() as any), currentStatus: 'IN_REVIEW', updatedAt: now } : {
    ...meta, id, companyName: company, title: g.title, category: g.category, processOwnerId: c.ctx.uid, processOwnerName: c.who, documentOwnerId: c.ctx.uid, documentOwnerName: c.who,
    confidentiality: 'Internal Company', acknowledgementRequired: false, currentStatus: 'IN_REVIEW', active: true, description: 'Controlled copy of the Performance settings', updatedAt: now, departmentId: '', departmentName: 'Human Resources',
  });
  await db().collection('auditLogs').doc(`${versionId}__submitted`).set({ companyId: c.cid, performedById: c.ctx.uid, performedByName: c.who, performedAt: now, action: 'SUBMITTED_FOR_REVIEW', documentMasterId: id, documentId: g.code, documentVersionId: versionId, versionNumber: number, reason: 'Registered from Performance setup' });
  await audit(c, `settings_${c.cid}`, 'GOVERNANCE_REGISTERED', `${g.title} v${number} sent for document review`);
  return ok({ message: `${g.title} v${number} sent to Document Governance for review.` });
}

// ------------------------------------------------------------------ the saved year record

export const annualId = (cid: string, uid: string, year: string) => `${cid}_${uid}_${year}`;

/** A frozen summary of one year, from shared reviews only, so the person may always read it. */
async function writeYear(c: C, uid: string, year: string, comment: string, by: string): Promise<Doc | null> {
  const rows = (await list(c.cid, 'reviews', { uid })).filter((r) => String(r.cycleKey).startsWith(year) && SHARED.includes(r.status))
    .sort((a, b) => String(a.from).localeCompare(String(b.from)));
  if (!rows.length) return null;
  const periods = rows.map((r) => ({ name: r.cycleName, results: r.score?.results ?? null, behaviour: r.score?.behaviour ?? null, sop: r.score?.sop ?? null, overall: r.score?.overall ?? null, band: r.score?.band || '', strengths: r.manager?.strengths || '', improve: r.manager?.improve || '' }));
  const scores = periods.map((x) => x.overall).filter((x): x is number => typeof x === 'number');
  const plans = (await list(c.cid, 'growth', { uid })).filter((g) => g.status !== 'PROPOSED' && rows.some((r) => r.id === g.reviewId))
    .map((g) => ({ cycleName: g.cycleName, type: g.type, status: g.status, objective: g.objective, outcome: g.outcome || '' }));
  const id = annualId(c.cid, uid, year);
  const prev = await get(c.cid, 'annual', id);
  const rec = await put('annual', { ...(prev || {}), id, companyId: c.cid, uid, name: nameOf(c, uid) || rows[0].name, year, periods, plans, average: scores.length ? Math.round((scores.reduce((a, x) => a + x, 0) / scores.length) * 100) / 100 : null, comment, savedBy: by, savedOn: today() });
  await audit(c, id, 'ANNUAL_SAVED', `Year record ${year}: ${periods.length} review(s)`, uid);
  return rec;
}

async function annualSave(c: C, b: any): Promise<Result> {
  const uid = str(b.uid, 120); const year = str(b.year, 4) || today().slice(0, 4);
  if (!(c.isHr || c.isApprover) || uid === c.ctx.uid) return denied('Another HR person or an approver saves the year record.');
  if (!/^\d{4}$/.test(year)) return bad('Pick the year.');
  const rec = await writeYear(c, uid, year, str(b.comment, 2000), c.who);
  if (!rec) return bad('There is no shared review for that year yet.');
  await tell(c, [uid], `Your ${year} performance record`, `Your ${year} year record is saved. See Performance → Me.`);
  return ok({ record: rec, message: 'Year record saved.' });
}

/** After a year ends: save the record for everyone whose reviews of that year are all finished. Never overwrites one. */
export async function autoAnnual(c: C): Promise<{ saved: number }> {
  const year = String(Number(today().slice(0, 4)) - 1);
  const byUid = new Map<string, Doc[]>();
  for (const r of await list(c.cid, 'reviews')) if (String(r.cycleKey).startsWith(year)) byUid.set(r.uid, [...(byUid.get(r.uid) || []), r]);
  let saved = 0;
  for (const [uid, rs] of byUid) {
    if (!rs.every((r) => FINAL.includes(r.status) || r.status === 'DEFERRED')) continue;
    if (await get(c.cid, 'annual', annualId(c.cid, uid, year))) continue;
    if (await writeYear(c, uid, year, '', 'System')) saved++;
  }
  return { saved };
}

// ------------------------------------------------------------------ probation (only without HR Business Partner)

export const PROBATION_OUTCOMES: Record<string, string> = { ON_TRACK: 'On track', CONFIRM: 'Confirm in the role', EXTEND: 'Extend probation', CONCERN: 'Serious concern, HR to discuss' };

/** Daily: creates a review for each joining-date milestone that is due within a week (never for ones long past). */
export async function probationGenerate(c: C): Promise<{ created: number }> {
  const s = await settingsOf(c.cid);
  if (!s.setupDone || !s.probationDays.length || (await hasFeature(c.cid, 'hrbp'))) return { created: 0 };
  const profiles = await loadProfiles(c.cid);
  const t = today(); let created = 0;
  for (const p of active(c)) {
    const joined = String((profiles.get(p.uid) as any)?.joinDate || '');
    const manager = managerOf(c, p.uid);
    if (!isDate(joined) || !manager) continue;
    for (const days of s.probationDays) {
      const dueOn = addDays(joined, days);
      if (dueOn > addDays(t, 7) || dueOn < addDays(t, -30)) continue;
      const id = `${c.cid}_${p.uid}_${days}`;
      if (await get(c.cid, 'probation', id)) continue;
      await put('probation', { id, companyId: c.cid, uid: p.uid, name: p.name, managerUid: manager, days, label: `Day ${days}`, final: days === s.probationDays[s.probationDays.length - 1], dueOn, status: 'DUE' });
      await tell(c, [manager], `Probation review for ${p.name}`, `The day ${days} probation review is due on ${dueOn}. Open Performance → Team.`);
      created++;
    }
  }
  return { created };
}

async function probationSave(c: C, b: any): Promise<Result> {
  const x = await get(c.cid, 'probation', str(b.id, 200));
  if (!x || x.uid === c.ctx.uid || (managerOf(c, x.uid) || x.managerUid) !== c.ctx.uid) return notFound('That probation review');
  if (x.status !== 'DUE') return bad('This probation review is already done.');
  const roleFit = str(b.roleFit, 1500); const learning = str(b.learning, 1500); const performance = str(b.performance, 1500); const outcome = str(b.outcome, 20);
  if ([roleFit, learning, performance].some((v) => v.length < 5)) return bad('Write a few words on role fit, learning and performance.');
  if (!PROBATION_OUTCOMES[outcome]) return bad('Pick an outcome.');
  await put('probation', { ...x, status: 'DONE', roleFit, learning, performance, outcome, doneBy: c.who, doneOn: today() });
  await audit(c, x.id, 'PROBATION_REVIEWED', `${x.label}: ${PROBATION_OUTCOMES[outcome]}`, x.uid);
  await tell(c, [x.uid], 'Your probation review', `${c.who} completed your ${x.label} probation review. See Performance → Me.`);
  await tell(c, (await hrUids(c)).filter((u) => u !== x.uid), `${x.name}: ${x.label} probation review done`, `Outcome: ${PROBATION_OUTCOMES[outcome]}. Recorded by ${c.who}.`);
  return ok({ message: 'Probation review saved and shared.' });
}

export const EXTRA_PM_ROUTES: Record<string, Route> = {
  'shared-behaviours': { method: 'GET', who: 'hr', run: (c) => sharedBehaviours(c) },
  govern: { method: 'GET', who: 'hr', run: (c) => governStatus(c) },
  'govern-register': { method: 'POST', who: 'hr', run: (c, b) => governRegister(c, b) },
  'annual-save': { method: 'POST', who: 'any', run: (c, b) => annualSave(c, b) },
  'probation-save': { method: 'POST', who: 'any', run: (c, b) => probationSave(c, b) },
};
