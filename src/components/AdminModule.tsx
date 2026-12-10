import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Building2, CalendarDays, CheckCircle2, Copy, History, Loader2, Mail, Network, Pencil, Plus, ShieldCheck, Trash2, Upload, UserPlus, Users, X, Info, MapPin } from 'lucide-react';
import { CompanyDetails } from './company/CompanyDetails';
import { ProductInfo } from './billing/ProductInfo';
import type { Company, Department, User } from '../types';
import { adminApi, parseCsv, subscribeToDepartments, subscribeToRoles } from '../services/adminService';
import { pipelineService } from '../services/pipelineService';
import { firestoreService } from '../services/firestoreService';
import { PERMISSIONS, hasPerm, type RoleDef } from '../../shared/permissions';
import { ToastProvider, useToast } from './leave/ui';
import { DirectoryTab } from './lifecycle/DirectoryTab';
import { AuditTrailModule } from './AuditTrailModule';
import { EmailSenderCard, readMailFlash } from './EmailSenderCard';

import { OrganisationsTab } from './OrganisationsTab';
import { NotificationDrawer } from './NotificationDrawer';
import { toNameCase } from '../../shared/nameCase';
import { AddPersonWizard } from './admin/AddPersonWizard';

type Tab = 'users' | 'departments' | 'roles' | 'integrations' | 'orgchart' | 'company' | 'audit' | 'product' | 'organisations';

/** Set by App.tsx when Google sends the browser back to /?google=... after the connect screen. */
const readGoogleFlash = (): { result: string; reason: string } | null => {
  try { const v = sessionStorage.getItem('googleFlash'); return v ? JSON.parse(v) : null; } catch { return null; }
};

const input =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#6A3DE8] focus:outline-none focus:ring-2 focus:ring-[#6A3DE8]/20';
const primaryBtn =
  'inline-flex items-center gap-2 rounded-xl bg-[#6A3DE8] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#5243BE] disabled:opacity-60';
const ghostBtn =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

const PORTALS = [
  { value: 'EMPLOYEE', label: 'Employee portal', hint: 'Reads and acknowledges documents' },
  { value: 'CREATOR', label: 'HR portal', hint: 'Creates documents, runs hiring' },
  { value: 'REVIEWER', label: 'Approver portal', hint: 'Reviews and approves' },
];

