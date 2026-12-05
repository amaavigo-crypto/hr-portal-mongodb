/**
 * After the review: a development, improvement or recognition plan (proposed by the system, confirmed by the manager),
 * plus reports for HR and leadership, the exception list, and the AI review draft.
 * AI only drafts text from documented work. It never rates, never decides, and anything about personality, motive or health is thrown away.
 */
import { aiEnabled, aiJson } from './openaiHelper.js';
import { GROWTH_WORDS, addDays, daysBetween, growthFor, inconsistentRaters, isDate, bandOf, DEFAULT_SCALE, sopItems, unsupportedInference, type GrowthType } from '../../shared/pmEngine.js';
import {
  EXCEPTIONS, active, approverUids, audit, bad, canSee, clear, db, denied, frameworkOf, get, hrUids, isManagerOf, list, lc, newId, notFound, nowIso, ok, put, raise,
  remindNow, settingsOf, str, tell, today,
  type C, type Doc, type Result, type Route, type Settings,
} from './pmCore.js';

const lines = (t: string) => (t || '').split(/\r?\n|;|•/).map((x) => str(x, 200)).filter((x) => x.length > 2).slice(0, 8);
const SHARED = ['PUBLISHED', 'ACKNOWLEDGED', 'DISPUTED', 'RESOLVED'];

/** Items from the approved learning list whose topics appear in what this plan says needs work. */
export function withLearning(s: Settings, g: Doc): Doc {
  if (g.type === 'RECOGNITION') return { ...g, resources: [] };
  const text = [g.objective, g.gap, g.expected, g.evidenceNote, ...(g.actions || []).map((a: any) => a.text)].join(' ').toLowerCase();
  return { ...g, resources: (s.learning || []).filter((x) => x.topics.some((t) => t.trim().length > 2 && text.includes(t.trim().toLowerCase()))).slice(0, 5).map((x) => ({ title: x.title, url: x.url })) };
}

/** The SOP lines a review recorded as not followed, with the fix asked for. */
function sopProblems(rv: Doc): { title: string; text: string; severity: string; action: string }[] {
  const results = { ...(rv.manager?.sops || {}) }; const detail = { ...(rv.manager?.sopDetail || {}) };
  for (const [key, a] of Object.entries<any>(rv.ownerSops || {})) { results[key] = a.result; detail[key] = a; }
  return sopItems(rv.snap?.sops || []).filter((i) => results[i.key] === 'N').map((i) => ({ title: i.sopTitle, text: i.text, severity: detail[i.key]?.severity || '', action: detail[i.key]?.action || '' }));
}

/** Called when a review is shared. Once per review. */
export async function proposeGrowth(c: C, rv: Doc): Promise<void> {
  const id = `${rv.id}_growth`;
  if (await get(c.cid, 'growth', id)) return;
  const type: GrowthType = growthFor(rv.score?.overall ?? null);
  const m = rv.manager || {};
  const objective = type === 'IMPROVEMENT' ? m.improve : type === 'RECOGNITION' ? m.strengths : m.training || m.improve;
  const problems = sopProblems(rv);
  const low = [...(rv.snap?.kpis || []).filter((k: any) => typeof m.kpis?.[k.id] === 'number' && m.kpis[k.id] <= 2).map((k: any) => `${k.kpi} rated ${m.kpis[k.id]}`),
    ...(rv.snap?.comps || []).filter((x: any) => typeof m.comps?.[x.id] === 'number' && m.comps[x.id] <= 2).map((x: any) => `${x.name} rated ${m.comps[x.id]}${m.compNotes?.[x.id] ? `: ${m.compNotes[x.id]}` : ''}`),
    ...problems.map((p) => `SOP ${p.title}: ${p.text} not followed`)];
  await put('growth', {
    id, companyId: c.cid, uid: rv.uid, name: rv.name, managerUid: rv.managerUid, managerName: rv.managerName, reviewId: rv.id, cycleName: rv.cycleName,
    type, status: 'PROPOSED', objective: str(objective, 1000), expected: '', support: '',
    actions: [...problems.filter((p) => p.action).map((p) => `${p.title}: ${p.action}`), ...lines(type === 'RECOGNITION' ? '' : `${m.training || ''}\n${rv.self?.training || ''}`)].slice(0, 12).map((text) => ({ text: str(text, 200), done: false })),
    gap: type === 'RECOGNITION' ? '' : str(m.improve, 1000), evidenceNote: str(low.join('; '), 1000), startDate: today(), notes: [], hrReviewedBy: '', hrReviewedOn: '',
    reviewDate: addDays(today(), type === 'IMPROVEMENT' ? 45 : 60), outcome: '', proposedOn: today(),
  });
  await audit(c, id, 'GROWTH_PROPOSED', `${GROWTH_WORDS[type]} after ${rv.cycleName} (score ${rv.score?.overall ?? '-'})`, rv.uid);
  await tell(c, [rv.managerUid], `Confirm ${rv.name}'s ${GROWTH_WORDS[type].toLowerCase()}`, `Based on the ${rv.cycleName} review, a ${GROWTH_WORDS[type].toLowerCase()} has been drafted for ${rv.name}. Check it and press "Confirm".`);
}

