/** Client wrappers for the company-admin and platform-admin APIs (api/_lib/tenantAdmin.ts). */
import { collection, onSnapshot, query, where } from './dataStore';
import { db } from './firebase';
import { apiJson } from './apiClient';
import { getCompanyId } from './tenant';
import type { Company, Department } from '../types';
import type { RoleDef } from '../../shared/permissions';

export function subscribeToDepartments(cb: (items: Department[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'departments'), where('companyId', '==', getCompanyId())),
    (snap) => cb(snap.docs.map((d) => d.data() as Department).sort((a, b) => a.name.localeCompare(b.name))),
    (err) => console.warn('[Admin] departments subscription note:', err?.message || err)
  );
}

export function subscribeToRoles(cb: (items: RoleDef[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'roles'), where('companyId', '==', getCompanyId())),
    (snap) =>
      cb(
        snap.docs
          .map((d) => d.data() as RoleDef)
          .sort((a, b) => Number(!!b.isAdmin) - Number(!!a.isAdmin) || a.name.localeCompare(b.name))
      ),
    (err) => console.warn('[Admin] roles subscription note:', err?.message || err)
  );
}

export interface CreateUserInput {
  name: string;
  email: string;
  title?: string;
  departmentId?: string;
  roleIds: string[];
}

export interface CreateUserResult {
  userId: string;
  empId: string;
  emailed: boolean;
  inviteLink?: string;
  /** Set when the account exists but no invite could be sent or linked. */
  inviteError?: string;
}

export const adminApi = {
  createUser: (input: CreateUserInput) => apiJson<CreateUserResult & { success: true }>('/api/tenant/create-user', input),

  importUsers: (rows: { name: string; email: string; department?: string; roles?: string; title?: string }[]) =>
    apiJson<{
      imported: number;
      failed: number;
      results: { row: number; email: string; ok: boolean; error?: string; emailed?: boolean; inviteLink?: string; inviteError?: string }[];
    }>('/api/tenant/import-users', { rows }),

  updateUser: (input: { userId: string; name?: string; email?: string; title?: string; departmentId?: string; roleIds?: string[]; active?: boolean }) =>
    apiJson<{ success: true; emailChanged: boolean; invite?: { emailed: boolean; inviteLink?: string } }>('/api/tenant/update-user', input),

  setExtraPermissions: (userId: string, permissions: string[]) => apiJson<{ success: true; changed: boolean }>('/api/tenant/set-extra-permissions', { userId, permissions }),

  resendInvite: (userId: string) => apiJson<{ emailed: boolean; inviteLink?: string }>('/api/tenant/resend-invite', { userId }),

  saveDepartment: (input: { departmentId?: string; name: string; headUserId?: string }) => apiJson('/api/tenant/save-department', input),
  deleteDepartment: (departmentId: string) => apiJson('/api/tenant/delete-department', { departmentId }),
  syncManagers: () => apiJson<{ success: true; updated: number }>('/api/tenant/sync-managers', {}),

  saveRole: (input: { roleId?: string; name: string; description?: string; permissions: string[]; portal: string }) =>
    apiJson('/api/tenant/save-role', input),
  deleteRole: (roleId: string) => apiJson('/api/tenant/delete-role', { roleId }),
};

export const platformApi = {
  listCompanies: async (): Promise<Company[]> => (await apiJson<{ companies: Company[] }>('/api/tenant/companies')).companies,
  approve: (companyId: string, modules: string[], plan?: string, subscription?: Record<string, unknown>) =>
    apiJson('/api/tenant/approve-company', { companyId, modules, plan, subscription }),
  suspend: (companyId: string) => apiJson('/api/tenant/suspend-company', { companyId }),
  updateModules: (companyId: string, modules: string[], plan?: string) =>
    apiJson('/api/tenant/update-company-modules', { companyId, modules, plan }),
  /** Permanently deletes a company and all its data. Call again while `done` is false (the server works in time-limited chunks). */
  deleteCompany: (companyId: string, confirmName: string) =>
    apiJson<{ success: true; done: boolean; deleted: Record<string, number> }>('/api/tenant/delete-company', { companyId, confirmName }),
};

/** Landing-page wording and search-engine text (platform administrators save; reading is public). */
export interface LandingContentState {
  text: Record<string, string>;
  seo: Record<string, Partial<{ title: string; description: string; ogTitle: string; ogDescription: string; ogImage: string; noindex: boolean }>>;
  updatedAt?: string | null;
  updatedBy?: string | null;
  canUndo?: boolean;
}

export const landingApi = {
  get: () => apiJson<LandingContentState & { success: true }>('/api/tenant/landing-content'),
  save: (body: { text: Record<string, string>; seo: LandingContentState['seo'] }) =>
    apiJson<LandingContentState & { success: true }>('/api/tenant/landing-content-save', body),
  undo: () => apiJson<LandingContentState & { success: true }>('/api/tenant/landing-content-undo', {}),
};

/** Minimal CSV parser (quoted fields, commas, newlines). Header names are matched case-insensitively. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}
