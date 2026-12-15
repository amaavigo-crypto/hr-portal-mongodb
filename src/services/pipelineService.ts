import { apiJson } from './apiClient';

const base = '/api/recruitment/';
const get = <T = any>(action: string, params: Record<string, string | undefined> = {}) => {
  const qs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
  return apiJson<T>(`${base}${action}${qs ? `?${qs}` : ''}`);
};
const post = <T = any>(action: string, body: unknown = {}) => apiJson<T>(`${base}${action}`, body);

/** Everything the hiring pipeline screens call. One method per server action in api/_lib/pipelineApi.ts and interviewApi.ts. */
export const pipelineService = {
  // JD library
  jdLib: () => get('jdlib-list'),
  jdLibSave: (b: unknown) => post('jdlib-save', b),
  jdLibDelete: (id: string) => post('jdlib-delete', { id }),
  // postings
  postKit: (requisitionId: string) => get('post-kit', { requisitionId }),
  postings: (requisitionId?: string) => get('post-list', { requisitionId }),
  postSave: (b: unknown) => post('post-save', b),
  postDelete: (id: string) => post('post-delete', { id }),
  // referrals
  refJobs: () => get('ref-jobs'),
  refSubmit: (b: unknown) => post('ref-submit', b),
  refList: () => get('ref-list'),
  refInvite: (b: { requisitionId: string; email: string; name?: string; note?: string }) => post('ref-invite', b),
  // candidates
  board: () => get('pipe-board'),
  candidate: (applicationId: string) => get('cand-detail', { applicationId }),
  candSave: (b: unknown) => post('cand-save', b),
  extractResume: (applicationId: string) => post('resume-extract', { applicationId }),
  // scoring
  scoreSettings: () => get('score-settings'),
  scoreSettingsSave: (weights: unknown) => post('score-settings-save', { weights }),
  scoreRate: (b: unknown) => post('score-rate', b),
  // screening and assessments
  screenSave: (b: unknown) => post('screen-save', b),
  assessAssign: (b: unknown) => post('assess-assign', b),
  assessResult: (b: unknown) => post('assess-result', b),
  // Google Calendar / Meet connection (one per company)
  googleStatus: () => get('google-status'),
  googleConnect: () => post('google-connect'),
  googleDisconnect: () => post('google-disconnect'),
  // interviews
  interviews: (applicationId?: string) => get('int-list', { applicationId }),
  schedule: (b: unknown) => post('int-schedule', b),
  reschedule: (b: unknown) => post('int-reschedule', b),
  cancel: (id: string, reason: string) => post('int-cancel', { id, reason }),
  skipInterviewer: (id: string, uid: string, reason: string) => post('int-panel-skip', { id, uid, reason }),
  feedback: (interviewId: string) => get('int-feedback-get', { interviewId }),
  submitFeedback: (interviewId: string, scorecard: unknown) => post('int-feedback-submit', { interviewId, scorecard }),
  aiSummary: (id: string) => post('int-ai-summary', { id }),
  sendReminders: () => post('int-send-reminders'),
  // candidate and job details for the people on an interview
  brief: (interviewId: string) => get('int-brief', { interviewId }),
  // meet link automation: saved slots and the candidate's booking links
  slotPlans: () => get('slotplan-list'),
  slotPlanSave: (b: unknown) => post('slotplan-save', b),
  slotPlanDelete: (id: string) => post('slotplan-delete', { id }),
  bookings: (applicationId: string) => get('book-list', { applicationId }),
  bookCreate: (b: unknown) => post('book-create', b),
  bookResend: (id: string) => post('book-resend', { id }),
  bookClose: (id: string) => post('book-close', { id }),
  // the company's saved default meeting link
  meetLink: () => get('meetlink-get'),
  meetLinkSave: (link: string) => post('meetlink-save', { link }),
  // my hiring updates (under the bell)
  updates: () => get('hupdates-list'),
  updatesRead: (b: { ids?: string[]; all?: boolean }) => post('hupdates-read', b),
};

/** The two pages that work without signing in. The long token in the link is what gives access. */
export const publicHiringService = {
  booking: (token: string) => get('book-public-get', { token }),
  pick: (token: string, slot: string) => post('book-public-pick', { token, slot }),
  feedbackPage: (token: string) => get('fb-public-get', { token }),
  sendFeedback: (token: string, scorecard: unknown) => post('fb-public-submit', { token, scorecard }),
};