/** Training needs from the review go to HRBP's list (once each). */
export async function feedHrbp(c: C, rv: Doc): Promise<void> {
  const seen = new Set<string>(); let i = 0;
  for (const skill of lines(`${rv.manager?.training || ''}\n${rv.self?.training || ''}`)) {
    if (seen.has(lc(skill))) continue; seen.add(lc(skill));
    const id = `pmneed_${rv.id}_${i++}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 150);
    const ref = db().collection('hrbpItems').doc(id);
    if (!(await ref.get()).exists) await ref.set({ id, companyId: c.cid, kind: 'trainingNeed', employeeUid: rv.uid, employeeName: rv.name, skill, source: 'REVIEW', priority: 'MEDIUM', status: 'OPEN', notes: `From the ${rv.cycleName} review`, createdAt: nowIso(), updatedAt: nowIso() });
  }
}

async function growthSave(c: C, b: any): Promise<Result> {
  const g = await get(c.cid, 'growth', str(b.id, 200));
  if (!g) return notFound('The plan');
  if (g.uid === c.ctx.uid) return denied('Your manager confirms this plan.');
  if (!isManagerOf(c, g.uid) && !c.isHr) return denied();
  if (!['PROPOSED', 'ACTIVE'].includes(g.status)) return bad('This plan is closed.');
  const type: GrowthType = ['IMPROVEMENT', 'DEVELOPMENT', 'RECOGNITION'].includes(b.type) ? b.type : g.type;
  const actions = (Array.isArray(b.actions) ? b.actions : []).slice(0, 12).map((a: any) => ({ text: str(a?.text ?? a, 200), done: a?.done === true })).filter((a: any) => a.text);
  const keep = (key: string, max: number) => (b[key] === undefined ? g[key] || '' : str(b[key], max));
  const next: Doc = { ...g, type, objective: str(b.objective, 1000), expected: str(b.expected, 1000), support: str(b.support, 1000), actions, reviewDate: str(b.reviewDate, 10), gap: keep('gap', 1000), evidenceNote: keep('evidenceNote', 1000), startDate: keep('startDate', 10) };
  if (next.startDate && !isDate(next.startDate)) return bad('Enter the start date as YYYY-MM-DD.');
  if (b.confirm === true) {
    if (next.objective.length < 5) return bad('Write the objective (what should change or be recognised).');
    if (!isDate(next.reviewDate) || next.reviewDate <= today()) return bad('Pick a follow-up date in the future.');
    if (type !== 'RECOGNITION' && !actions.length) return bad('Add at least one action (training, coaching, a stretch task…).');
    if (type === 'IMPROVEMENT' && (next.expected.length < 5 || next.support.length < 5)) return bad('An improvement plan needs the expected standard and the support you will give. This keeps it fair.');
    next.status = 'ACTIVE'; next.confirmedBy = c.who; next.confirmedAt = nowIso();
  }
  await put('growth', next);
  await audit(c, g.id, b.confirm === true ? 'GROWTH_CONFIRMED' : 'GROWTH_SAVED', `${GROWTH_WORDS[type]}: ${next.objective}`, g.uid);
  if (b.confirm === true) await tell(c, [g.uid], `Your ${GROWTH_WORDS[type].toLowerCase()}`, `${c.who} confirmed your ${GROWTH_WORDS[type].toLowerCase()} after the ${g.cycleName} review. See Performance → Me.`);
  return ok({ item: next, message: b.confirm === true ? 'Confirmed and shared with the employee.' : 'Saved.' });
}

/** HR looks over an improvement plan so it stays fair. Not by the person it is about or the manager who wrote it. */
async function growthHrReview(c: C, b: any): Promise<Result> {
  const g = await get(c.cid, 'growth', str(b.id, 200));
  if (!g) return notFound('The plan');
  if (!c.isHr || g.uid === c.ctx.uid || g.managerUid === c.ctx.uid) return denied('Another HR person has to review this plan.');
  const note = str(b.note, 500);
  const next = await put('growth', { ...g, hrReviewedBy: c.who, hrReviewedOn: today(), hrNote: note });
  await audit(c, g.id, 'GROWTH_HR_REVIEWED', note, g.uid);
  if (note) await tell(c, [g.managerUid], `HR looked at ${g.name}'s plan`, `HR note: "${note}"`);
  return ok({ item: next, message: 'Marked as reviewed.' });
}

async function growthNote(c: C, b: any): Promise<Result> {
  const g = await get(c.cid, 'growth', str(b.id, 200));
  if (!g || (g.uid !== c.ctx.uid && !isManagerOf(c, g.uid) && !c.isHr)) return notFound('The plan');
  if (g.status !== 'ACTIVE') return bad('This plan is not in progress.');
  const text = str(b.text, 500);
  if (text.length < 3) return bad('Write a short progress note.');
  const next = await put('growth', { ...g, notes: [...(g.notes || []), { text, by: c.who, on: today() }].slice(-30) });
  return ok({ item: next, message: 'Note added.' });
}

async function growthAction(c: C, b: any): Promise<Result> {
  const g = await get(c.cid, 'growth', str(b.id, 200));
  if (!g || (g.uid !== c.ctx.uid && !isManagerOf(c, g.uid) && !c.isHr)) return notFound('The plan');
  if (g.status !== 'ACTIVE') return bad('This plan is not in progress.');
  const i = Number(b.index);
  if (!Number.isInteger(i) || !g.actions[i]) return bad('Pick an action.');
  const actions = g.actions.map((a: any, j: number) => (j === i ? { ...a, done: b.done === true, doneOn: b.done === true ? today() : '' } : a));
  const next = await put('growth', { ...g, actions });
  return ok({ item: next });
}

async function growthClose(c: C, b: any): Promise<Result> {
  const g = await get(c.cid, 'growth', str(b.id, 200));
  if (!g) return notFound('The plan');
  if (g.uid === c.ctx.uid || (!isManagerOf(c, g.uid) && !c.isHr)) return denied();
  const cancel = b.cancel === true; const outcome = str(b.outcome, 1500);
  if (outcome.length < 5) return bad(cancel ? 'Write why it is cancelled.' : 'Write the outcome (what happened).');
  const next = await put('growth', { ...g, status: cancel ? 'CANCELLED' : 'DONE', outcome, closedBy: c.who, closedOn: today() });
  await audit(c, g.id, cancel ? 'GROWTH_CANCELLED' : 'GROWTH_DONE', outcome, g.uid);
  return ok({ item: next, message: cancel ? 'Cancelled.' : 'Completed.' });
}

export async function growthReminders(c: C): Promise<{ reminded: number }> {
  const s = await settingsOf(c.cid);
  let reminded = 0;
  for (const g of await list(c.cid, 'growth')) {
    if (g.status === 'PROPOSED' && daysBetween(g.proposedOn, today()) >= s.timing.remindEvery && remindNow(g, 'confirm', s.timing.remindEvery)) {
      await put('growth', g); reminded++;
      await tell(c, [g.managerUid], `Confirm ${g.name}'s ${GROWTH_WORDS[g.type as GrowthType].toLowerCase()}`, 'It is still waiting for you to confirm.');
    } else if (g.status === 'ACTIVE' && g.reviewDate <= today() && remindNow(g, 'follow', s.timing.remindEvery * 2)) {
      await put('growth', g); reminded++;
      await tell(c, [g.managerUid], `Follow up: ${g.name}'s ${GROWTH_WORDS[g.type as GrowthType].toLowerCase()}`, `The follow-up date (${g.reviewDate}) has come. Review progress with ${g.name} and record the outcome.`);
    }
  }
  return { reminded };
}

// ------------------------------------------------------------------ AI review draft (manager only)

/** Drafts strengths / areas to improve / training from documented work. Names never leave the app. */
async function aiDraft(c: C, b: any): Promise<Result> {
  const rv = await get(c.cid, 'reviews', str(b.id, 200));
  if (!rv || rv.uid === c.ctx.uid || !isManagerOf(c, rv.uid) || rv.status !== 'MANAGER') return denied('Only the manager can draft this review.');
  const ev = (await list(c.cid, 'evidence', { uid: rv.uid })).filter((e) => e.status === 'VERIFIED' && e.date >= rv.from && e.date <= rv.to);
  const checkins = (await list(c.cid, 'checkins', { uid: rv.uid })).filter((x) => x.status === 'DONE' && x.month >= rv.from.slice(0, 7) && x.month <= rv.to.slice(0, 7));
  const perKpi = rv.snap.kpis.map((k: any) => ({ kpi: k.kpi, target: k.target, work: ev.filter((e) => e.kpiId === k.id).map((e) => e.title).slice(0, 12) }));
  const problems = sopProblems(rv).map((p) => ({ sop: p.title, step: p.text, severity: p.severity, fix: p.action }));
  // The plain draft: always available, used when AI is off or fails.
  const withWork = perKpi.filter((k: any) => k.work.length); const without = perKpi.filter((k: any) => !k.work.length);
  const plain = {
    strengths: withWork.length ? withWork.map((k: any) => `${k.kpi}: ${k.work.length} verified item(s), e.g. ${k.work.slice(0, 2).join(', ')}.`).join('\n') : '',
    improve: [without.length ? `No verified work recorded in this period for: ${without.map((k: any) => k.kpi).join('; ')}. Discuss whether this reflects the work or missing records.` : '', ...problems.map((p) => `${p.sop}: "${p.step}" was not followed.${p.fix ? ` Fix: ${p.fix}` : ''}`)].filter(Boolean).join('\n'),
    training: '',
  };
  const s = await settingsOf(c.cid);
  if (!aiEnabled() || !s.aiOn) return ok({ draft: plain, ai: false, note: 'AI is off, so this draft is built from the recorded work only.' });
  const r = await aiJson({
    cid: c.cid, feature: 'pm_review_draft', maxTokens: 900, cacheKey: JSON.stringify({ perKpi, problems, n: checkins.length }),
    system: 'You help a manager draft a factual performance review. Use ONLY the facts given (KPIs, targets, verified work, check-in notes). Do not rate, do not give a score, do not mention personality, motivation, attitude, loyalty, health, family or any personal trait. Refer to the person as "the employee". Reply as JSON {"strengths":"...","improve":"...","training":"..."}; each a few short lines.',
    user: JSON.stringify({ kpis: perKpi, sopProblems: problems, checkins: checkins.map((x) => ({ month: x.month, wentWell: x.wentWell, blockers: x.blockers, managerComment: x.managerComment })) }),
  });
  if (!r.data) return ok({ draft: plain, ai: false, note: r.error ? `AI could not answer (${r.error}). Draft built from the recorded work instead.` : 'Draft built from the recorded work.' });
  const draft = { strengths: str(r.data.strengths, 2000), improve: str(r.data.improve, 2000), training: str(r.data.training, 1000) };
  const badWord = unsupportedInference(`${draft.strengths} ${draft.improve} ${draft.training}`);
  if (badWord) {
    await raise(c, 'AI_DISCARDED', `${rv.id}_${Date.now().toString(36)}`, { subjectUid: rv.uid, text: `An AI review draft was discarded because it went beyond the documented work ("${badWord}").` });
    return ok({ draft: plain, ai: false, note: 'The AI draft went beyond the facts, so it was thrown away. This draft is built from the recorded work.' });
  }
  return ok({ draft, ai: true, note: 'AI draft from the recorded work. Check every line and change anything that is not right before using it.' });
}

// ------------------------------------------------------------------ AI behaviour evidence summary (manager only)

/** Puts what was actually written down under each behaviour, so the manager can check it before rating. No ratings. */
async function aiBehaviour(c: C, b: any): Promise<Result> {
  const rv = await get(c.cid, 'reviews', str(b.id, 200));
  if (!rv || rv.uid === c.ctx.uid || !isManagerOf(c, rv.uid) || rv.status !== 'MANAGER') return denied('Only the manager can do this.');
  const ev = (await list(c.cid, 'evidence', { uid: rv.uid })).filter((e) => e.status === 'VERIFIED' && e.date >= rv.from && e.date <= rv.to);
  const checkins = (await list(c.cid, 'checkins', { uid: rv.uid })).filter((x) => x.status === 'DONE' && x.month >= rv.from.slice(0, 7) && x.month <= rv.to.slice(0, 7));
  const plain = rv.snap.comps.map((x: any) => ({
    id: x.id, name: x.name,
    summary: [rv.self?.compNotes?.[x.id] ? `Employee's example: ${rv.self.compNotes[x.id]}` : '', rv.manager?.compNotes?.[x.id] ? `Your note: ${rv.manager.compNotes[x.id]}` : ''].filter(Boolean).join(' '),
  }));
  const s = await settingsOf(c.cid);
  if (!aiEnabled() || !s.aiOn) return ok({ items: plain, ai: false, note: 'AI is off, so only the written examples are listed.' });
  const names = String(rv.name || '').split(/\s+/).filter((x) => x.length > 2);
  const anon = (t: string) => names.reduce((out, n) => out.split(n).join('the employee'), String(t || ''));
  const facts = {
    behaviours: rv.snap.comps.map((x: any, i: number) => ({ id: x.id, name: x.name, standard: x.standard, written: anon(plain[i].summary) })),
    work: ev.slice(0, 40).map((e) => anon(e.title)),
    checkins: checkins.map((x) => ({ month: x.month, wentWell: anon(x.wentWell), blockers: anon(x.blockers), managerComment: anon(x.managerComment) })),
  };
  const r = await aiJson({
    cid: c.cid, feature: 'pm_behaviour_summary', maxTokens: 1200, cacheKey: JSON.stringify(facts),
    system: 'You organise written workplace observations under behaviour headings. Use ONLY the facts given and quote nothing that is not there. Never rate or score. Never mention personality, motivation, attitude, loyalty, health, family or any personal trait. If nothing given relates to a behaviour, use an empty string. Reply as JSON {"items":[{"id":"...","summary":"one or two short sentences"}]}.',
    user: JSON.stringify(facts),
  });
  const got = new Map<string, string>((Array.isArray(r.data?.items) ? r.data.items : []).map((x: any) => [str(x?.id, 40), str(x?.summary, 500)]));
  if (!got.size) return ok({ items: plain, ai: false, note: 'AI could not answer, so only the written examples are listed.' });
  const badWord = unsupportedInference([...got.values()].join(' '));
  if (badWord) {
    await raise(c, 'AI_DISCARDED', `${rv.id}_${Date.now().toString(36)}`, { subjectUid: rv.uid, text: `An AI behaviour summary was discarded because it went beyond the documented work ("${badWord}").` });
    return ok({ items: plain, ai: false, note: 'The AI answer went beyond the facts, so it was thrown away.' });
  }
  return ok({ items: plain.map((x: any) => ({ ...x, summary: got.get(x.id) || x.summary })), ai: true, note: 'AI summary of what was written down. Check it against the record before using it.' });
}

// ------------------------------------------------------------------ exceptions and reports

async function exceptionList(c: C, _b: any, q: Record<string, any>): Promise<Result> {
  const all = (await list(c.cid, 'log')).filter((x) => x.kind === 'EXCEPTION');
  const showResolved = q.all === '1';
  const order: Record<string, number> = { BLOCK: 0, REMIND: 1, LOG: 2 };
  // Nobody reads findings about their own review before it is shared with them.
  const private_ = ['CRITICAL_SOP', 'RATING_PATTERN', 'NO_EVIDENCE', 'AI_DISCARDED'];
  const items = all.filter((x) => (showResolved || x.status === 'OPEN') && !(x.subjectUid === c.ctx.uid && private_.includes(x.code))).sort((a, b) => (a.status === b.status ? 0 : a.status === 'OPEN' ? -1 : 1) || order[a.behaviour] - order[b.behaviour] || String(b.openedAt).localeCompare(String(a.openedAt)));
  return ok({ items, labels: EXCEPTIONS });
}

async function exceptionResolve(c: C, b: any): Promise<Result> {
  const x = await get(c.cid, 'log', str(b.id, 160));
  if (!x || x.kind !== 'EXCEPTION') return notFound('That item');
  const note = str(b.note, 400);
  if (note.length < 3) return bad('Write what was done.');
  await clear(c, x.code, x.ref, note);
  return ok({ message: 'Marked as handled.' });
}

/** Grouped figures. Leadership sees groups only; individual scores stay with HR, approvers and the manager. */
async function report(c: C, _b: any, q: Record<string, any>): Promise<Result> {
  let [reviews, plans, checkins, growth, logs] = await Promise.all([list(c.cid, 'reviews'), list(c.cid, 'plans'), list(c.cid, 'checkins'), list(c.cid, 'growth'), list(c.cid, 'log')]);
  const wide = c.isHr || c.isApprover || c.ctx.perms.includes('pm.view');
  const only = wide ? (str(q.dept, 80) ? [str(q.dept, 80)] : null) : c.headOf;
  const departmentNames = wide ? Array.from(new Set(active(c).map((p) => p.department).filter(Boolean))).sort() : c.headOf;
  if (only) {
    const ids = new Set(active(c).filter((p) => only.includes(p.department)).map((p) => p.uid));
    reviews = reviews.filter((r) => (r.snap?.department ? only.includes(r.snap.department) : ids.has(r.uid)));
    plans = plans.filter((p) => only.includes(p.department));
    checkins = checkins.filter((x) => ids.has(x.uid));
    growth = growth.filter((g) => ids.has(g.uid));
  }
  const started = new Map<string, string>(reviews.map((r) => [r.cycleKey, String(r.from || '')]));
  const cycles = [...started.keys()].sort((a, b) => started.get(b)!.localeCompare(started.get(a)!) || b.localeCompare(a));
  const cycle = str(q.cycle, 10) || cycles[0] || '';
  const rs = reviews.filter((r) => r.cycleKey === cycle);
  const done = rs.filter((r) => ['PUBLISHED', 'ACKNOWLEDGED', 'DISPUTED', 'RESOLVED'].includes(r.status));
  const scoredRows = done.filter((r) => typeof r.score?.overall === 'number');
  const words = (frameworkOf(await settingsOf(c.cid)).scale || DEFAULT_SCALE).words;
  const dist: Record<string, number> = Object.fromEntries(words.map((w) => [w, 0]));
  for (const r of scoredRows) dist[bandOf(r.score.overall, words)]++;
  const byDept = new Map<string, number[]>();
  for (const r of scoredRows) { const d = r.snap?.department || 'No department'; byDept.set(d, [...(byDept.get(d) || []), r.score.overall]); }
  const status: Record<string, number> = {};
  for (const r of rs) status[r.status] = (status[r.status] || 0) + 1;
  const openPlans = plans.filter((p) => p.status !== 'CLOSED');
  const sopsAll = openPlans.flatMap((p) => p.sops || []);
  const month = today().slice(0, 7);
  const ciMonth = checkins.filter((x) => x.month === month);
  const mean = (l: number[]) => Math.round((l.reduce((a, x) => a + x, 0) / l.length) * 100) / 100;
  // Small groups would give away one person's result to someone who may only see groups.
  const hideSmall = !(c.isHr || c.isApprover) && scoredRows.length < 3;
  const trend = cycles.slice(0, 6).reverse().map((key) => {
    const l = reviews.filter((r) => r.cycleKey === key && SHARED.includes(r.status) && typeof r.score?.overall === 'number').map((r) => r.score.overall);
    return { key, reviewed: l.length, average: l.length >= 3 ? mean(l) : null };
  });
  // Rework and lateness per period, from finished tasks of the people in view. Process quality, never a score.
  const tasks = (await db().collection('taskItems').where('companyId', '==', c.cid).get()).docs.map((d: any) => d.data() as any);
  const quality = cycles.slice(0, 6).reverse().map((key) => {
    const inCycle = reviews.filter((r) => r.cycleKey === key);
    const ids = new Set(inCycle.map((r) => r.uid)); const from = inCycle[0]?.from || ''; const to = inCycle[0]?.to || '';
    const done = tasks.filter((t: any) => t.status === 'DONE' && ids.has(t.assigneeUid) && String(t.completedAt || '').slice(0, 10) >= from && String(t.completedAt || '').slice(0, 10) <= to);
    const show = done.length > 0 && (c.isHr || c.isApprover || new Set(done.map((t: any) => t.assigneeUid)).size >= 3);
    const pct = (n: number) => Math.round((n / done.length) * 100);
    return { key, done: show ? done.length : 0, reworked: show ? pct(done.filter((t: any) => (t.reworkCount || 0) > 0).length) : null, late: show ? pct(done.filter((t: any) => t.dueDate && String(t.completedAt || '').slice(0, 10) > t.dueDate).length) : null };
  });
  const sopMap = new Map<string, { title: string; problems: number; high: number }>();
  const behaviour = new Map<string, { name: string; designation: string; ratings: number[]; expected: number[] }>();
  for (const r of done) {
    for (const p of sopProblems(r)) { const e = sopMap.get(p.title) || { title: p.title, problems: 0, high: 0 }; e.problems++; if (p.severity === 'HIGH') e.high++; sopMap.set(p.title, e); }
    for (const x of r.snap?.comps || []) {
      const v = r.manager?.comps?.[x.id];
      if (typeof v !== 'number') continue;
      for (const designation of ['', r.snap.designation || '']) {
        const key = `${designation}|${x.name}`;
        const e = behaviour.get(key) || { name: x.name, designation, ratings: [], expected: [] };
        e.ratings.push(v); e.expected.push(x.expected || 3); behaviour.set(key, e);
        if (!r.snap.designation) break;
      }
    }
  }
  const gaps = [...behaviour.values()].filter((e) => e.ratings.length >= 3 && mean(e.ratings) < mean(e.expected) - 0.25)
    .map((e) => ({ behaviour: e.name, designation: e.designation, average: mean(e.ratings), expected: mean(e.expected), people: e.ratings.length }))
    .sort((a, b) => (a.average - a.expected) - (b.average - b.expected)).slice(0, 10);
  const flagged = (start: string) => rs.filter((r) => r.uid !== c.ctx.uid && (r.flags || []).some((f: string) => f.startsWith(start))).length;
  const fairness = c.isHr || c.isApprover ? {
    noEvidence: flagged('Rated without'), sameRating: flagged('Every item'), selfGap: flagged('Large gap'),
    raters: inconsistentRaters(rs.filter((r) => ['HR', 'APPROVED', ...SHARED].includes(r.status) && typeof r.score?.overall === 'number' && r.uid !== c.ctx.uid).map((r) => ({ managerUid: r.managerByUid || r.managerUid, managerName: r.managerName, overall: r.score.overall }))),
  } : null;
  return ok({
    quality, trend, sopGaps: [...sopMap.values()].sort((a, b) => b.high - a.high || b.problems - a.problems).slice(0, 10), gaps: hideSmall ? [] : gaps, fairness,
    scope: only ? only.join(', ') : 'Whole company', departmentNames,
    cycle, cycles, total: rs.length, status, done: done.length, disputed: rs.filter((r) => r.status === 'DISPUTED').length,
    distribution: hideSmall ? Object.fromEntries(Object.keys(dist).map((k) => [k, 0])) : dist, departments: Array.from(byDept.entries()).map(([d, l]) => ({ department: d, people: l.length, average: l.length >= 3 ? Math.round((l.reduce((a, x) => a + x, 0) / l.length) * 100) / 100 : null })).sort((a, b) => a.department.localeCompare(b.department)),
    criticalFlags: rs.filter((r) => r.score?.criticalBreach).length,
    plans: { active: openPlans.filter((p) => p.status === 'ACTIVE').length, waiting: openPlans.filter((p) => p.status !== 'ACTIVE').length, onHold: openPlans.filter((p) => p.status === 'ON_HOLD').length },
    sopAck: { total: sopsAll.length, acknowledged: sopsAll.filter((x: any) => x.ackAt).length },
    checkins: { month, total: ciMonth.length, done: ciMonth.filter((x) => x.status === 'DONE').length },
    growth: { proposed: growth.filter((g) => g.status === 'PROPOSED').length, active: growth.filter((g) => g.status === 'ACTIVE').length, improvement: growth.filter((g) => g.status === 'ACTIVE' && g.type === 'IMPROVEMENT').length },
    openExceptions: only && !wide ? 0 : logs.filter((x) => x.kind === 'EXCEPTION' && x.status === 'OPEN').length,
    note: 'Department averages appear only for groups of 3 or more, so nobody can work out one person\'s score.',
  });
}

/** Plain observations from the grouped figures. No names ever leave: only counts, department and behaviour names. */
async function insights(c: C, b: any): Promise<Result> {
  const r = (await report(c, {}, { cycle: str(b.cycle, 10), dept: str(b.dept, 80) })).json;
  const plain: string[] = [];
  if (!r.total) plain.push('No reviews yet for this selection.');
  else plain.push(`${r.done} of ${r.total} reviews are finished and shared.`);
  for (const g of r.gaps.slice(0, 3)) plain.push(`${g.behaviour}${g.designation ? ` (${g.designation})` : ''}: average ${g.average} against an expected ${g.expected}. Consider training.`);
  for (const x of r.sopGaps.slice(0, 3)) plain.push(`${x.title}: ${x.problems} problem(s)${x.high ? `, ${x.high} serious` : ''}. Check the process and the training.`);
  if (r.sopAck.total && r.sopAck.acknowledged < r.sopAck.total) plain.push(`${r.sopAck.total - r.sopAck.acknowledged} SOP acknowledgement(s) are still waiting.`);
  if (r.fairness?.noEvidence) plain.push(`${r.fairness.noEvidence} review(s) rate goals without verified work.`);
  const s = await settingsOf(c.cid);
  if (!aiEnabled() || !s.aiOn || !r.total) return ok({ insights: plain, ai: false });
  const data = { total: r.total, done: r.done, distribution: r.distribution, departments: r.departments, trend: r.trend, sopGaps: r.sopGaps, gaps: r.gaps, checkins: r.checkins, sopAck: r.sopAck };
  const out = await aiJson({
    cid: c.cid, feature: 'pm_insights', maxTokens: 600, cacheKey: JSON.stringify(data),
    system: 'You summarise grouped performance figures for HR leadership. Use only the numbers given. No individual people, no guesses about motive, personality or health, no recommendations to discipline anyone. Reply as JSON {"insights":["short sentence", ...]} with at most 5 sentences.',
    user: JSON.stringify(data),
  });
  const list_ = Array.isArray(out.data?.insights) ? out.data.insights.map((x: any) => str(x, 300)).filter(Boolean).slice(0, 5) : [];
  if (!list_.length || unsupportedInference(list_.join(' '))) return ok({ insights: plain, ai: false });
  return ok({ insights: list_, ai: true });
}

// ------------------------------------------------------------------ conduct: a confidential hand-off, never part of a score

/**
 * Performance is not an investigation tool. A manager or HR can only say "this person's conduct needs the separate
 * process". No details are stored here, the person concerned never sees it, and no score changes.
 */
async function conductRaise(c: C, b: any): Promise<Result> {
  const uid = str(b.uid, 120);
  const p = active(c).find((x) => x.uid === uid);
  if (!p || uid === c.ctx.uid || (!isManagerOf(c, uid) && !c.isHr)) return denied('Only the person\'s manager or HR can do this.');
  const to = (await approverUids(c)).filter((x) => x !== uid && x !== c.ctx.uid);
  if (!to.length) return bad('There is no other authorized approver to send this to. Speak to HR directly.');
  await put('log', { id: `conduct_${newId('log')}`, companyId: c.cid, kind: 'CONDUCT', status: 'OPEN', subjectUid: uid, name: p.name, raisedBy: c.who, raisedByUid: c.ctx.uid, on: today() });
  await tell(c, to, 'Confidential: a conduct matter was handed over', `${c.who} asked for the separate conduct process for an employee. Open Performance → HR → Needs attention to see who. Speak to ${c.who} for the details.`);
  return ok({ message: 'Handed over. Tell the approver the details directly; none are stored here.' });
}

const conductFor = async (c: C) => (await list(c.cid, 'log')).filter((x) => x.kind === 'CONDUCT' && x.subjectUid !== c.ctx.uid);

async function conductList(c: C): Promise<Result> {
  if (!c.isApprover) return ok({ items: [] });
  return ok({ items: (await conductFor(c)).sort((a, b) => String(b.on).localeCompare(String(a.on))).map((x) => ({ id: x.id, name: x.name, raisedBy: x.raisedBy, on: x.on, status: x.status })) });
}

async function conductClose(c: C, b: any): Promise<Result> {
  const x = (await conductFor(c)).find((y) => y.id === str(b.id, 160));
  if (!c.isApprover || !x) return notFound('That item');
  await put('log', { ...x, status: 'CLOSED', closedBy: c.who, closedOn: today() });
  return ok({ message: 'Closed.' });
}

async function growthList(c: C, _b: any, q: Record<string, any>): Promise<Result> {
  const uid = str(q.uid, 120);
  if (uid && !canSee(c, uid)) return denied();
  const items = (await list(c.cid, 'growth')).filter((g) => !(g.uid === c.ctx.uid && g.status === 'PROPOSED')).filter((g) => (uid ? g.uid === uid : g.uid === c.ctx.uid || isManagerOf(c, g.uid) || c.isHr)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return ok({ items });
}

export const GROWTH_ROUTES: Record<string, Route> = {
  growth: { method: 'GET', who: 'any', run: (c, b, q) => growthList(c, b, q) },
  'growth-save': { method: 'POST', who: 'any', run: (c, b) => growthSave(c, b) },
  'growth-action': { method: 'POST', who: 'any', run: (c, b) => growthAction(c, b) },
  'growth-hr-review': { method: 'POST', who: 'hr', run: (c, b) => growthHrReview(c, b) },
  'growth-note': { method: 'POST', who: 'any', run: (c, b) => growthNote(c, b) },
  'report-insights': { method: 'POST', who: 'reports', run: (c, b) => insights(c, b) },
  conduct: { method: 'POST', who: 'any', run: (c, b) => conductRaise(c, b) },
  'conduct-list': { method: 'GET', who: 'approver', run: (c) => conductList(c) },
  'conduct-close': { method: 'POST', who: 'approver', run: (c, b) => conductClose(c, b) },
  'growth-close': { method: 'POST', who: 'any', run: (c, b) => growthClose(c, b) },
  'ai-behaviour': { method: 'POST', who: 'any', run: (c, b) => aiBehaviour(c, b) },
  'ai-draft': { method: 'POST', who: 'any', run: (c, b) => aiDraft(c, b) },
  exceptions: { method: 'GET', who: 'hr', run: (c, b, q) => exceptionList(c, b, q) },
  'exception-resolve': { method: 'POST', who: 'hr', run: (c, b) => exceptionResolve(c, b) },
  report: { method: 'GET', who: 'reports', run: (c, b, q) => report(c, b, q) },
};
