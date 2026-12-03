/** Supporting records: company registration details, uploads, email limits, profile photos and Ask HR. */
import { collection, defineSchema, reqStr, tenant, Mixed } from './helpers.js';

export const support = {
  companyProfiles: collection(
    'Registration details of a company: contact mobile, head office, branches and GSTIN. Document id = company id.',
    defineSchema({ ...tenant, mobile: Mixed, headOffice: Mixed, branches: [Mixed], gstin: String, updatedAt: String }),
  ),
  storageUploads: collection(
    "Document files saved on the server's disk and the company that owns each one.",
    defineSchema({ ...tenant, fileId: reqStr, sizeBytes: Number, uploadedAt: String }),
  ),
  emailQuota: collection('Server-only: how many emails a person has sent from the browser this hour.', defineSchema({ ...tenant, uid: String, hour: Mixed, used: Number })),
  employeeProfiles: collection(
    'Older home of profile photos, read as a fallback. Document id = employee uid.',
    defineSchema({ ...tenant, uid: String, photo: String, updatedAt: String, updatedBy: String }),
  ),
  assistantLogs: collection('Ask HR questions and answers (for quality and cost review).', defineSchema({ ...tenant, uid: String, at: String })),
  assistantUsage: collection('Ask HR usage counters per person and day.', defineSchema({ ...tenant })),
  aiUsage: collection('AI calls per company and month. Document id = companyId_YYYY-MM.', defineSchema({ companyId: String })),
  agentWatchLog: collection('Daily watcher summaries Ask HR sent to a person (one per person per day). Server-only.', defineSchema({ ...tenant, uid: reqStr, date: String, seen: Boolean })),
};
