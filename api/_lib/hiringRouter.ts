/**
 * One router for everything under /api/recruitment/<action>.
 *
 * Vercel's Hobby plan allows 12 serverless functions and the app was at the limit, so the hiring routes now share one
 * function (api/recruitment/[action].ts) and are told apart by the action name:
 *
 *   config, overview, sheet-data, ai-evaluation, jd-save, jd-delete   Talent Acquisition overview and job descriptions
 *   app-<action>                                                       candidate applications (was /api/applications/<action>)
 *   careers-publish                                                    publish an approved requisition (was /api/careers/publish)
 *   generate-jd                                                        AI job description draft (was /api/requisitions/generate-jd)
 *   budget-list, budget-save, budget-check, req-founder-approve        department hiring budgets, budget check, founder approval + Position ID
 *   jdlib-*, post-*, ref-*, cand-*, resume-extract, score-*             JD library, posting tracker, referrals, candidate fields, scoring (pipelineApi.ts)
 *   slotplan-*, book-*                                                  saved interview slots and candidate booking links (bookingApi.ts)
 *   meetlink-get / meetlink-save                                        the company's saved default meeting link (meetLinkApi.ts)
 *   fb-public-*                                                         outside interviewers' feedback links (interviewApi.ts)
 *   hupdates-*                                                          a person's in-app hiring updates (hiringUpdatesApi.ts)
 *   screen-*, assess-*, int-*, pipe-board                               screening, assessments, interviews, feedback (interviewApi.ts)
 *   joining-board, asset-*, kit-*, it-set                                joiner checklist, asset register, welcome kit (joiningApi.ts)
 *   ai-*, dup-*                                                         recruitment AI: resume reading, duplicates, comparison, recommendation, drafts (aiHiringApi.ts)
 *   scrlink-*                                                           candidate screening link: form, available slots, status (screeningLinkApi.ts)
 *   website-sync                                                        home company only: copy website candidates into stored applications
 *   hiring-daily, integrations                                          the one daily cron job, and which outside connections are switched on
 *   google-*                                                           per-company Google Calendar / Meet connection (googleCalendar.ts)
 *   hdash                                                               founder hiring dashboard (analyticsApi.ts)
 *   followup-*                                                          automatic reminders, off until switched on (followUpApi.ts)
 *   qrule-*                                                             quick rules for new applications (quickRulesApi.ts)
 *   ref-invite, ref-invite-get, ref-invite-submit                       refer by email: the friend applies through a private link (referralInviteApi.ts)
 *   careers-state, careers-save, careers-public-*, careers-resume-file  public careers page, off until published (careersPageApi.ts)
 *   flow-*                                                              hiring flow builder: custom steps from applicant to onboarding, tasks, stuck applicants (flowApi.ts)
 *   offer-*, hcost-*                                                    salary approval, offer pack, acceptance, hiring costs (offerApi.ts)
 *
 * New hiring features (budgets, posting tracker, screening, interviews ...) are added here as further actions, so they never
 * need another serverless function. Shared by server.ts (local) and api/recruitment/[action].ts (Vercel).
 */
import { authErrorResponse, requirePermission, featureGate } from './authContext.js';
import { routeApplications } from './applicationsApi.js';
import { routeRecruitment } from './recruitmentApi.js';
import { publishForCompany } from './careersPublisher.js';
import { generateJobDescription } from './jdGenerator.js';
import { routeHiringBudget } from './hiringBudgetApi.js';
import { routePipeline } from './pipelineApi.js';
import { routeInterview } from './interviewApi.js';
import { routeOffer } from './offerApi.js';
import { routeSkillTest } from './skillTestApi.js';
import { routeJoining } from './joiningApi.js';
import { routeAnalytics } from './analyticsApi.js';
import { routeAiHiring } from './aiHiringApi.js';
import { routeScreeningLink, sweepScreeningLinks } from './screeningLinkApi.js';
import { routeFlow, sweepFlows } from './flowApi.js';
import { routeFollowUps, runFollowUpsAll } from './followUpApi.js';
import { routeQuickRules } from './quickRulesApi.js';
import { routeBooking, sweepBookings } from './bookingApi.js';
import { routeHiringUpdates } from './hiringUpdatesApi.js';
import { routeMeetLink } from './meetLinkApi.js';
import { routeCareersPage } from './careersPageApi.js';
import { routeReferralInvite } from './referralInviteApi.js';
import { sweepOffers } from './offerApi.js';
import { sweepProbation, sweepQuarterly } from './talentCycleApi.js';
import { sendDueReminders } from './interviewApi.js';
import { integrationStatus } from './integrations.js';
import { routeGoogle, googleStatus } from './googleCalendar.js';
import { syncWebsiteApplications, sweepWebsiteApplications } from './homeSync.js';

export interface HiringRequest {
  method: string;
  action: string;
  query: Record<string, any>;
  body?: any;
  headers: Record<string, any>;
  /** Public origin of this deployment (used for links the applications screens hand out). */
  origin?: string;
}

export type HiringResult = { status: number; json: any };

const APP_PREFIX = 'app-';

