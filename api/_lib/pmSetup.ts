/**
 * HR setup, in three steps: check the settings, add goal templates, approve and turn on.
 * HR edits a working copy; plans and reviews use only the version an authorized approver turned on.
 * Nothing invalid can be saved: every save is checked and the error says exactly what to fix.
 */
import { aiEnabled, aiJson } from './openaiHelper.js';
import { syncPlans } from './pmPlans.js';
import {
  DEFAULT_COMPETENCIES, KPI_SUGGESTIONS, ROLE_PRESETS, competencyProblem, isDate, kpiProblem, DEFAULT_SCALE, isEvery, scaleProblem, roleGroupProblem, unsupportedInference, vagueKpi, weightsProblem,
  type Competency, type FrameworkVersion, type KpiDef, type RoleGroup,
} from '../../shared/pmEngine.js';
import {
  active, approverUids, audit, bad, clean, db, del, denied, draftFramework, get, list, lc, managerOf, notFound, num, ok, put, raise, settingsOf, slug, str, tell, today,
  type C, type Doc, type Result, type Route, type Settings, type LearningItem, type SopDef,
} from './pmCore.js';

const intIn = (v: unknown, lo: number, hi: number, dflt: number) => { const n = num(v); return n === null ? dflt : Math.max(lo, Math.min(hi, Math.round(n))); };

/** Published documents from Document Governance that can be used as SOPs. */
export async function publishedDocs(cid: string): Promise<Map<string, { documentId: string; title: string; department: string; versionId: string; versionNumber: string }>> {
  const snap = await db().collection('documents').where('companyId', '==', cid).get();
  const out = new Map<string, any>();
  for (const d of snap.docs) {
    const x = d.data() as any;
    if (!x.currentPublishedVersionId) continue;
    const documentId = str(x.documentId, 80) || d.id;
    out.set(documentId, { documentId, title: str(x.title, 200), department: str(x.departmentName, 80), versionId: str(x.currentPublishedVersionId, 80), versionNumber: str(x.currentPublishedVersionNumber, 20) || '1' });
  }
  return out;
}

export const templateId = (cid: string, designation: string) => `${cid}__${slug(designation)}`;

/** The approved copy of a template, or null while it has never been approved. Templates saved before approval existed count as approved. */
export function approvedTemplate(t: Doc | null | undefined): Doc | null {
  if (!t) return null;
  if (t.approved === undefined && t.pending === undefined) return t;
  return t.approved ? { ...t, kpis: t.approved.kpis, extraCompetencies: t.approved.extraCompetencies, version: t.approved.version } : null;
}

/** True when HR changed something that has not been turned on yet. */
export const draftChanged = (s: Settings) => {
  if (!s.active) return false;
  const live = s.scheduled || s.active;
  const { version: _v, effectiveFrom: _e, approvedBy: _b, approvedAt: _a, ...core } = live;
  return JSON.stringify(draftFramework(s)) !== JSON.stringify(draftFramework({ ...s, ...core }));
};

