/** The company details given at registration (api/_lib/companyProfileApi.ts). */
import { apiJson } from './apiClient';
import type { CompanyProfile, Problems } from '../../shared/companyProfile';

export interface ProfileResponse { profile: CompanyProfile; saved: boolean; canEdit: boolean }

export const companyApi = {
  get: (companyId?: string) => apiJson<ProfileResponse>('/api/tenant/company-profile-get', { companyId }),
  save: (profile: CompanyProfile, companyId?: string) => apiJson<{ profile: CompanyProfile; problems?: Problems }>('/api/tenant/company-profile-save', { profile, companyId }),
};