export async function routeHiring(r: HiringRequest): Promise<HiringResult> {
  const action = String(r.action || '');

  // The daily job and the pages candidates open carry no signed-in company user, so the check passes them by.
  const gated = action === 'hiring-daily' ? null : await featureGate(r.headers, 'hiring');
  if (gated) return gated;

  // Candidate applications: app-list, app-add, app-import ...
  if (action.startsWith(APP_PREFIX)) {
    return routeApplications({
      method: r.method,
      action: action.slice(APP_PREFIX.length),
      query: r.query,
      body: r.body,
      headers: r.headers,
      origin: r.origin,
    });
  }

  if (action === 'careers-publish') {
    if (r.method !== 'POST') return { status: 405, json: { success: false, error: 'Method not allowed. Use POST.' } };
    return publishForCompany(r.headers, r.body);
  }

  if (action === 'generate-jd') {
    if (r.method !== 'POST') return { status: 405, json: { success: false, error: 'Method not allowed' } };
    try {
      await requirePermission(r.headers, 'req.manage_jd');
      const body = r.body && typeof r.body === 'object' ? r.body : {};
      if (!body.positionTitle || !body.departmentName) {
        return { status: 400, json: { success: false, error: 'positionTitle and departmentName are required' } };
      }
      const result = await generateJobDescription(body);
      return { status: 200, json: { success: true, ...result } };
    } catch (err: any) {
      const known = authErrorResponse(err);
      if (known) return { status: known.status, json: known.json };
      console.error('[Hiring] generate-jd error:', err);
      return { status: 500, json: { success: false, error: err?.message || 'Failed to generate job description' } };
    }
  }

  // The one daily job (Vercel cron, GET with CRON_SECRET): offer reminders and expiry, probation and quarterly reminders, interview reminders.
  if (action === 'hiring-daily') {
    const secret = (process.env.CRON_SECRET || '').trim();
    const auth = String(r.headers?.authorization || r.headers?.Authorization || '');
    if (!secret || auth !== `Bearer ${secret}`) return { status: 401, json: { success: false, error: 'Not allowed.' } };
    const out: Record<string, any> = {};
    for (const [name, fn] of [['offers', sweepOffers], ['probation', sweepProbation], ['quarterly', sweepQuarterly], ['interviews', () => sendDueReminders()], ['screeningLinks', sweepScreeningLinks], ['websiteCandidates', sweepWebsiteApplications], ['hiringFlows', sweepFlows], ['followUps', runFollowUpsAll], ['bookings', sweepBookings]] as const) {
      try { out[name] = await (fn as () => Promise<any>)(); } catch (e: any) { out[name] = { error: e?.message || 'failed' }; }
    }
    return { status: 200, json: { success: true, ...out } };
  }

  // Home company only: copy the website's candidates into the stored candidate records the pipeline tabs use.
  if (action === 'website-sync') {
    if (r.method !== 'POST') return { status: 405, json: { success: false, error: 'Method not allowed. Use POST.' } };
    try {
      const ctx = await requirePermission(r.headers, 'app.manage');
      if (!ctx.companyId) return { status: 403, json: { success: false, error: 'Open this as a company user.' } };
      return { status: 200, json: { success: true, ...(await syncWebsiteApplications(ctx.companyId)) } };
    } catch (err: any) {
      const known = authErrorResponse(err);
      if (known) return { status: known.status, json: known.json };
      return { status: 500, json: { success: false, error: err?.message || 'Could not bring in website candidates.' } };
    }
  }

  const google = await routeGoogle({ method: r.method, action, query: r.query, body: r.body, headers: r.headers, origin: r.origin });
  if (google) return google;

  if (action === 'integrations') {
    try {
      const ctx = await requirePermission(r.headers, 'app.manage');
      const g = ctx.companyId ? await googleStatus(ctx.companyId) : null;
      return { status: 200, json: { success: true, integrations: integrationStatus(g) } };
    } catch (err: any) {
      const known = authErrorResponse(err);
      if (known) return { status: known.status, json: known.json };
      return { status: 500, json: { success: false, error: 'Failed.' } };
    }
  }

  // Department hiring budgets, the budget check and the founder's approval (see hiringBudgetApi.ts).
  const budget = await routeHiringBudget({ method: r.method, action, query: r.query, body: r.body, headers: r.headers });
  if (budget) return budget;

  // JD library, posting tracker, referrals, candidate fields, resume reading and scoring (pipelineApi.ts), then screening,
  // assessments, interviews and feedback (interviewApi.ts).
  const pipe = { method: r.method, action, query: r.query, body: r.body, headers: r.headers, origin: r.origin };
  const flow = await routeFlow(pipe);
  if (flow) return flow;
  const followUps = await routeFollowUps(pipe);
  if (followUps) return followUps;
  const quickRules = await routeQuickRules(pipe);
  if (quickRules) return quickRules;
  const booking = await routeBooking(pipe);
  if (booking) return booking;
  const updates = await routeHiringUpdates(pipe);
  if (updates) return updates;
  const meetLink = await routeMeetLink(pipe);
  if (meetLink) return meetLink;
  const refInvite = await routeReferralInvite(pipe);
  if (refInvite) return refInvite;
  const careersPage = await routeCareersPage(pipe);
  if (careersPage) return careersPage;
  const stest = await routeSkillTest(pipe);
  if (stest) return stest;
  const pipeline = (await routePipeline(pipe)) || (await routeInterview(pipe)) || (await routeOffer(pipe)) || (await routeJoining(pipe)) || (await routeAnalytics(pipe)) || (await routeAiHiring(pipe)) || (await routeScreeningLink(pipe));
  if (pipeline) return pipeline;

  // Everything else is the Talent Acquisition overview / job description router.
  return routeRecruitment({ method: r.method, action, query: r.query, body: r.body, headers: r.headers });
}