const Modal: React.FC<{ title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }> = ({ title, onClose, wide, children }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={onClose}>
    <div
      className={`max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-white p-5 shadow-xl ${wide ? 'max-w-2xl' : 'max-w-md'}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-black text-slate-900">{title}</h3>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

const Banner: React.FC<{ kind: 'error' | 'success'; children: React.ReactNode }> = ({ kind, children }) => (
  <div
    className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs font-medium ${
      kind === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
    }`}
  >
    {kind === 'error' ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
    <div className="min-w-0 break-words">{children}</div>
  </div>
);

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

interface Props {
  currentUser: User;
  company: Company;
}

export const AdminModule: React.FC<Props> = ({ currentUser, company }) => {
  const [emailOpen, setEmailOpen] = useState(false);
  const perms = currentUser.perms;
  const canUsers = hasPerm(perms, 'users.manage');
  const canDepts = hasPerm(perms, 'departments.manage');
  const canRoles = hasPerm(perms, 'roles.manage');
  const canIntegrations = !!currentUser.isCompanyAdmin;
  const canOrgs = !!currentUser.isGroupAdmin;

  // The chart is read-only company structure, so it comes with any other admin tab; it does not open Administration by itself.
  const canOrgChart = canUsers || canDepts || canRoles || canIntegrations;
  // Company details: the company admin edits them; HR chooses which branches are leave locations.
  const canCompany = !!currentUser.isCompanyAdmin || (canOrgChart && hasPerm(perms, 'leave.manage'));
  // Plan and billing information is for the company administrator only (the server checks too).
  const canProduct = !!currentUser.isCompanyAdmin;
  // The server only gives the audit trail to company administrators.
  const canAudit = !!currentUser.isCompanyAdmin;

  const tabs = useMemo(
    () => [
      canUsers && { key: 'users' as Tab, label: 'People', icon: <Users className="h-3.5 w-3.5" /> },
      canDepts && { key: 'departments' as Tab, label: 'Departments', icon: <Building2 className="h-3.5 w-3.5" /> },
      canRoles && { key: 'roles' as Tab, label: 'Roles & permissions', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
      canIntegrations && { key: 'integrations' as Tab, label: 'Integrations', icon: <CalendarDays className="h-3.5 w-3.5" /> },
      canOrgChart && { key: 'orgchart' as Tab, label: 'Org chart', icon: <Network className="h-3.5 w-3.5" /> },
      canCompany && { key: 'company' as Tab, label: 'Company details', icon: <MapPin className="h-3.5 w-3.5" /> },
      canAudit && { key: 'audit' as Tab, label: 'Audit trail', icon: <History className="h-3.5 w-3.5" /> },
      canProduct && { key: 'product' as Tab, label: 'Product info', icon: <Info className="h-3.5 w-3.5" /> },
      canOrgs && { key: 'organisations' as Tab, label: 'Organisations', icon: <Building2 className="h-3.5 w-3.5" /> },
    ].filter(Boolean) as { key: Tab; label: string; icon: React.ReactNode }[],
    [canUsers, canDepts, canRoles, canIntegrations, canOrgChart, canCompany, canAudit, canProduct, canOrgs]
  );
  const [tab, setTab] = useState<Tab>(() => ((readGoogleFlash() || readMailFlash()) && canIntegrations ? 'integrations' : tabs[0]?.key || 'users'));

  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<RoleDef[]>([]);

  useEffect(() => {
    const offs = [
      firestoreService.subscribeToEmployees(setUsers),
      subscribeToDepartments(setDepartments),
      subscribeToRoles(setRoles),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  if (!tabs.length) {
    return <div className="p-6 text-sm text-slate-500">You do not have access to administration.</div>;
  }

  return (
    <ToastProvider>
    <div className="min-w-0 flex-1 space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900">Administration</h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Manage people, departments and roles for <b>{company.name}</b>.
          </p>
        </div>
        <button type="button" onClick={() => setEmailOpen(true)} className={ghostBtn} title="Send a test email and check the email settings">
          <Mail className="h-3.5 w-3.5" /> Email delivery
        </button>
      </div>
      <NotificationDrawer isOpen={emailOpen} onClose={() => setEmailOpen(false)} />

      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-bold">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${tab === t.key ? 'bg-[#6A3DE8] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'users' && canUsers && <PeopleTab users={users} departments={departments} roles={roles} currentUser={currentUser} />}
      {tab === 'departments' && canDepts && <DepartmentsTab users={users} departments={departments} />}
      {tab === 'roles' && canRoles && <RolesTab roles={roles} users={users} company={company} currentUser={currentUser} />}
      {tab === 'integrations' && canIntegrations && <IntegrationsTab />}
      {tab === 'orgchart' && canOrgChart && <DirectoryTab chartOnly canManage={currentUser.isCompanyAdmin || hasPerm(perms, 'lifecycle.manage')} />}
      {tab === 'company' && canCompany && <CompanyDetails />}
      {tab === 'audit' && canAudit && <AuditTrailModule />}
      {tab === 'product' && canProduct && <ProductInfo />}
      {tab === 'organisations' && canOrgs && <OrganisationsTab />}
    </div>
    </ToastProvider>
  );
};

// ----------------------------------------------------------------------------- Integrations

const GOOGLE_REASONS: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled.',
  expired: 'The sign-in took too long. Please press Connect again.',
  scope: 'The calendar permission was not granted. When Google asks, tick the box that lets this app manage calendar events.',
  norefresh: 'Google did not give a lasting connection. Press Connect again and accept every permission.',
  notready: 'Google is not set up on this deployment yet. The platform owner must add the Google settings first.',
  company: 'Your company is not active.',
};

/** One meeting room for the whole company, until Google or Teams makes a new link for every interview. */
export const DefaultMeetingLink: React.FC = () => {
  const [st, setSt] = useState<{ link: string; automatic: '' | 'google' | 'teams'; gapMinutes: number } | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => { pipelineService.meetLink().then((r: any) => { setSt(r); setValue(r.link || ''); }).catch((e) => setFlash({ kind: 'error', text: message(e) })); }, []);
  const save = async (link: string) => {
    setBusy(true); setFlash(null);
    try {
      const r: any = await pipelineService.meetLinkSave(link);
      setSt(r); setValue(r.link || '');
      setFlash({ kind: 'success', text: r.link ? 'Saved. New video interviews can use this link.' : 'The default meeting link was removed.' });
    } catch (e) { setFlash({ kind: 'error', text: message(e) }); } finally { setBusy(false); }
  };
  return (
    <>
      {flash && <Banner kind={flash.kind}>{flash.text}</Banner>}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="text-sm font-black text-slate-900">Default meeting link</div>
        <p className="mt-1 max-w-2xl text-xs text-slate-500">
          Paste one Google Meet, Zoom or Teams link. A video interview uses it when no other link is typed, so you do not have to make a link each time.
        </p>
        {st?.automatic && <p className="mt-2 text-xs font-semibold text-amber-700">Not in use now: {st.automatic === 'google' ? 'Google Calendar' : 'Teams'} is set up, so the app does not fill in this link.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input className={`${input} max-w-md flex-1`} aria-label="Default meeting link" placeholder="https://meet.google.com/abc-defg-hij" value={value} maxLength={300} disabled={!st} onChange={(e) => setValue(e.target.value)} />
          <button className={primaryBtn} disabled={busy || !st || !value.trim() || value.trim() === st.link} onClick={() => save(value.trim())}>Save link</button>
          {st?.link && <a className={ghostBtn} href={st.link} target="_blank" rel="noreferrer">Test saved link</a>}
          {st?.link && <button className={ghostBtn} disabled={busy} onClick={() => { if (window.confirm('Remove the default meeting link? Invites already sent keep it. Booking links that have no other link will ask HR for one.')) void save(''); }}>Remove</button>}
        </div>
        <p className="mt-3 max-w-2xl text-[11px] text-amber-700">
          Everyone shares this one room. Turn on the waiting room (or "ask to join") in your meeting app, and check that interviewers can let people in. The app keeps {st?.gapMinutes ?? 15} minutes between interviews that use this link, but it cannot see other meetings in the room or interviews that run late.
        </p>
      </div>
    </>
  );
};

const IntegrationsTab: React.FC = () => {
  const [st, setSt] = useState<{ platformReady: boolean; connected: boolean; needsReconnect: boolean; email: string; connectedAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const load = async () => { try { setSt(await pipelineService.googleStatus()); } catch (e) { setFlash({ kind: 'error', text: message(e) }); } };
  useEffect(() => {
    const f = readGoogleFlash();
    if (f) {
      try { sessionStorage.removeItem('googleFlash'); } catch { /* nothing to clear */ }
      setFlash(f.result === 'connected' ? { kind: 'success', text: 'Google Calendar is connected. Video interviews now get a Google Meet link automatically.' } : { kind: 'error', text: GOOGLE_REASONS[f.reason] || 'Google Calendar could not be connected. Please try again.' });
    }
    load();
  }, []);
  const connect = async () => {
    setBusy(true); setFlash(null);
    try { const r = await pipelineService.googleConnect(); window.location.href = r.url; } catch (e) { setFlash({ kind: 'error', text: message(e) }); setBusy(false); }
  };
  const disconnect = async () => {
    if (!window.confirm('Disconnect Google Calendar? New interviews will go back to pasted meeting links. Existing events stay in Google.')) return;
    setBusy(true); setFlash(null);
    try { await pipelineService.googleDisconnect(); await load(); setFlash({ kind: 'success', text: 'Google Calendar is disconnected.' }); } catch (e) { setFlash({ kind: 'error', text: message(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      {flash && <Banner kind={flash.kind}>{flash.text}</Banner>}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-black text-slate-900">Google Calendar and Google Meet</div>
            <p className="mt-1 max-w-xl text-xs text-slate-500">
              Connect the Google account that should own your interviews (for example hr@yourcompany.com). When HR schedules a video interview, a calendar event with a
              Google Meet link is created on that account, and the candidate, interviewers and guests get the schedule email. Without it, HR pastes a meeting link as before.
            </p>
            {st && (
              <p className="mt-2 text-xs font-semibold">
                {st.connected ? <span className="text-emerald-700">Connected as {st.email || 'a Google account'}</span>
                  : st.needsReconnect ? <span className="text-amber-700">The connection stopped working. Connect again.</span>
                  : !st.platformReady ? <span className="text-slate-500">Not available yet: the platform owner has not set up Google for this deployment.</span>
                  : <span className="text-slate-500">Not connected</span>}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            {st?.connected ? (
              <button className={ghostBtn} disabled={busy} onClick={disconnect}>Disconnect</button>
            ) : (
              <button className={primaryBtn} disabled={busy || !st?.platformReady} onClick={connect}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarDays className="h-3.5 w-3.5" />} {st?.needsReconnect ? 'Connect again' : 'Connect Google Calendar'}
              </button>
            )}
          </div>
        </div>
        <p className="mt-3 text-[11px] text-slate-400">We ask Google only for permission to create and change calendar events. The connection can be removed here at any time, or from your Google account's security page.</p>
      </div>
      <EmailSenderCard />
      <DefaultMeetingLink />
    </div>
  );
};

// ----------------------------------------------------------------------------- People

const PeopleTab: React.FC<{ users: User[]; departments: Department[]; roles: RoleDef[]; currentUser: User }> = ({
  users, departments, roles, currentUser,
}) => {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [flash, setFlash] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => !q || [u.name, u.email, u.empId, u.departmentName, ...(u.roleNames || [])].join(' ').toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [users, search]);

  const toast = useToast();
  const resend = async (u: User) => {
    try {
      const r = await adminApi.resendInvite(u.id);
      if (r.emailed) {
        toast?.(`Invite sent to ${u.email}.`);
      } else {
        // The email did not go out, so the person sharing the link still needs it: keep this toast until dismissed.
        const link = r.inviteLink || '';
        toast?.(`The email to ${u.name} could not be sent. Share the invite link with them instead.`, 'error', {
          sticky: true,
          action: link ? { label: 'Copy invite link', onClick: () => { navigator.clipboard?.writeText(link); toast?.('Invite link copied.'); } } : undefined,
        });
      }
    } catch (e) {
      toast?.(message(e), 'error');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input className={`${input} max-w-xs`} placeholder="Search people..." value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="flex gap-2">
          <button className={ghostBtn} onClick={() => setShowImport(true)}>
            <Upload className="h-3.5 w-3.5" /> Import CSV
          </button>
          <button className={primaryBtn} onClick={() => setEditing('new')}>
            <UserPlus className="h-3.5 w-3.5" /> Add person
          </button>
        </div>
      </div>

      {flash && <Banner kind={flash.kind}>{flash.text}</Banner>}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-black uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Person</th>
              <th className="px-3 py-2.5">ID</th>
              <th className="px-3 py-2.5">Department</th>
              <th className="px-3 py-2.5">Roles</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50/60">
                <td className="px-3 py-2.5">
                  <div className="font-bold text-slate-900">{u.name}</div>
                  <div className="text-slate-500">{u.email}</div>
                </td>
                <td className="px-3 py-2.5 font-mono text-slate-600">{u.empId}</td>
                <td className="px-3 py-2.5 text-slate-700">{u.departmentName || '-'}</td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {(u.roleNames || []).map((n) => (
                      <span key={n} className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-bold text-[#4C3EB0]">{n}</span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-2.5">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${u.active === false ? 'bg-slate-100 text-slate-500' : 'bg-emerald-50 text-emerald-700'}`}>
                    {u.active === false ? 'Inactive' : 'Active'}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex justify-end gap-1.5">
                    <button className={ghostBtn} title="Resend invite" onClick={() => resend(u)}><Mail className="h-3.5 w-3.5" /></button>
                    <button className={ghostBtn} onClick={() => setEditing(u)}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">No people found.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <UserModal
          user={editing === 'new' ? null : editing}
          departments={departments}
          roles={roles}
          currentUser={currentUser}
          onClose={() => setEditing(null)}
          onDone={(text) => { setEditing(null); setFlash({ kind: 'success', text }); }}
        />
      )}
      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onDone={(text) => { setShowImport(false); setFlash({ kind: 'success', text }); }}
        />
      )}
    </div>
  );
};

export const UserModal: React.FC<{
  user: User | null; departments: Department[]; roles: RoleDef[]; currentUser: User;
  onClose: () => void; onDone: (msg: string) => void;
}> = ({ user, departments, roles, currentUser, onClose, onDone }) => {
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [title, setTitle] = useState(user?.title || '');
  const [departmentId, setDepartmentId] = useState(user?.departmentId || '');
  const [roleIds, setRoleIds] = useState<string[]>(user?.roleIds || []);
  const [active, setActive] = useState(user ? user.active !== false : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inviteLink, setInviteLink] = useState('');
  // Adding someone uses the three-step form; editing keeps this one.
  if (!user) return <AddPersonWizard departments={departments} roles={roles} currentUser={currentUser} onClose={onClose} onDone={onDone} />;

  // A role is only offered if the actor could grant everything in it (the server enforces this too).
  const assignable = roles.filter((r) =>
    currentUser.isCompanyAdmin ? true : !r.isAdmin && r.permissions.every((p) => currentUser.perms?.includes(p))
  );
  const toggle = (id: string) => setRoleIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!roleIds.length) return setError('Choose at least one role.');
    setBusy(true);
    try {
      if (user) {
        const newEmail = email.trim().toLowerCase();
        const emailChanged = newEmail !== (user.email || '').toLowerCase();
        const r = await adminApi.updateUser({ userId: user.id, name, title, departmentId, roleIds, active, ...(emailChanged ? { email: newEmail } : {}) });
        if (r.invite?.inviteLink) {
          setInviteLink(r.invite.inviteLink);
          return;
        }
        onDone(!emailChanged
          ? `${name} updated.`
          : r.invite
            ? r.invite.emailed
              ? `${name} updated. A new invite was sent to ${newEmail}, because they had not signed in yet.`
              : `${name} updated, but the invite email to ${newEmail} was NOT sent. Use Resend invite on their row.`
            : `${name} updated. Their sign-in email is now ${newEmail}${user.id === currentUser.id ? '.' : ', and they will need to sign in again.'}`);
      } else {
        const r = await adminApi.createUser({ name, email, title, departmentId, roleIds });
        if (r.inviteLink) {
          setInviteLink(r.inviteLink);
          return;
        }
        onDone(r.emailed
          ? `${name} added (${r.empId}). An invite email was sent to ${email}.`
          : `${name} added (${r.empId}), but the invite email was NOT sent${r.inviteError ? ` (${r.inviteError})` : ''}. Use Resend invite on their row.`);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  if (inviteLink) {
    return (
      <Modal title={user ? 'Email updated' : 'Person added'} onClose={() => onDone(user ? `${name} updated. Share the invite link with them.` : `${name} added. Share the invite link with them.`)}>
        <Banner kind="success">{user ? 'The email was changed, but the invite email could not be sent.' : 'The account was created, but the invite email could not be sent.'} Share this link with {name} so they can set a password:</Banner>
        <div className="mt-3 flex items-center gap-2">
          <input readOnly className={`${input} font-mono text-[11px]`} value={inviteLink} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className={ghostBtn} onClick={() => navigator.clipboard?.writeText(inviteLink)}><Copy className="h-3.5 w-3.5" /></button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={user ? `Edit ${user.name}` : 'Add a person'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <Banner kind="error">{error}</Banner>}
        <label className="block text-xs font-bold text-slate-600">Full name
          <input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setName(toNameCase(name))} required />
        </label>
        <label className="block text-xs font-bold text-slate-600">Work email
          <input className={`${input} mt-1`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          {user && email.trim().toLowerCase() !== (user.email || '').toLowerCase() && (
            <span className="mt-1 block text-[11px] font-medium text-amber-700">
              This is also their sign-in. Their password stays the same, and they will use the new address from now on.
            </span>
          )}
        </label>
        <label className="block text-xs font-bold text-slate-600">Job title
          <input className={`${input} mt-1`} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block text-xs font-bold text-slate-600">Department
          <select className={`${input} mt-1`} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">No department</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className="text-xs font-bold text-slate-600">Roles</legend>
          <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {(user ? roles : assignable).map((r) => {
              const allowed = assignable.some((a) => a.id === r.id) || (user?.roleIds || []).includes(r.id);
              return (
                <label key={r.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${roleIds.includes(r.id) ? 'border-[#6A3DE8] bg-brand-50' : 'border-slate-200'} ${allowed ? '' : 'opacity-40'}`}>
                  <input type="checkbox" checked={roleIds.includes(r.id)} disabled={!allowed} onChange={() => toggle(r.id)} />
                  <span className="font-bold text-slate-800">{r.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        {user && (user.extraPermissions?.length || 0) > 0 && <p className="text-[11px] text-slate-500">{user.extraPermissions!.length} extra permission(s) given to this person. Manage them in Roles &amp; permissions → By person.</p>}
        {user && (
          <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Account active (untick to block sign-in)
          </label>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {user ? 'Save changes' : 'Add and invite'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

const CSV_TEMPLATE = 'Name,Email,Department,Roles,Title\nAsha Rao,asha@company.com,Finance,Employee,Accountant\nRahul Mehta,rahul@company.com,Engineering,Department Head;Employee,Engineering Lead\n';

const ImportModal: React.FC<{ onClose: () => void; onDone: (msg: string) => void }> = ({ onClose, onDone }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof adminApi.importUsers>> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => parseCsv(text), [text]);

  const run = async () => {
    setError('');
    if (!parsed.length) return setError('Add a CSV with a header row and at least one person.');
    setBusy(true);
    try {
      setResult(
        await adminApi.importUsers(parsed.map((r) => ({ name: r.name, email: r.email, department: r.department, roles: r.roles || r.role, title: r.title })))
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'people-template.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  if (result) {
    const failed = result.results.filter((r) => !r.ok);
    const links = result.results.filter((r) => r.ok && r.inviteLink);
    const unsent = result.results.filter((r) => r.ok && !r.emailed && !r.inviteLink);
    return (
      <Modal title="Import finished" onClose={() => onDone(`${result.imported} people imported${result.failed ? `, ${result.failed} failed` : ''}.`)} wide>
        <Banner kind={result.failed ? 'error' : 'success'}>{result.imported} imported, {result.failed} failed.</Banner>
        {failed.length > 0 && (
          <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs text-rose-700">
            {failed.map((f) => <li key={f.row}>Row {f.row} ({f.email || 'no email'}): {f.error}</li>)}
          </ul>
        )}
        {unsent.length > 0 && (
          <div className="mt-3"><Banner kind="error">Invite emails were not sent to {unsent.length} {unsent.length === 1 ? 'person' : 'people'} ({unsent.slice(0, 5).map((u) => u.email).join(', ')}{unsent.length > 5 ? '…' : ''}). Use Resend invite on their row.</Banner></div>
        )}
        {links.length > 0 && (
          <div className="mt-3 text-xs text-slate-600">
            Invite emails could not be sent for {links.length} people. Share their links:
            <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto font-mono text-[10px]">
              {links.map((l) => <li key={l.row} className="break-all">{l.email}: {l.inviteLink}</li>)}
            </ul>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <button className={primaryBtn} onClick={() => onDone(`${result.imported} people imported${result.failed ? `, ${result.failed} failed` : ''}.`)}>Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Import people from CSV" onClose={onClose} wide>
      <div className="space-y-3">
        {error && <Banner kind="error">{error}</Banner>}
        <p className="text-xs text-slate-500">
          Columns: <b>name, email, department, roles, title</b>. Separate several roles with a semicolon. Departments that do not exist yet are created for you. Role names must match the Roles tab. Everyone gets an email invite to set their password (up to 300 per import).
        </p>
        <div className="flex gap-2">
          <button className={ghostBtn} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" /> Choose file</button>
          <button className={ghostBtn} onClick={downloadTemplate}>Download template</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ''; }} />
        </div>
        <textarea className={`${input} h-40 font-mono text-xs`} placeholder="...or paste CSV here" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center justify-between">
          <span className="text-xs text-slate-500">{parsed.length} {parsed.length === 1 ? 'person' : 'people'} found</span>
          <div className="flex gap-2">
            <button className={ghostBtn} onClick={onClose}>Cancel</button>
            <button className={primaryBtn} onClick={run} disabled={busy || !parsed.length}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Import {parsed.length || ''}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

// ----------------------------------------------------------------------------- Departments

const DepartmentsTab: React.FC<{ users: User[]; departments: Department[] }> = ({ users, departments }) => {
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  const [flash, setFlash] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const toast = useToast();
  const [applying, setApplying] = useState(false);
  const applyHeads = async () => {
    setApplying(true);
    try {
      const r = await adminApi.syncManagers();
      toast?.(r.updated ? `Updated the manager of ${r.updated} ${r.updated === 1 ? 'person' : 'people'}.` : 'Everyone already reports to their department head.');
    } catch (e) { toast?.(message(e), 'error'); } finally { setApplying(false); }
  };
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    users.forEach((u) => u.departmentId && m.set(u.departmentId, (m.get(u.departmentId) || 0) + 1));
    return m;
  }, [users]);

  const remove = async (d: Department) => {
    if (!window.confirm(`Delete the ${d.name} department?`)) return;
    try {
      await adminApi.deleteDepartment(d.id);
      setFlash({ kind: 'success', text: `${d.name} deleted.` });
    } catch (e) {
      setFlash({ kind: 'error', text: message(e) });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-2">
        <button className={ghostBtn} disabled={applying} onClick={applyHeads} title="Make every person report to the head of their department. Managers picked by hand are kept.">
          {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Apply department heads
        </button>
        <button className={primaryBtn} onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" /> Add department</button>
      </div>
      {flash && <Banner kind={flash.kind}>{flash.text}</Banner>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {departments.map((d) => {
          const head = users.find((u) => u.id === d.headUserId);
          return (
            <div key={d.id} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-black text-slate-900">{d.name}</div>
                  <div className="text-xs text-slate-500">{counts.get(d.id) || 0} people</div>
                  <div className="mt-1 text-xs text-slate-500">Head: {head ? head.name : 'Not set'}</div>
                </div>
                <div className="flex gap-1">
                  <button className={ghostBtn} onClick={() => setEditing(d)}><Pencil className="h-3.5 w-3.5" /></button>
                  <button className={ghostBtn} onClick={() => remove(d)}><Trash2 className="h-3.5 w-3.5 text-rose-600" /></button>
                </div>
              </div>
            </div>
          );
        })}
        {!departments.length && <div className="col-span-full rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">No departments yet.</div>}
      </div>
      {editing && (
        <DepartmentModal
          department={editing === 'new' ? null : editing}
          users={users}
          onClose={() => setEditing(null)}
          onDone={(text) => { setEditing(null); setFlash({ kind: 'success', text }); }}
        />
      )}
    </div>
  );
};

const DepartmentModal: React.FC<{ department: Department | null; users: User[]; onClose: () => void; onDone: (m: string) => void }> = ({ department, users, onClose, onDone }) => {
  const [name, setName] = useState(department?.name || '');
  const [headUserId, setHeadUserId] = useState(department?.headUserId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminApi.saveDepartment({ departmentId: department?.id, name, headUserId });
      onDone(`${name} saved.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={department ? 'Edit department' : 'Add department'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <Banner kind="error">{error}</Banner>}
        <label className="block text-xs font-bold text-slate-600">Name
          <input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="block text-xs font-bold text-slate-600">Department head (optional)
          <select className={`${input} mt-1`} value={headUserId} onChange={(e) => setHeadUserId(e.target.value)}>
            <option value="">No head</option>
            {users.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <span className="mt-1 block text-[11px] font-normal text-slate-400">People in this department report to the head. A manager picked by hand for someone is kept.</span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save</button>
        </div>
      </form>
    </Modal>
  );
};

// ----------------------------------------------------------------------------- Roles

const RolesTab: React.FC<{ roles: RoleDef[]; users: User[]; company: Company; currentUser: User }> = ({ roles, users, company, currentUser }) => {
  const [editing, setEditing] = useState<RoleDef | 'new' | null>(null);
  const [flash, setFlash] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const holders = (id: string) => users.filter((u) => (u.roleIds || []).includes(id)).length;
  const [view, setView] = useState<'role' | 'person'>('role');

  const remove = async (r: RoleDef) => {
    if (!window.confirm(`Delete the ${r.name} role?`)) return;
    try {
      await adminApi.deleteRole(r.id);
      setFlash({ kind: 'success', text: `${r.name} deleted.` });
    } catch (e) {
      setFlash({ kind: 'error', text: message(e) });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-bold">
          {([['role', 'By role'], ['person', 'By person']] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setView(k)} className={`rounded-lg px-3 py-1.5 ${view === k ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>{l}</button>
          ))}
        </div>
        {view === 'role' && <button className={primaryBtn} onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" /> New role</button>}
      </div>
      {flash && <Banner kind={flash.kind}>{flash.text}</Banner>}
      {view === 'person' && <PersonPermissions users={users} roles={roles} company={company} currentUser={currentUser} onFlash={setFlash} />}
      {view === 'role' && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {roles.map((r) => (
          <div key={r.id} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-slate-900">{r.name}</span>
                  {r.isAdmin && <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">Full access</span>}
                </div>
                {r.description && <p className="text-xs text-slate-500">{r.description}</p>}
                <p className="mt-1 text-[11px] text-slate-400">
                  {PORTALS.find((p) => p.value === r.portal)?.label} · {r.isAdmin ? 'all' : r.permissions.length} permissions · {holders(r.id)} {holders(r.id) === 1 ? 'person' : 'people'}
                </p>
              </div>
              {!r.isAdmin && (
                <div className="flex gap-1">
                  <button className={ghostBtn} onClick={() => setEditing(r)}><Pencil className="h-3.5 w-3.5" /></button>
                  <button className={ghostBtn} onClick={() => remove(r)}><Trash2 className="h-3.5 w-3.5 text-rose-600" /></button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>}
      {editing && (
        <RoleModal
          role={editing === 'new' ? null : editing}
          company={company}
          currentUser={currentUser}
          onClose={() => setEditing(null)}
          onDone={(text) => { setEditing(null); setFlash({ kind: 'success', text }); }}
        />
      )}
    </div>
  );
};

/** Who has what: every person with their roles and any extra permissions granted to them personally. */
const PersonPermissions: React.FC<{ users: User[]; roles: RoleDef[]; company: Company; currentUser: User; onFlash: (f: { kind: 'error' | 'success'; text: string }) => void }> = ({ users, roles, company, currentUser, onFlash }) => {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<User | null>(null);
  const list = users.filter((u) => `${u.name} ${u.email} ${(u.roleNames || []).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (b.extraPermissions?.length || 0) - (a.extraPermissions?.length || 0) || a.name.localeCompare(b.name));
  return (
    <div className="space-y-2">
      <input className={input} placeholder="Search people or roles" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {list.map((u) => {
          const extra = u.extraPermissions?.length || 0;
          return (
            <button key={u.id} type="button" onClick={() => setOpen(u)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-slate-900">{u.name}</div>
                <div className="truncate text-[11px] text-slate-500">{(u.roleNames || []).join(', ') || 'No role'} · {u.email}</div>
              </div>
              {extra > 0 && <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold text-brand-700">+{extra} extra</span>}
            </button>
          );
        })}
        {list.length === 0 && <div className="p-4 text-xs text-slate-500">No one matches.</div>}
      </div>
      {open && (
        <PersonPermissionsModal user={open} roles={roles} company={company} currentUser={currentUser} onClose={() => setOpen(null)}
          onDone={(text) => { setOpen(null); onFlash({ kind: 'success', text }); }} />
      )}
    </div>
  );
};

const PersonPermissionsModal: React.FC<{ user: User; roles: RoleDef[]; company: Company; currentUser: User; onClose: () => void; onDone: (m: string) => void }> = ({
  user, roles, company, currentUser, onClose, onDone,
}) => {
  const mine = roles.filter((r) => (user.roleIds || []).includes(r.id));
  const isAdminUser = mine.some((r) => r.isAdmin);
  const fromRole = (key: string) => mine.filter((r) => r.isAdmin || r.permissions.includes(key)).map((r) => r.name);
  const [selected, setSelected] = useState<string[]>(user.extraPermissions || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const self = !!user.authUid && user.authUid === currentUser.authUid;
  const canGrant = (key: string) => !!currentUser.isCompanyAdmin || !!currentUser.perms?.includes(key);
  const groups = useMemo(() => {
    const map = new Map<string, typeof PERMISSIONS>();
    PERMISSIONS.forEach((p) => map.set(p.group, [...(map.get(p.group) || []), p]));
    return Array.from(map.entries());
  }, []);
  const toggle = (key: string) => setSelected((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await adminApi.setExtraPermissions(user.id, selected);
      onDone(`${user.name}'s extra permissions saved. They apply the next time ${user.name.split(' ')[0]} signs in.`);
    } catch (err) { setError(message(err)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Permissions: ${user.name}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        {error && <Banner kind="error">{error}</Banner>}
        <p className="text-xs text-slate-500">Roles: <b>{mine.map((r) => r.name).join(', ') || 'none'}</b>. Locked ticks come from a role. Tick anything else to give it to {user.name.split(' ')[0]} only.</p>
        {isAdminUser && <Banner kind="success">A Company Admin already has every permission.</Banner>}
        {self && <Banner kind="error">You cannot change your own permissions.</Banner>}
        <div className="space-y-3">
          {groups.map(([group, perms]) => (
            <fieldset key={group}>
              <legend className="text-[11px] font-black uppercase tracking-wide text-slate-500">{group}</legend>
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {perms.map((p) => {
                  const roleNames = fromRole(p.key);
                  const locked = roleNames.length > 0;
                  const moduleOff = !!p.module && !company.modules.includes(p.module);
                  const disabled = locked || isAdminUser || self || (!selected.includes(p.key) && !canGrant(p.key));
                  return (
                    <label key={p.key} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs ${locked || selected.includes(p.key) ? 'bg-brand-50' : ''} ${disabled && !locked ? 'opacity-40' : ''}`}>
                      <input type="checkbox" className="mt-0.5" checked={locked || selected.includes(p.key)} disabled={disabled} onChange={() => toggle(p.key)} />
                      <span>
                        {p.label}
                        {locked && <span className="block text-[10px] text-slate-400">From role: {roleNames.join(', ')}</span>}
                        {moduleOff && <span className="block text-[10px] text-amber-600">Its module is off for this company, so it has no effect yet.</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        {(user.permissionHistory?.length || 0) > 0 && (
          <div className="text-[11px] text-slate-400">Last change: {user.permissionHistory![user.permissionHistory!.length - 1].at.slice(0, 16).replace('T', ' ')} by {user.permissionHistory![user.permissionHistory!.length - 1].by}</div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy || self || isAdminUser}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};

const RoleModal: React.FC<{ role: RoleDef | null; company: Company; currentUser: User; onClose: () => void; onDone: (m: string) => void }> = ({
  role, company, currentUser, onClose, onDone,
}) => {
  const [name, setName] = useState(role?.name || '');
  const [description, setDescription] = useState(role?.description || '');
  const [portal, setPortal] = useState<string>(role?.portal || 'EMPLOYEE');
  const [selected, setSelected] = useState<string[]>(role?.permissions || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const groups = useMemo(() => {
    const map = new Map<string, typeof PERMISSIONS>();
    PERMISSIONS.forEach((p) => map.set(p.group, [...(map.get(p.group) || []), p]));
    return Array.from(map.entries());
  }, []);

  const toggle = (key: string) => setSelected((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  // You can only hand out permissions you hold yourself (the server enforces this as well).
  const canGrant = (key: string) => !!currentUser.isCompanyAdmin || !!currentUser.perms?.includes(key);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminApi.saveRole({ roleId: role?.id, name, description, permissions: selected, portal });
      onDone(`${name} saved. People with this role get the change next time they sign in or refresh.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={role ? `Edit ${role.name}` : 'New role'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        {error && <Banner kind="error">{error}</Banner>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold text-slate-600">Role name
            <input className={`${input} mt-1`} value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="block text-xs font-bold text-slate-600">Opens in
            <select className={`${input} mt-1`} value={portal} onChange={(e) => setPortal(e.target.value)}>
              {PORTALS.map((p) => <option key={p.value} value={p.value}>{p.label} - {p.hint}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs font-bold text-slate-600">Description
          <input className={`${input} mt-1`} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="space-y-3">
          {groups.map(([group, perms]) => (
            <fieldset key={group}>
              <legend className="text-[11px] font-black uppercase tracking-wide text-slate-500">{group}</legend>
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {perms.map((p) => {
                  const moduleOff = p.module && !company.modules.includes(p.module);
                  const disabled = !canGrant(p.key);
                  return (
                    <label key={p.key} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs ${selected.includes(p.key) ? 'bg-brand-50' : ''} ${disabled ? 'opacity-40' : ''}`}>
                      <input type="checkbox" className="mt-0.5" checked={selected.includes(p.key)} disabled={disabled} onChange={() => toggle(p.key)} />
                      <span>
                        <span className="font-semibold text-slate-800">{p.label}</span>
                        {moduleOff && <span className="ml-1 text-[10px] text-slate-400">(module not enabled for your company)</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={busy}>{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save role</button>
        </div>
      </form>
    </Modal>
  );
};