/** The "Not ready yet" checklist HR sees. `block` items stop plans from starting. */
export function readiness(c: C, s: Settings, templates: Doc[]) {
  const items: { ok: boolean; block: boolean; step: string; text: string }[] = [];
  const w = weightsProblem(s.weights) || roleGroupProblem(s.roleGroups);
  items.push({ ok: !w, block: true, step: 'weights', text: w || 'Weights add up to 100.' });
  const cp = competencyProblem(s.competencies);
  items.push({ ok: !cp, block: true, step: 'behaviours', text: cp || `${s.competencies.length} behaviours chosen.` });
  const depts = Array.from(new Set(active(c).map((p) => p.department).filter(Boolean)));
  const noSop = depts.filter((d) => !s.sops.some((x) => x.departments.length === 0 || x.departments.includes(d)));
  items.push({ ok: noSop.length === 0, block: false, step: 'sops', text: noSop.length ? `No SOP applies to: ${noSop.join(', ')}. People there will have nothing to acknowledge (allowed, but check).` : 'Every department has at least one SOP.' });
  const titles = Array.from(new Set(active(c).map((p) => p.title).filter(Boolean)));
  const approved = s.setupDone ? templates.filter((t) => approvedTemplate(t)) : templates;
  const missing = titles.filter((t) => !approved.some((x) => lc(x.designation) === lc(t)));
  items.push({ ok: missing.length === 0, block: false, step: 'templates', text: missing.length ? `No approved KRA/KPI template yet for: ${missing.join(', ')}. Those people wait until one is added.` : 'Every designation has a KRA/KPI template.' });
  items.push({ ok: templates.length > 0, block: true, step: 'templates', text: templates.length ? `${templates.length} template(s) saved.` : 'Add at least one KRA/KPI template.' });
  const noMgr = active(c).filter((p) => !managerOf(c, p.uid));
  items.push({ ok: noMgr.length === 0, block: false, step: 'people', text: noMgr.length ? `${noMgr.length} people have no manager (${noMgr.slice(0, 5).map((p) => p.name).join(', ')}${noMgr.length > 5 ? '…' : ''}). Set one in People; until then their plan waits.` : 'Everyone has a manager.' });
  return { items, canFinish: items.every((i) => i.ok || !i.block) };
}

