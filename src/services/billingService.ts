/** Client wrappers for plans, billing and company details (api/_lib/billingApi.ts and companyProfileApi.ts). */
import { apiJson } from './apiClient';
import type { BillingDoc, BillingRequest, Plan, PublicPlan, RequestKind, SellerSettings, ServiceState, Subscription } from '../../shared/billing';
import type { CompanyProfile, Problems } from '../../shared/companyProfile';

const call = <T = any>(action: string, body?: unknown) => apiJson<T>(`/api/tenant/${action}`, body);

export interface DocSummary { id: string; kind: BillingDoc['kind']; number: string; date: string; status: BillingDoc['status']; total: number; periodStart: string | null; periodEnd: string | null }

export interface ProductInfo {
  company: { id: string; name: string };
  subscription: null | {
    planName: string; description: string; custom: boolean; state: ServiceState; stateLabel: string; isTrial: boolean; startDate: string; periodStart: string;
    endDate: string; cutoffTime: string; endsAt: string; daysLeft: number; cycle: string; cycleLabel: string; pricePerUser: number; discountPct: number;
    minimumCharge: number; seats: number; planId: string; gstRate: number; cycleAmount: number; gstAmount: number; cycleTotal: number; paymentStatus: string;
  };
  usage: {
    users: { used: number; limit: number }; organisations: { used: number; limit: number };
    aiCalls: { used: number; limit: number; month: string }; storage: { usedBytes: number; limitGb: number };
  };
  modules: { key: string; label: string; about: string; included: boolean }[];
  highlights: string[];
  documents: DocSummary[];
  requests: BillingRequest[];
  plans: PublicPlan[];
  paymentInstructions: string;
}

export interface BillingAccount {
  accountId: string; companyId: string; name: string; organisations: number; status: string; subscription: Subscription | null; state: ServiceState | null;
  usersUsed: number | null; planOutOfDate: boolean; requestedAtSignup: { planId: string; planName: string; cycle: string; seats: number } | null;
}
export interface BillingOverview {
  plans: Plan[]; seller: SellerSettings; sellerGaps: string[]; accounts: BillingAccount[]; requests: BillingRequest[]; documents: BillingDoc[];
}

export const billingApi = {
  info: () => call<ProductInfo>('billing-info'),
  document: async (docId: string) => (await call<{ document: BillingDoc }>('billing-doc', { docId })).document,
  request: (input: { kind: RequestKind; planId?: string; cycle?: string; seats?: number; note?: string }) => call('billing-request', input),
  withdraw: (requestId: string) => call('billing-request-withdraw', { requestId }),
  overview: () => call<BillingOverview>('billing-admin'),
  /** Platform administrator actions: billing-<action>. */
  admin: <T = any>(action: string, body: unknown) => call<T>(`billing-${action}`, body),
};

export interface ProfileResponse {
  logo?: string;
  profile: CompanyProfile; saved: boolean; canEdit: boolean; canUseForLeave: boolean;
  requested: BillingAccount['requestedAtSignup'];
}

export const companyApi = {
  get: (companyId?: string) => call<ProfileResponse>('company-profile-get', { companyId }),
  save: (profile: CompanyProfile, companyId?: string) => call<{ profile: CompanyProfile; problems?: Problems }>('company-profile-save', { profile, companyId }),
  branchLeave: (branchId: string, use: boolean) => call<{ profile: CompanyProfile }>('company-branch-leave', { branchId, use }),
  saveLogo: (logo: string, companyId?: string) => call<{ logo: string }>('company-logo-save', { logo, companyId }),
};
