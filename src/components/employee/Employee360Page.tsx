import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { EmployeeQuickView } from './EmployeeQuickView';
import { FilePreview } from './FilePreview';
import { ArrowLeft, ArrowRight, Briefcase, Building2, CalendarDays, ChevronLeft, ChevronRight, Download, Eye, EyeOff, IdCard, Image as ImageIcon, LayoutGrid, List, MapPin, Plus, RefreshCw, Search, UserPlus, Users, UserCheck } from 'lucide-react';
import { lifecycleService } from '../../services/lifecycleService';
import { maskIdentity } from '../../../shared/employeeIdentity';
import { PERSONAL_FIELDS, PERSONAL_GROUPS } from '../../../shared/employeePersonal';
import { Card, Notice, btnGhost, niceDate } from '../leave/ui';
import { Avatar } from '../home/parts';
import type { User, Department } from '../../types';
import { hasPerm, type RoleDef } from '../../../shared/permissions';
import { subscribeToDepartments, subscribeToRoles } from '../../services/adminService';
import { UserModal } from '../AdminModule';
import { PHOTO_EVENT } from '../../utils/profilePhoto';
import './employee360.css';

interface Person { uid: string; name: string; empId: string; department: string; title: string; active: boolean; managerName: string; managerUid?: string; directReports?: number; joinDate: string; email: string; location?: string; onLeave?: boolean | null; onProbation?: boolean | null }
interface DirectoryData { people: Person[]; today: string; canSeeLeave: boolean; canSeeProbation: boolean }
const PAGE_SIZE = 12;
type Status = 'all' | 'active' | 'inactive' | 'leave' | 'probation';
const statusOf = (p: Person) => !p.active ? 'Inactive' : p.onLeave ? 'On leave' : p.onProbation ? 'Probation' : 'Active';
const statusTone = (p: Person) => !p.active ? 'inactive' : p.onLeave ? 'leave' : p.onProbation ? 'probation' : 'active';

const csvCell = (v: unknown) => { let s = String(v ?? ''); if (/^[\s]*[=+@-]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
function downloadCsv(rows: Person[]) {
  const head = ['Employee Code', 'Name', 'Department', 'Title', 'Reporting Manager', 'Joining Date', 'Location', 'Status'];
  const lines = [head.map(csvCell).join(','), ...rows.map((p) => [p.empId, p.name, p.department, p.title, p.managerName, p.joinDate, p.location || '', statusOf(p)].map(csvCell).join(','))];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }));
  a.download = 'employees.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

const Row: React.FC<{ label: string; value?: React.ReactNode }> = ({ label, value }) => (
  <div className="flex gap-3 py-1.5 text-sm border-b border-slate-100 last:border-0"><dt className="w-44 shrink-0 text-slate-500">{label}</dt><dd className="font-medium text-slate-800 break-words min-w-0">{value || <span className="text-slate-300">—</span>}</dd></div>
);