async function setupGet(c: C): Promise<Result> {
  const [s, templates, docs] = await Promise.all([settingsOf(c.cid), list(c.cid, 'templates'), publishedDocs(c.cid)]);
  const people = active(c);
  const designations = Array.from(new Set(people.map((p) => p.title).filter(Boolean))).sort().map((t) => ({
    designation: t, people: people.filter((p) => p.title === t).length, hasTemplate: templates.some((x) => lc(x.designation) === lc(t)),
  }));
  const departments = Array.from(new Set(people.map((p) => p.department).filter(Boolean))).sort();
  return ok({
    settings: s, templates: templates.sort((a, b) => String(a.designation).localeCompare(String(b.designation))),
    designations, departments, documents: Array.from(docs.values()).sort((a, b) => a.title.localeCompare(b.title)),
    readiness: readiness(c, s, templates), suggestions: KPI_SUGGESTIONS, defaults: DEFAULT_COMPETENCIES, presets: ROLE_PRESETS, aiAvailable: aiEnabled(),
    people: people.map((p) => ({ uid: p.uid, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)),
    canEdit: c.isHr, canApprove: c.isApprover, changed: draftChanged(s),
  });
}

const cleanComps = (v: unknown): Competency[] => (Array.isArray(v) ? v : []).slice(0, 30).map((x: any, i: number) => {
  const out: Competency = { id: str(x?.id, 40) || `c${i}_${Date.now().toString(36)}`, name: str(x?.name, 80), standard: str(x?.standard, 200) };
  if (str(x?.group, 40)) out.group = str(x.group, 40);
  if (num(x?.weight) !== null) out.weight = num(x.weight)!;
  if (num(x?.expected) !== null) out.expected = num(x.expected)!;
  return out;
}).filter((x) => x.name);

const cleanWeights = (v: any) => ({ results: num(v?.results) ?? -1, behaviour: num(v?.behaviour) ?? -1, sop: num(v?.sop) ?? -1 });
const strList = (v: unknown, max = 80) => (Array.isArray(v) ? v : []).map((x: any) => str(x, max)).filter(Boolean);

/** Turns the working copy into the next approved version. A future date waits for that day. */
export async function activateFramework(c: C, s: Settings, effectiveFrom: string): Promise<FrameworkVersion> {
  const version = Math.max(s.active?.version || 0, s.scheduled?.version || 0) + 1;
  const next: FrameworkVersion = { ...draftFramework(s), version, effectiveFrom, approvedBy: c.who, approvedAt: new Date().toISOString() };
  if (s.active && effectiveFrom > today()) s.scheduled = next;
  else {
    if (s.active) s.history = [s.active, ...(s.history || [])].slice(0, 20);
    s.active = next; s.scheduled = null;
  }
  s.submittedAt = ''; s.submittedBy = '';
  await audit(c, `settings_${c.cid}`, 'FRAMEWORK_APPROVED', `Version ${version}, from ${effectiveFrom}: Results ${next.weights.results}, Behaviour ${next.weights.behaviour}, SOP ${next.weights.sop}; ${next.competencies.length} behaviours; minimum rated ${next.minRatedShare}%`);
  return next;
}

/** Daily: a version approved for a later date starts on that date. */
export async function releaseScheduled(c: C): Promise<{ version: number }> {
  const s = await settingsOf(c.cid);
  if (!s.scheduled || s.scheduled.effectiveFrom > today()) return { version: 0 };
  const next = s.scheduled;
  if (s.active) s.history = [s.active, ...(s.history || [])].slice(0, 20);
  s.active = next; s.scheduled = null;
  await put('settings', s);
  await audit(c, `settings_${c.cid}`, 'FRAMEWORK_STARTED', `Version ${next.version} is now in force`);
  return { version: next.version };
}

/** Saves one wizard step. Each step is checked on its own, so HR can never save a broken setup. */
async function setupSave(c: C, b: any): Promise<Result> {
  const s = await settingsOf(c.cid);
  const step = str(b.step, 20);
  const before = clean(s);
  if (step === 'weights') {
    const w = cleanWeights(b.weights);
    const p = weightsProblem(w); if (p) return bad(p);
    s.weights = w;
    if (Array.isArray(b.roleGroups)) {
      const groups: RoleGroup[] = b.roleGroups.slice(0, 20).map((g: any, i: number) => ({ id: str(g?.id, 40) || `g${i}_${Date.now().toString(36)}`, name: str(g?.name, 80), designations: strList(g?.designations), weights: cleanWeights(g?.weights) }));
      const gp = roleGroupProblem(groups); if (gp) return bad(gp);
      s.roleGroups = groups;
    }
    if (b.minRatedShare !== undefined) s.minRatedShare = intIn(b.minRatedShare, 0, 100, 50);
    if (b.scale !== undefined) {
      const scale = { words: strList(b.scale?.words, 40), help: strList(b.scale?.help, 200) };
      const sp = scaleProblem(scale); if (sp) return bad(sp);
      s.scale = JSON.stringify(scale) === JSON.stringify(DEFAULT_SCALE) ? undefined : scale;
    }
  } else if (step === 'behaviours') {
    const comps = cleanComps(b.competencies);
    const p = competencyProblem(comps); if (p) return bad(p);
    s.competencies = comps; s.managerExtras = b.managerExtras !== false;
  } else if (step === 'sops') {
    const docs = await publishedDocs(c.cid);
    const sops: SopDef[] = [];
    for (const x of (Array.isArray(b.sops) ? b.sops : []).slice(0, 200)) {
      const d = docs.get(str(x?.documentId, 80));
      if (!d) return bad(`"${str(x?.title, 120) || 'A document'}" is not a published document any more. Remove it and pick again.`);
      if (sops.some((y) => y.documentId === d.documentId)) continue;
      const owner = str(x.processOwnerUid, 120);
      if (owner && !active(c).some((p) => p.uid === owner)) return bad(`"${d.title}": pick a process owner who works here.`);
      const checkpoints = (Array.isArray(x.checkpoints) ? x.checkpoints : []).slice(0, 15)
        .map((p: any, i: number) => ({ id: str(p?.id, 40).replace(/[#.]/g, '') || `p${i}_${Date.now().toString(36)}`, text: str(p?.text, 200), critical: p?.critical === true }))
        .filter((p: any) => p.text);
      if (new Set(checkpoints.map((p: any) => p.id)).size !== checkpoints.length) return bad(`"${d.title}": two checkpoints have the same id. Remove one and add it again.`);
      const from = str(x.effectiveFrom, 10); const review = str(x.reviewDate, 10);
      if ((from && !isDate(from)) || (review && !isDate(review))) return bad(`"${d.title}": enter dates as YYYY-MM-DD.`);
      const videoUrl = str(x.videoUrl, 600);
      if (videoUrl && !/^https:\/\//i.test(videoUrl)) return bad(`"${d.title}": the video link must start with https://`);
      sops.push({
        videoUrl, documentId: d.documentId, title: d.title, departments: strList(x.departments), designations: strList(x.designations), critical: x.critical === true,
        checkpoints, processOwnerUid: owner, trainingRequired: x.trainingRequired === true, effectiveFrom: from, reviewDate: review,
      });
    }
    s.sops = sops;
  } else if (step === 'timing') {
    const t = b.timing || {};
    s.timing = {
      selfDays: intIn(t.selfDays, 2, 30, 7), managerDays: intIn(t.managerDays, 2, 30, 7), hrDays: intIn(t.hrDays, 1, 30, 5),
      publishDelayDays: intIn(t.publishDelayDays, 0, 14, 2), remindEvery: intIn(t.remindEvery, 1, 14, 3), escalateAfter: intIn(t.escalateAfter, 2, 30, 7),
    };
    const feed = str(b.feedUrl, 600);
    if (feed && !/^https:\/\//i.test(feed)) return bad('The evidence feed link must start with https://');
    s.feedUrl = feed; s.aiOn = b.aiOn === true;
    if (b.reviewEvery !== undefined) {
      if (!isEvery(b.reviewEvery)) return bad('Pick how often reviews happen.');
      s.reviewEvery = b.reviewEvery;
    }
    if (b.probationDays !== undefined) {
      const days = (Array.isArray(b.probationDays) ? b.probationDays : []).map((x: any) => Number(x));
      if (days.length > 6 || days.some((x: number) => !Number.isInteger(x) || x < 7 || x > 730)) return bad('Probation review days: up to 6 whole numbers from 7 to 730 (for example 30, 90, 180).');
      s.probationDays = Array.from(new Set<number>(days)).sort((x, y) => x - y);
    }
  } else if (step === 'learning') {
    const items: LearningItem[] = [];
    for (const [i, x] of (Array.isArray(b.learning) ? b.learning : []).slice(0, 100).entries() as any) {
      const title = str(x?.title, 160); const url = str(x?.url, 600);
      if (!title && !url) continue;
      if (title.length < 3 || !/^https:\/\//i.test(url)) return bad(`Learning item ${i + 1}: give a title and a link that starts with https://`);
      items.push({ id: str(x?.id, 40) || `l${i}_${Date.now().toString(36)}`, title, url, topics: strList(x?.topics).slice(0, 10) });
    }
    s.learning = items;
  } else if (step === 'finish') {
    if (!c.isApprover) return denied('An authorized approver turns Performance on. Press "Send for approval".');
    const r = readiness(c, s, await list(c.cid, 'templates'));
    if (!r.canFinish) return bad(`Fix these first: ${r.items.filter((i) => !i.ok && i.block).map((i) => i.text).join(' ')}`);
    const from = str(b.effectiveFrom, 10) || today();
    if (!isDate(from) || from < today()) return bad('The start date cannot be in the past.');
    if (!s.setupDone) {
      s.setupDoneAt = new Date().toISOString(); s.setupDone = true;
      // Templates written during setup are approved together with the settings.
      for (const t of await list(c.cid, 'templates')) if (t.pending) await approveTemplate(c, t);
    }
    await activateFramework(c, s, from);
  } else if (step === 'submit') {
    const r = readiness(c, s, await list(c.cid, 'templates'));
    if (!r.canFinish) return bad(`Fix these first: ${r.items.filter((i) => !i.ok && i.block).map((i) => i.text).join(' ')}`);
    s.submittedBy = c.who; s.submittedAt = new Date().toISOString();
    await tell(c, await approverUids(c), 'Performance settings are waiting for your approval', `${c.who} sent the Performance settings for approval.`);
  } else return bad('Unknown setup step.');
  await put('settings', s);
  const field = step === 'behaviours' ? 'competencies' : step;
  const action = step === 'finish' || step === 'submit';
  await audit(c, `settings_${c.cid}`, `SETUP_${step.toUpperCase()}`, JSON.stringify({ before: action ? undefined : (before as any)[field], after: action ? 'done' : (s as any)[field] }).slice(0, 700));
  // Event: once setup is finished, any change applies at once (plans are created or refreshed now, not tomorrow).
  let plans: any = null;
  if (s.setupDone) plans = (await syncPlans(c)).stats;
  const message = step === 'finish' ? `Turned on. ${plans ? `${plans.created} plan(s) started.` : ''}`
    : step === 'submit' ? 'Sent for approval.'
    : s.setupDone && draftChanged(s) && step !== 'sops' && step !== 'timing' && step !== 'learning' ? 'Saved. It takes effect once an approver turns it on.' : 'Saved.';
  return ok({ settings: s, plans, changed: draftChanged(s), message });
}

const cleanKpis = (v: unknown): KpiDef[] => (Array.isArray(v) ? v : []).slice(0, 13).map((x: any, i: number) => ({
  id: str(x?.id, 40) || `k${i}_${Date.now().toString(36)}`, kra: str(x?.kra, 100), kpi: str(x?.kpi, 200), measure: str(x?.measure, 200),
  weight: num(x?.weight) ?? 0, frequency: ['WEEKLY', 'MONTHLY', 'QUARTERLY'].includes(str(x?.frequency, 12)) ? str(x?.frequency, 12) : 'MONTHLY', source: str(x?.source, 120), sopId: str(x?.sopId, 80),
}));

async function tplSave(c: C, b: any): Promise<Result> {
  const designation = str(b.designation, 80);
  if (!designation) return bad('Pick the designation this template is for.');
  const kpis = cleanKpis(b.kpis);
  const p = kpiProblem(kpis); if (p) return bad(p);
  const extra = (Array.isArray(b.extraCompetencies) ? b.extraCompetencies : []).map((x: any) => str(x, 80)).filter(Boolean).slice(0, 8);
  const id = templateId(c.cid, designation);
  const prev = await get(c.cid, 'templates', id);
  const version = (prev?.version || 0) + 1;
  // An approver's own save is approved at once; otherwise the last approved copy stays in force until an approver agrees.
  const live = prev ? (prev.approved === undefined && prev.pending === undefined ? { kpis: prev.kpis, extraCompetencies: prev.extraCompetencies, version: prev.version } : prev.approved) : null;
  const approved = c.isApprover ? { kpis, extraCompetencies: extra, version, by: c.who, at: new Date().toISOString() } : live || null;
  const doc = await put('templates', { ...(prev || {}), id, companyId: c.cid, designation, kpis, extraCompetencies: extra, version, savedBy: c.who, approved, pending: !c.isApprover });
  await audit(c, id, prev ? 'TEMPLATE_UPDATED' : 'TEMPLATE_CREATED', `${designation}: ${kpis.map((k) => `${k.kpi} (${k.weight}%)`).join('; ')}`);
  const s = await settingsOf(c.cid);
  const plans = s.setupDone && c.isApprover ? (await syncPlans(c)).stats : null;
  if (!c.isApprover && s.setupDone) await tell(c, await approverUids(c), `Approve the goal template for ${designation}`, `${c.who} saved the KRA/KPI template for ${designation}. It needs your approval.`);
  const wait = c.isApprover ? '' : s.setupDone ? ' Waiting for an approver.' : '';
  return ok({ item: doc, plans, message: `Template for ${designation} saved.${wait}${plans && plans.created + plans.released ? ` ${plans.created + plans.released} plan(s) started.` : ''}` });
}

async function approveTemplate(c: C, t: Doc): Promise<void> {
  await put('templates', { ...t, approved: { kpis: t.kpis, extraCompetencies: t.extraCompetencies, version: t.version, by: c.who, at: new Date().toISOString() }, pending: false });
  await audit(c, t.id, 'TEMPLATE_APPROVED', `${t.designation} version ${t.version}`);
}

async function tplApprove(c: C, b: any): Promise<Result> {
  if (!c.isApprover) return denied('Only an authorized approver can approve a template.');
  const t = await get(c.cid, 'templates', str(b.id, 160));
  if (!t) return notFound('The template');
  if (!t.pending) return bad('This template is already approved.');
  await approveTemplate(c, t);
  const plans = (await settingsOf(c.cid)).setupDone ? (await syncPlans(c)).stats : null;
  return ok({ plans, message: `Approved the ${t.designation} template.` });
}

async function tplDelete(c: C, b: any): Promise<Result> {
  const t = await get(c.cid, 'templates', str(b.id, 160));
  if (!t) return notFound('The template');
  await del('templates', t.id);
  await audit(c, t.id, 'TEMPLATE_DELETED', t.designation);
  return ok({ message: `Template for ${t.designation} deleted. Plans already started keep their KPIs.` });
}

/** Checks KPI wording: the plain rules always, and AI suggestions when AI is on. AI never sets targets or weights. */
async function kpiCheck(c: C, b: any): Promise<Result> {
  const kpis = cleanKpis(b.kpis);
  const notes = kpis.map((k) => ({ id: k.id, problem: vagueKpi(k.kpi), suggestion: '' }));
  const s = await settingsOf(c.cid);
  if (!aiEnabled() || !s.aiOn || !kpis.length) return ok({ notes, ai: false });
  const r = await aiJson({
    cid: c.cid, feature: 'pm_kpi_check', cacheKey: JSON.stringify(kpis.map((k) => k.kpi)), maxTokens: 700,
    system: 'You review KPI wording for an HR performance system. For each KPI, if it is vague, suggest clearer measurable wording and a sensible evidence source. Never invent numeric targets (write "[target]" instead), never change weights, never mention people. Reply as JSON {"items":[{"id":"...","suggestion":"..." }]} with an empty suggestion when the wording is already clear.',
    user: JSON.stringify(kpis.map((k) => ({ id: k.id, kra: k.kra, kpi: k.kpi, measure: k.measure }))),
  });
  for (const it of (r.data?.items || []) as any[]) {
    const n = notes.find((x) => x.id === it.id); const sug = str(it.suggestion, 300);
    if (!n || !sug) continue;
    if (unsupportedInference(sug)) { await raise(c, 'AI_DISCARDED', `kpi_${n.id}`, { text: 'An AI wording suggestion was discarded because it went beyond the work itself.' }); continue; }
    n.suggestion = sug;
  }
  return ok({ notes, ai: true, error: r.error || '' });
}

export const SETUP_ROUTES: Record<string, Route> = {
  setup: { method: 'GET', who: 'approver', run: (c) => setupGet(c) },
  // HR edits; an approver without HR rights may only turn settings on.
  'setup-save': { method: 'POST', who: 'approver', run: async (c, b) => (c.isHr || str(b.step, 20) === 'finish' ? setupSave(c, b) : denied('Only HR can change the settings.')) },
  'tpl-approve': { method: 'POST', who: 'approver', run: (c, b) => tplApprove(c, b) },
  'tpl-save': { method: 'POST', who: 'hr', run: (c, b) => tplSave(c, b) },
  'tpl-delete': { method: 'POST', who: 'hr', run: (c, b) => tplDelete(c, b) },
  'kpi-check': { method: 'POST', who: 'hr', run: (c, b) => kpiCheck(c, b) },
};
