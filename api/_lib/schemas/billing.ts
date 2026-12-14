/**
 * Plans and billing (api/_lib/billingApi.ts) and the details a company gives when it registers.
 * All server-only. Invoices carry no `companyId`, so deleting a company never deletes its tax records.
 */
import { collection, defineSchema, oneOf, reqBool, reqNum, reqStr, Mixed, stamps, tenant } from './helpers.js';

export const billing = {
  companyProfiles: collection(
    'Registration details of a company: contact mobile, head office, branches, GSTIN and the plan asked for. Document id = company id.',
    defineSchema({ ...tenant, mobile: Mixed, headOffice: Mixed, branches: [Mixed], gstin: String, requested: Mixed, updatedAt: String }),
  ),
  plans: collection(
    'A plan the platform admin sells: price per user, minimum charge, setup fee, billing cycles, modules, limits, trial and pricing-page text.',
    defineSchema({
      id: String, name: reqStr, description: String, pricePerUser: reqNum, minimumCharge: Number, setupFee: Number, cycles: [Mixed],
      features: [String], limits: Mixed, trialDays: Number, trialFeatures: [String], highlights: [String],
      active: reqBool, isPublic: Boolean, popular: Boolean, archived: Boolean, order: Number, ...stamps,
    }),
  ),
  subscriptions: collection(
    "An account's own copy of a plan's terms, with seats bought and the end date. Document id = account id.",
    defineSchema({
      id: String, accountId: reqStr, primaryCompanyId: reqStr, planId: String, terms: Mixed, custom: Boolean,
      status: oneOf(['TRIAL', 'ACTIVE'], true), cycle: reqStr, seats: reqNum, startDate: String, periodStart: String, endDate: reqStr,
      cutoffTime: String, setupFeeCharged: Boolean, remindersSent: [String], ...stamps,
    }),
  ),
  billingDocs: collection(
    'Payment requests and GST tax invoices. `billedCompanyId` is the company they are addressed to.',
    defineSchema({
      id: String, kind: oneOf(['PAYMENT_REQUEST', 'TAX_INVOICE'], true), number: reqStr, date: reqStr, accountId: reqStr, billedCompanyId: reqStr,
      status: oneOf(['DUE', 'PAID', 'CANCELLED'], true), lines: [Mixed], tax: Mixed, sacCode: String, seller: Mixed, buyer: Mixed,
      periodStart: String, periodEnd: String, applies: Mixed, requestDocId: String, invoiceDocId: String, paidOn: String, paymentReference: String, createdAt: String,
    }, [[{ accountId: 1, createdAt: -1 }]]),
  ),
  billingRequests: collection(
    "A company administrator's request for a plan, an upgrade, more users or a renewal. Nothing changes until the platform admin acts.",
    defineSchema({
      id: String, accountId: reqStr, fromCompanyId: reqStr, companyName: String, kind: reqStr, planId: String, planName: String, cycle: String,
      seats: Number, note: String, status: oneOf(['OPEN', 'APPROVED', 'DECLINED', 'WITHDRAWN'], true), reply: String, invoiceId: String,
      createdAt: String, createdBy: String, closedAt: String,
    }, [[{ accountId: 1 }]]),
  ),
  platformSettings: collection(
    "Platform-wide settings: the billing company's details (`billing`) and invoice number counters (`counter_<prefix>_<year>`).",
    defineSchema({ legalName: String, address: String, state: String, gstin: String, email: String, gstRate: Number, sacCode: String, invoicePrefix: String, paymentInstructions: String, last: Number }),
  ),
  companyUsage: collection(
    'File storage a company uses, measured now and then (api/_lib/usage.ts). Document id = company id.',
    defineSchema({ ...tenant, storageBytes: Number, measuredAt: String }),
  ),
  storageUploads: collection(
    "Sizes of document files saved on the server's disk, so they count towards storage.",
    defineSchema({ ...tenant, fileId: reqStr, sizeBytes: Number, uploadedAt: String }),
  ),
};