/** Everything we hold about one employee, read-only, in one place. Uses the same endpoints (and permission checks) as the separate screens. */
const Detail: React.FC<{ person: Person; onBack: () => void }> = ({ person, onBack }) => {
  const uid = person.uid;
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<{ title: string; src: string | null } | null>(null);

  useEffect(() => {
    setD(null); setErr(null); setShown(new Set());
    Promise.all([lifecycleService.profile(uid), lifecycleService.personal(uid), lifecycleService.family(uid), lifecycleService.qualifications(uid), lifecycleService.identities(uid)])
      .then(([profile, personal, family, quals, ids]) => setD({ profile: profile.profile, personal, family: family.members, quals: quals.items, ids: ids.items }))
      .catch((e) => setErr(e?.message || 'Could not load this employee.'));
  }, [uid]);

  const open = async (title: string, load: () => Promise<{ dataUrl: string }>) => {
    setViewing({ title, src: null });
    try { setViewing({ title, src: (await load()).dataUrl }); } catch { setViewing(null); }
  };
  const toggle = (k: string) => setShown((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const p = d?.profile;
  return (
    <div className="space-y-4">
      <button type="button" className={btnGhost} onClick={onBack}><ArrowLeft className="w-3.5 h-3.5" />All employees</button>
      <div>
        <h2 className="text-lg font-black text-slate-800">{person.name} <span className="text-sm font-semibold text-slate-400">{person.empId}</span></h2>
        <p className="text-xs text-slate-500">{[person.title, person.department].filter(Boolean).join(' · ')}{!person.active ? ' · Inactive' : ''}</p>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      {!d && !err && <p className="text-sm text-slate-500">Loading…</p>}
      {d && (
        <>
          <Card title="Employment">
            <dl>
              <Row label="Email" value={p.email} /><Row label="Mobile" value={p.mobile} /><Row label="Gender" value={p.gender} /><Row label="Date of birth" value={p.dob && niceDate(p.dob)} />
              <Row label="Joining date" value={p.joinDate && niceDate(p.joinDate)} /><Row label="Confirmation date" value={p.confirmationDate && niceDate(p.confirmationDate)} />
              <Row label="Reporting manager" value={p.reportingManager?.name} /><Row label="Approving manager" value={p.approvingManager?.name} />
              <Row label="Separation" value={p.exitStatus ? `${p.exitStatus.replace(/_/g, ' ').toLowerCase()}${p.lastWorkingDay ? `, last day ${niceDate(p.lastWorkingDay)}` : ''}` : ''} />
            </dl>
          </Card>

          <Card title="Identity documents" subtitle="Numbers are hidden until you click the eye.">
            <ul className="divide-y divide-slate-100">
              {d.ids.map((i: any) => {
                const v = i.pendingNumber || i.number;
                const vis = shown.has(i.type);
                return (
                  <li key={i.type} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                    <span className="w-44 shrink-0 text-slate-500">{i.label}</span>
                    <span className="font-mono text-slate-800">{v ? (vis ? v : maskIdentity(v)) : <span className="font-sans text-slate-300">Not added</span>}</span>
                    {v && <button type="button" aria-label={vis ? 'Hide number' : 'Show number'} className="p-1 rounded text-slate-500 hover:bg-slate-100" onClick={() => toggle(i.type)}>{vis ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>}
                    {i.status === 'PENDING' && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-amber-50 text-amber-700 border-amber-200">Waiting for HR</span>}
                    {i.files.map((f: any, n: number) => (
                      <button key={f.id} type="button" className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:text-[#6A3DE8]" onClick={() => void open(`${i.label} photo ${n + 1}`, () => lifecycleService.identityFile(f.id, uid))}><ImageIcon className="w-3.5 h-3.5" />Photo {n + 1}</button>
                    ))}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Personal information">
            {PERSONAL_GROUPS.map((g) => {
              const fields = PERSONAL_FIELDS.filter((f) => f.group === g.group);
              return (
                <div key={g.group} className="mb-3 last:mb-0">
                  <h4 className="text-xs font-bold text-slate-500 uppercase mb-1">{g.title}</h4>
                  <dl>{fields.map((f) => { const v = d.personal.values[f.key]; return <Row key={f.key} label={f.label} value={f.kind === 'bool' ? (v ? 'Yes' : 'No') : f.kind === 'date' && v ? niceDate(String(v)) : String(v || '')} />; })}</dl>
                </div>
              );
            })}
            {d.personal.values.anniversaryDate && <Row label="Anniversary" value={niceDate(String(d.personal.values.anniversaryDate))} />}
          </Card>

          <Card title={`Family (${d.family.length})`}>
            {d.family.length === 0 ? <p className="text-sm text-slate-400">Nothing added.</p> : (
              <ul className="divide-y divide-slate-100">
                {d.family.map((m: any) => (
                  <li key={m.id} className="py-2 text-sm">
                    <div className="font-bold text-slate-800">{[m.title, m.name].filter(Boolean).join(' ')} <span className="font-medium text-slate-500">· {m.relation}</span>{m.isDependent ? ' · Dependent' : ''}</div>
                    <div className="text-xs text-slate-500">{[m.gender, m.dob && `Born ${niceDate(m.dob)}`, m.bloodGroup, m.contactNo, m.profession].filter(Boolean).join(' · ')}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={`Qualifications (${d.quals.length})`}>
            {d.quals.length === 0 ? <p className="text-sm text-slate-400">Nothing added.</p> : (
              <ul className="divide-y divide-slate-100">
                {d.quals.map((x: any) => (
                  <li key={x.id} className="py-2 text-sm flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800">{x.qualification}{x.specialization ? ` · ${x.specialization}` : ''}{x.isHighest ? ' · Highest' : ''}</div>
                      <div className="text-xs text-slate-500">{[x.instituteName, x.universityName, x.status, x.dateOfPassing && `Passed ${niceDate(x.dateOfPassing)}`, x.percentage && `${x.percentage}%`, x.grade].filter(Boolean).join(' · ')}</div>
                    </div>
                    {x.hasDocument && <button type="button" className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:text-[#6A3DE8]" onClick={() => void open(`${x.qualification} certificate`, () => lifecycleService.qualificationDoc(x.id, uid))}><ImageIcon className="w-3.5 h-3.5" />Certificate</button>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
      {viewing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-label={viewing.title} onClick={() => setViewing(null)}>
          <div className="bg-white rounded-xl p-3 max-w-3xl w-full max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2"><strong className="text-sm">{viewing.title}</strong><button type="button" className={btnGhost} onClick={() => setViewing(null)}>Close</button></div>
            {viewing.src ? <FilePreview src={viewing.src} title={viewing.title} /> : <p className="text-sm text-slate-500 p-6 text-center">Loading…</p>}
          </div>
        </div>
      )}
    </div>
  );
};

/** Directory landing: all detail actions still use the original Employee 360 profile. */
export const Employee360Page: React.FC<{ currentUser: User; onOpenProfile?: (uid: string) => void }> = ({ currentUser, onOpenProfile }) => {
  const [data, setData] = useState<DirectoryData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const [dept, setDept] = useState('');
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Person | null>(null);
  // "View profile" opens the Employee Master screen for that person when the module offers it.
  const viewProfile = (p: Person) => (onOpenProfile ? onOpenProfile(p.uid) : setOpen(p));
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();
  const toggleExpanded = (uid: string) => setExpandedUid(prev => prev === uid ? null : uid);
  const [photos, setPhotos] = useState<Record<string,string>>({});
  const [adding, setAdding] = useState(false);
  const [flash, setFlash] = useState('');
  const [departmentsForAdd, setDepartmentsForAdd] = useState<Department[]>([]);
  const [roles, setRoles] = useState<RoleDef[]>([]);
  const canAdd = hasPerm(currentUser.perms, 'users.manage');
  const reload = () => setRevision(n => n + 1);

  useEffect(() => {
    let alive = true;
    setLoading(true); setErr(null);
    lifecycleService.directory(true, true).then((r: DirectoryData) => { if (alive) setData(r); }).catch(e => { if (alive) setErr(e?.message || 'Could not load employees.'); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [revision, currentUser.companyId]);
  useEffect(() => {
    if (!canAdd || !adding) return;
    setDepartmentsForAdd([]); setRoles([]);
    const stopD = subscribeToDepartments(setDepartmentsForAdd);
    const stopR = subscribeToRoles(setRoles);
    return () => { stopD(); stopR(); };
  }, [canAdd, adding, currentUser.companyId]);
  useEffect(() => { const changed = () => setRevision(n => n + 1); window.addEventListener(PHOTO_EVENT, changed); return () => window.removeEventListener(PHOTO_EVENT, changed); }, []);

  const people = useMemo(() => data?.people || [], [data]);
  const options = (field: 'department' | 'title' | 'location') => [...new Set(people.map(p => p[field] || '').filter(Boolean))].sort((a,b) => a.localeCompare(b));
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return people.filter(p => (status === 'all' || (status === 'active' ? p.active : status === 'inactive' ? !p.active : status === 'leave' ? p.active && p.onLeave : p.active && p.onProbation)) && (!dept || p.department === dept) && (!title || p.title === title) && (!location || p.location === location) && (!n || `${p.name} ${p.empId} ${p.email} ${p.title}`.toLowerCase().includes(n)));
  }, [people,q,status,dept,title,location]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const visibleIds = JSON.stringify(visible.map(p => p.uid));
  useEffect(() => { if (expandedUid && !JSON.parse(visibleIds).includes(expandedUid)) setExpandedUid(null); }, [visibleIds, expandedUid]);
  useEffect(() => {
    let alive = true;
    setPhotos({});
    const ids: string[] = JSON.parse(visibleIds);
    if (ids.length) lifecycleService.directoryPhotos(ids).then(r => { if (alive) setPhotos(r.photos || {}); }).catch(() => { /* initials are the fallback */ });
    return () => { alive = false; };
  }, [visibleIds, revision, currentUser.companyId]);
  const change = (fn: () => void) => { fn(); setPage(1); };
  const clear = () => change(() => { setQ(''); setDept(''); setTitle(''); setLocation(''); setStatus('all'); });
  const newJoiners = data ? people.filter(p => p.active && p.joinDate && p.joinDate.slice(0,7) === data.today.slice(0,7) && p.joinDate <= data.today).length : null;
  const statusBadge = (p:Person) => <span className={`e360-status e360-status-${statusTone(p)}`}><span aria-hidden />{statusOf(p)}</span>;
  const filters = [{ label:'Department',value:dept,set:setDept,items:options('department') },{label:'Designation',value:title,set:setTitle,items:options('title')},{label:'Location',value:location,set:setLocation,items:options('location')}];
  const stats = [
    { label:'Total employees', value:data?people.length:'—', icon:Users, tone:'purple', filter:'all' as Status },
    { label:'Active', value:data?people.filter(p=>p.active).length:'—', icon:UserCheck, tone:'green', filter:'active' as Status },
    ...(data?.canSeeLeave ? [{ label:'On leave today',value:people.filter(p=>p.active&&p.onLeave).length,icon:CalendarDays,tone:'orange',filter:'leave' as Status }] : []),
    {label:'New joiners (this month)',value:newJoiners??'—',icon:UserPlus,tone:'purple',filter:null},
  ];
  if (open) return <Detail person={open} onBack={() => setOpen(null)} />;
  return <section className="e360" aria-label="Employee 360 directory">
    <header className="e360-header">
      <div className="flex min-w-0 items-center gap-3"><div className="e360-header-icon"><Users size={27} aria-hidden /></div><div><h1 className="text-[30px] font-bold leading-tight tracking-tight text-[#24173e]">Employee 360</h1><p className="mt-1 text-sm text-slate-600">Search, filter and manage your workforce</p></div></div>
      {canAdd && <button type="button" className="e360-primary" onClick={()=>{setFlash('');setAdding(true);}}><Plus size={19}/> Add New Employee</button>}
    </header>
    <div className="e360-stats" aria-label="Workforce summary">{stats.map(s => { const Icon = s.icon; const contents=<><span className="e360-stat-icon"><Icon size={24} aria-hidden/></span><span className="min-w-0"><span className="block text-sm font-medium text-slate-700">{s.label}</span><span className="mt-1 block text-2xl font-bold tabular-nums text-slate-950">{s.value}</span></span></>;return s.filter ? <button type="button" key={s.label} className={`e360-stat e360-${s.tone}`} aria-pressed={status===s.filter} onClick={()=>change(()=>setStatus(s.filter!))}>{contents}</button>:<div key={s.label} className={`e360-stat e360-${s.tone}`}>{contents}</div>;})}</div>
    {err && <Notice tone="error">{err} <button type="button" className="underline" onClick={reload}>Retry</button></Notice>}
    {flash && <div role="status" className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-slate-800">{flash}</div>}
    <div className="e360-toolbar">
      <label className="e360-search"><Search size={19} aria-hidden/><input value={q} onChange={e=>change(()=>setQ(e.target.value))} placeholder="Search by employee name or employee ID" aria-label="Search employees"/></label>
      {filters.map(f=><select className="e360-control" key={f.label} aria-label={f.label} value={f.value} onChange={e=>change(()=>f.set(e.target.value))}><option value="">{f.label}</option>{f.items.map(v=><option key={v} value={v}>{v}</option>)}</select>)}
      <select className="e360-control" aria-label="Employment status" value={status} onChange={e=>change(()=>setStatus(e.target.value as Status))}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>{data?.canSeeLeave&&<option value="leave">On leave</option>}{data?.canSeeProbation&&<option value="probation">Probation</option>}</select>
      <div className="e360-tools"><button type="button" className="e360-icon-button" aria-label="Refresh employees" title="Refresh employees" disabled={loading} onClick={reload}><RefreshCw size={19} className={loading?'animate-spin':''}/></button><button type="button" className="e360-icon-button" aria-label="Export filtered employees as CSV" title="Export CSV" disabled={!rows.length||loading} onClick={()=>downloadCsv(rows)}><Download size={18}/></button>
      <div className="e360-view" role="group" aria-label="Directory layout"><button type="button" aria-pressed={view==='grid'} aria-label="Grid view" title="Grid view" onClick={()=>setView('grid')}><LayoutGrid size={19}/></button><button type="button" aria-pressed={view==='list'} aria-label="List view" title="List view" onClick={()=>{setExpandedUid(null);setView('list');}}><List size={20}/></button></div></div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span aria-live="polite">{data ? `${rows.length} of ${people.length} employees` : loading ? 'Loading employees…' : 'Employees unavailable'}</span>{(q||dept||title||location||status!=='all')&&<button className="e360-text-link" type="button" onClick={clear}>Clear filters</button>}</div>
    {!data&&loading&&<div className="e360-grid" role="status" aria-label="Loading employees">{Array.from({length:6},(_,i)=><div className="e360-employee-card h-[196px] animate-pulse" key={i}><div className="flex gap-4"><div className="h-20 w-20 rounded-full bg-slate-100"/><div className="flex-1 space-y-3"><div className="h-4 w-3/4 rounded bg-slate-100"/>{[0,1,2,3].map(n=><div key={n} className="h-3 w-2/3 rounded bg-slate-100"/>)}</div></div></div>)}</div>}
    {data&&rows.length===0&&<div className="e360-empty"><Users size={38} className="mx-auto mb-3 text-violet-300"/><h2 className="font-semibold text-slate-900">No employees found</h2><p className="mt-1 text-sm text-slate-500">Try a different search or clear the filters.</p><button type="button" className="e360-text-link mt-3" onClick={clear}>Clear filters</button></div>}
    {data&&rows.length>0&&(view==='grid'?<LayoutGroup><div className="e360-grid e360-interactive-grid">{visible.map(p=>{
      const expanded = expandedUid === p.uid;
      const manager = people.find(x=>x.uid===p.managerUid);
      return <motion.article key={p.uid} layout={reducedMotion ? false : true} style={{borderRadius:13}} transition={{layout:{duration:0.32,ease:[0.22,1,0.36,1]}}}
        className={`e360-employee-card e360-interactive-card ${expanded?'e360-expanded-card':''}`}
        onClick={e=>{if(!expanded && !(e.target as Element).closest('button,a,input,select'))toggleExpanded(p.uid);}}>
        <motion.div layout={reducedMotion?false:'position'} className={expanded?'e360-expanded-layout':'e360-collapsed-layout'}>
          <div className={expanded?'e360-expanded-person':'e360-card-main'}>
            <button type="button" className="e360-card-toggle" aria-expanded={expanded} aria-label={`${expanded?'Collapse':'Expand'} ${p.name}`} aria-controls={expanded?`employee-quick-${p.uid}`:undefined} onClick={()=>toggleExpanded(p.uid)}>
              <span className="flex items-start gap-4 min-w-0">
                <span className="e360-avatar"><Avatar name={p.name} size="xl" photo={photos[p.uid]}/></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start flex-wrap justify-between gap-1.5"><span className="min-w-0 text-[16px] font-bold leading-snug text-[#24173e] break-words">{p.name}</span>{statusBadge(p)}</span>
                  <span className="mt-3 flex flex-col gap-1.5">{[{icon:IdCard,label:'Employee code',value:p.empId},{icon:Briefcase,label:'Designation',value:p.title},{icon:Building2,label:'Department',value:p.department},{icon:MapPin,label:'Location',value:p.location},...(expanded?[{icon:CalendarDays,label:'Joined',value:p.joinDate?niceDate(p.joinDate):''}]:[])].map(v=><span key={v.label} className="flex items-start gap-2.5 text-sm text-slate-700"><v.icon size={16} aria-hidden className="mt-0.5 shrink-0 text-[#75638f]"/><span className="sr-only">{v.label}: </span><span className="min-w-0 break-words">{v.value||'—'}</span></span>)}</span>
                </span>
              </span>
              <span className="e360-expand-indicator">{expanded?<><ChevronUp size={14}/> Collapse overview</>:<><ChevronDown size={14}/> Quick overview</>}</span>
            </button>
            {expanded&&<dl className="e360-quick-contact"><div><dt>Email</dt><dd>{p.email||'—'}</dd></div><div><dt>Reporting manager</dt><dd>{p.managerName||'Not assigned'}</dd></div></dl>}
            <button type="button" className="e360-profile-link" aria-label={`View profile of ${p.name}`} onClick={()=>viewProfile(p)}>{expanded?'View full profile':'View profile'} <ArrowRight size={17}/></button>
          </div>
          {expanded&&<EmployeeQuickView key={p.uid} id={`employee-quick-${p.uid}`} person={p} manager={manager} currentUser={currentUser} revision={revision}/>}
        </motion.div>
      </motion.article>;
    })}</div></LayoutGroup>:<div className="e360-table-wrap"><table className="e360-table"><thead><tr>{['Employee','Code','Designation','Department','Location','Manager','Joined','Status',''].map((v,i)=><th key={i} scope="col">{v||<span className="sr-only">Action</span>}</th>)}</tr></thead><tbody>{visible.map(p=><tr key={p.uid}><td><div className="flex items-center gap-2"><Avatar name={p.name} photo={photos[p.uid]}/><button type="button" className="font-semibold text-slate-900 hover:text-[#6A3DE8] text-left" onClick={()=>viewProfile(p)}>{p.name}</button></div></td><td>{p.empId||'—'}</td><td>{p.title||'—'}</td><td>{p.department||'—'}</td><td>{p.location||'—'}</td><td>{p.managerName||'—'}</td><td>{p.joinDate?niceDate(p.joinDate):'—'}</td><td>{statusBadge(p)}</td><td><button type="button" className="e360-text-link" onClick={()=>viewProfile(p)} aria-label={`View profile of ${p.name}`}>View <ArrowRight size={15}/></button></td></tr>)}</tbody></table></div>)}
    {rows.length>0&&<footer className="e360-pagination"><span>Showing {(current-1)*PAGE_SIZE+1}–{Math.min(current*PAGE_SIZE, rows.length)} of {rows.length}</span><div className="flex items-center gap-2"><button type="button" className="e360-icon-button" aria-label="Previous page" disabled={current===1} onClick={()=>setPage(current-1)}><ChevronLeft size={18}/></button><span>Page {current} of {pages}</span><button type="button" className="e360-icon-button" aria-label="Next page" disabled={current===pages} onClick={()=>setPage(current+1)}><ChevronRight size={18}/></button></div></footer>}
    {adding&&canAdd&&<UserModal user={null} currentUser={currentUser} departments={departmentsForAdd} roles={roles} onClose={()=>{setAdding(false);reload();}} onDone={msg=>{setAdding(false);setFlash(msg);clear();reload();}}/>}
  </section>;
};
