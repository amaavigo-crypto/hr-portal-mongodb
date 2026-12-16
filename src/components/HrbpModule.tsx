import React, { useEffect, useState } from 'react';
import { User } from '../types';
import { hasAnyPerm } from '../../shared/permissions';
import { GenericManager, FieldSpec } from './hrbp/GenericManager';
import { WorkforceWorkspace, GovernanceWorkspace } from './hrbp/WorkforceWorkspace';
import { DashboardView, OrgView } from './hrbp/Views';
import { Pips } from './hrbp/Pips';
import { Transfers } from './hrbp/Transfers';
import { Surveys } from './hrbp/Surveys';
import { Okrs, Probation, Promotions, Quarterly } from './hrbp/TalentCycle';
import { MyHrbp, MyLearning, Recognition, WellnessList } from './hrbp/SelfService';
import { ProjectManagerWorkspace } from './hrbp/ProjectManagerWorkspace';
import { MySkills, TeamSkills } from './hrbp/Skills';
import { TalentSuggest } from './hrbp/TalentSuggest';
import { hrbpService } from '../services/hrbpService';
import { hrbpNav, hrbpNavItems, type Section } from './hrbp/hrbpNav';
import { useLoad } from './common/loadUi';
import { Card, Field, Notice, btnPrimary, input, useRunner } from './hrbp/ui';
import { BpInbox, BpMine, BpRoles, BpRouting, BpScopes } from './bp/BusinessPartners';

const RISK = ['LOW', 'MEDIUM', 'HIGH'];
const riskTone = (r: string) => (r === 'HIGH' ? 'red' : r === 'MEDIUM' ? 'amber' : 'green') as 'red' | 'amber' | 'green';

// "Title | TYPE | hours" per line <-> learning steps
const stepsParse = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [title, type, hours] = l.split('|').map((x) => x.trim()); return { title, type: (type || 'COURSE').toUpperCase(), hours: Number(hours) || 0 }; });
const stepsFormat = (v: any[]) => (v || []).map((s) => `${s.title} | ${s.type} | ${s.hours}`).join('\n');
// "employee id | READINESS" per line is awkward, so successors are entered as "Name | READY_NOW" and matched by name on the client
const makeSuccParse = (users: User[]) => (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const [name, readiness] = l.split('|').map((x) => x.trim());
  const u = users.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return { employeeUid: u?.id || name, readiness: (readiness || 'THREE_PLUS_YEARS').toUpperCase() };
});
const succFormat = (v: any[]) => (v || []).map((s) => `${s.employeeName} | ${s.readiness}`).join('\n');

/** HR Business Partner: self-service for everyone (my HRBP, learning, pulse surveys, recognition, wellness) and the HRBP toolkit for HR. */
export const HrbpModule: React.FC<{ currentUser: User; users: User[] }> = ({ currentUser, users }) => {
  const manage = !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['hrbp.manage']);
  const view = manage || hasAnyPerm(currentUser.perms, ['hrbp.view']);
  // Business Partner flags (is this person someone's partner?) come from the server.
  const bpMeta = useLoad(() => hrbpService.get('bp-meta'), []);
  const items = hrbpNavItems(view, manage, !!bpMeta.data?.isBp);
  const [bpRole, setBpRole] = useState('');
  const { section: chosen } = hrbpNav.useNav();
  // The sections live in the app sidebar (like Payroll and Employee); this page publishes which ones this person may open.
  const itemsKey = items.map((i) => i.key).join(',');
  useEffect(() => { hrbpNav.publish(items); }, [itemsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => hrbpNav.publish([]), []);
  const section = hrbpNav.resolve(chosen === 'planner' ? 'manager' : chosen, items) as Section;
  const currentSection=items.find(x=>x.key===section);

  const Body = () => {
    switch (section) {
      case 'bpMine': return <BpMine canLookup={view} />;
      case 'bpInbox': return <BpInbox />;
      case 'bpRoles': return <BpRoles manage={manage} openScopes={(id) => { setBpRole(id); hrbpNav.setSection('bpScopes'); }} />;
      case 'bpScopes': return <BpScopes manage={manage} roleId={bpRole} setRoleId={setBpRole} />;
      case 'bpRouting': return <BpRouting manage={manage} />;
      case 'dash': return <><WorkforceWorkspace /><DashboardView /></>;
      case 'governance': return <GovernanceWorkspace />;
      case 'workforce': return <WorkforceWorkspace />;
      case 'rules': return <GenericManager key="rules" title="HRBP assignment rules" subtitle="Department and business unit rules override the unit default. Leave both empty for a company-wide rule." prefix="rule" users={users} allowDelete={false} blank={{active:true}} fields={[{key:'businessUnitId',label:'Business unit (optional)',type:'master',source:'bu-list',display:'name'},{key:'department',label:'Department (optional)',type:'text'},{key:'hrbpUid',label:'HRBP',type:'person'},{key:'active',label:'Active',type:'checkbox'}]} row={x=>({title:x.hrbpName,sub:x.department||'Company or business unit',pill:{text:x.active?'Active':'Inactive',tone:x.active?'green':'slate'}})} />;
      case 'org': return <OrgView />;
      case 'map': return (
        <GenericManager key="map" title="People mapping" subtitle="Business unit, cost centre, client allocation, billable status and HRBP for every employee. Drafts made when someone joins or is confirmed show here until you complete them." prefix="map" users={users} allowDelete={false}
          fields={[
            { key: 'employeeUid', label: 'Employee', type: 'person' }, { key: 'businessUnitId', label: 'Business unit', type: 'master', source:'bu-list',display:'name' }, { key: 'costCentreId', label: 'Cost centre', type: 'master',source:'cost-list',display:'code' },
            { key: 'hrbpUid', label: 'HR business partner', type: 'person' }, { key: 'employmentStatus', label: 'Employment status', type: 'select', options: ['PROBATION', 'CONFIRMED', 'NOTICE', 'CONTRACT', 'EXITED'] },
            { key: 'billable', label: 'Available for billable work when unassigned', type: 'checkbox' }, { key: 'clientAllocation', label: 'Project / client allocations', type: 'allocation', wide: true },
          ] as FieldSpec[]}
          blank={{ employmentStatus: 'CONFIRMED', clientAllocation: [], billable: false }}
          row={(m) => ({ title: m.employeeName, sub: `${m.businessUnit || 'No business unit'}${m.costCentre ? ` - ${m.costCentre}` : ''} - HRBP: ${m.hrbpName || 'none'}${m.clientAllocation?.length ? ` - ${m.clientAllocation.map((a: any) => `${a.client} ${a.percent}%`).join(', ')}` : ''}`, pill: m.draft ? { text: 'needs completing', tone: 'amber' } : { text: m.billablePercent === undefined ? (m.billable ? 'Legacy billable' : 'Non-billable') : `${m.billablePercent}% billable`, tone: m.billable ? 'green' : 'slate' } })} />
      );
      case 'bunits': return (
        <GenericManager key="bunits" title="Business units" subtitle="The head and default HRBP of each unit. A mapping saved without an HRBP gets its unit's default." prefix="bu" users={users} allowDelete={false} blank={{active:true}}
          fields={[
            { key: 'name', label: 'Name', type: 'text' }, { key: 'headUid', label: 'Head of the unit', type: 'person' },
            { key: 'defaultHrbpUid', label: 'Default HR business partner', type: 'person' }, { key: 'description', label: 'Description', type: 'textarea' },{key:'active',label:'Active',type:'checkbox'},
          ] as FieldSpec[]}
          row={(u) => ({ title: u.name, sub: `${u.headName ? `Head: ${u.headName}` : 'No head set'}${u.defaultHrbpName ? ` - HRBP: ${u.defaultHrbpName}` : ''}` })} />
      );
      case 'cost': return (
        <GenericManager key="cost" title="Cost centres" subtitle="Maintain the financial units and their owners. Deactivate rather than delete historical records." prefix="cost" users={users} allowDelete={false}
          fields={[{ key: 'code', label: 'Cost centre code', type: 'text' }, { key: 'name', label: 'Name', type: 'text' }, { key: 'ownerUid', label: 'Owner', type: 'person' }, { key: 'budget', label: 'Budget (INR)', type: 'number' }, { key: 'active', label: 'Active', type: 'checkbox' }]}
          blank={{ active: true }} row={m => ({ title: `${m.code} · ${m.name}`, sub: m.ownerName || 'No owner', pill: { text: m.active ? 'Active' : 'Inactive', tone: m.active ? 'green' : 'slate' } })} />
      );
      case 'pos': return (
        <GenericManager key="pos" title="Positions" subtitle="Roles in the organisation, filled or vacant. Vacant ones show as dashed boxes on the org chart." prefix="pos" users={users} allowDelete={false}
          fields={[
            { key: 'title', label: 'Position', type: 'text' }, { key: 'department', label: 'Department', type: 'text' }, { key: 'businessUnit', label: 'Business unit', type: 'text' },
            { key:'reportsToPositionId',label:'Reports to position',type:'master',source:'pos-list',display:'title' }, { key: 'reportsToUid', label: 'Legacy reporting manager', type: 'person' }, {key:'grade',label:'Grade / level',type:'text'},{key:'criticalReason',label:'Criticality reason',type:'textarea'}, { key: 'status', label: 'Status', type: 'select', options: ['VACANT', 'FILLED', 'APPROVED_VACANCY', 'ON_HOLD', 'PLANNED', 'CLOSED'] },
            { key: 'incumbentUid', label: 'Person in the role (if filled)', type: 'person' }, { key: 'critical', label: 'Critical role', type: 'checkbox' },
            { key: 'requisitionRef', label: 'Hiring requisition (optional)', type: 'text', hint: 'The requisition number, if one is open.' }, { key: 'notes', label: 'Notes', type: 'textarea' },
          ] as FieldSpec[]}
          blank={{ status: 'VACANT' }}
          row={(p) => ({ title: p.title, sub: `${p.department || 'No department'}${p.reportsToName ? ` - reports to ${p.reportsToName}` : ''}${p.status === 'FILLED' && p.incumbentName ? ` - ${p.incumbentName}` : ''}${p.requisitionRef ? ` - ${p.requisitionRef}` : ''}`, pill: { text: `${p.critical ? 'critical, ' : ''}${p.status.toLowerCase()}`, tone: p.status === 'VACANT' ? (p.critical ? 'red' : 'amber') : 'green' } })} />
      );
      case 'transfer': return <Transfers users={users} />;
      case 'talent': return (
        <div className="space-y-4">
        <TalentSuggest />
        <GenericManager key="talent" title="Quarterly talent review" subtitle="Rate performance and potential from 1 to 3 to place each person on the 9-box grid." prefix="talent" users={users} allowDelete={false}
          fields={[
            { key: 'employeeUid', label: 'Employee', type: 'person' }, { key: 'quarter', label: 'Quarter', type: 'text', hint: 'Like 2026-Q4. Empty = this quarter.' },
            { key: 'performance', label: 'Performance (1-3)', type: 'number' }, { key: 'potential', label: 'Potential (1-3)', type: 'number' },
            { key: 'flightRisk', label: 'Flight risk', type: 'select', options: RISK }, { key: 'notes', label: 'Notes', type: 'textarea' },
          ]}
          row={(t) => ({ title: `${t.employeeName} - ${t.quarter}`, sub: `${t.box?.label || ''}${t.notes ? ` - ${t.notes}` : ''}`, pill: { text: `${t.flightRisk.toLowerCase()} risk`, tone: riskTone(t.flightRisk) } })} />
        </div>
      );
      case 'kpi': return (
        <GenericManager key="kpi" title="KPI governance" subtitle="Green is 90% of target or more, amber 70%, red below." prefix="kpi" users={users} allowDelete={false}
          fields={[
            { key: 'scope', label: 'For', type: 'select', options: ['EMPLOYEE', 'DEPARTMENT'] }, { key: 'employeeUid', label: 'Employee (if for a person)', type: 'person' }, { key: 'department', label: 'Department (if for a team)', type: 'text' },
            { key: 'name', label: 'KPI', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'direction', label: 'Better when', type: 'select', options: [{ value: 'HIGHER', label: 'Higher is better' }, { value: 'LOWER', label: 'Lower is better' }] },
            { key: 'target', label: 'Target', type: 'number' }, { key: 'actual', label: 'Actual so far (manual measurement only)', type: 'number' }, {key:'measurementMode',label:'Measurement method',type:'select',options:[{value:'MANUAL',label:'Manually measured result'},{value:'VERIFIED_COUNT',label:'Count manager-verified evidence'}]},{key:'pmTargetRef',label:'Linked performance target (evidence count)',type:'master',source:'pm-target-list',display:'name'},{key:'weight',label:'Relative weight (1–100)',type:'number'}, { key: 'period', label: 'Period', type: 'text', hint: 'Like 2026-Q4' },
          ]}
          blank={{ scope: 'EMPLOYEE', direction: 'HIGHER',measurementMode:'MANUAL',weight:1 }}
          row={(k) => ({ title: `${k.name} - ${k.employeeName || k.department}`, sub: `${k.period} - target ${k.target}${k.unit ? ` ${k.unit}` : ''}, actual ${k.actual ?? 'not entered'}${k.attainment !== null ? ` (${k.attainment}%)` : ''}`, pill: { text: k.status.replace('_', ' ').toLowerCase(), tone: k.status === 'GREEN' ? 'green' : k.status === 'AMBER' ? 'amber' : k.status === 'RED' ? 'red' : 'slate' } })} />
      );
      case 'pip': return <Pips users={users} />;
      case 'probation': return <Probation users={users} />;
      case 'okr': return <Okrs users={users} />;
      case 'promo': return <Promotions users={users} />;
      case 'quarterly': return <Quarterly />;
      case 'retention': return (
        <GenericManager key="ret" title="Retention planning" subtitle="One plan per person. High-risk people from the talent review belong here." prefix="retention" users={users}
          fields={[
            { key: 'employeeUid', label: 'Employee', type: 'person' }, { key: 'risk', label: 'Risk', type: 'select', options: RISK }, { key: 'reasons', label: 'Why might they leave?', type: 'textarea' },
            { key: 'actions', label: 'What will we do?', type: 'textarea' }, { key: 'ownerUid', label: 'Owner', type: 'person' }, { key: 'status', label: 'Status', type: 'select', options: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'LEFT'] }, { key: 'reviewOn', label: 'Review on', type: 'date' },
          ]}
          blank={{ risk: 'MEDIUM', status: 'OPEN' }}
          row={(r) => ({ title: r.employeeName, sub: `${r.actions || r.reasons || ''}${r.ownerName ? ` - owner ${r.ownerName}` : ''}`, pill: { text: `${r.risk.toLowerCase()} - ${r.status.toLowerCase().replace('_', ' ')}`, tone: riskTone(r.risk) } })} />
      );
      case 'succ': return (
        <GenericManager key="succ" title="Succession planning" subtitle="A critical role needs at least one person who is ready now." prefix="succ" users={users}
          fields={[
            { key: 'role', label: 'Role', type: 'text' }, { key: 'incumbentUid', label: 'Current holder', type: 'person' }, { key: 'critical', label: 'Critical role', type: 'checkbox' },
            { key: 'successors', label: 'Successors', type: 'lines', hint: 'One per line: Name | READY_NOW, ONE_TO_TWO_YEARS or THREE_PLUS_YEARS', parse: makeSuccParse(users), format: succFormat, wide: true },
            { key: 'notes', label: 'Notes', type: 'textarea' },
          ]}
          row={(s) => ({ title: `${s.role}${s.incumbentName ? ` - ${s.incumbentName}` : ''}`, sub: (s.successors || []).map((x: any) => `${x.employeeName} (${x.readiness.toLowerCase().replace(/_/g, ' ')})`).join(', ') || 'No successor named', pill: { text: s.gap === 'NO_SUCCESSOR' ? 'no ready successor' : s.gap === 'THIN' ? 'thin cover' : s.gap === 'COVERED' ? 'covered' : 'ok', tone: s.gap === 'NO_SUCCESSOR' ? 'red' : s.gap === 'THIN' ? 'amber' : 'green' } })} />
      );
      case 'needs': return (
        <GenericManager key="needs" title="Training needs" prefix="need" users={users}
          fields={[
            { key: 'employeeUid', label: 'Employee', type: 'person' }, { key: 'skill', label: 'Skill or topic', type: 'text' },
            { key: 'source', label: 'Where it came from', type: 'select', options: ['REVIEW', 'MANAGER', 'SELF', 'PIP', 'OTHER'] }, { key: 'priority', label: 'Priority', type: 'select', options: RISK },
            { key: 'status', label: 'Status', type: 'select', options: ['OPEN', 'PLANNED', 'DONE'] }, { key: 'notes', label: 'Notes', type: 'textarea' },
          ]}
          blank={{ source: 'MANAGER', priority: 'MEDIUM', status: 'OPEN' }}
          row={(n) => ({ title: `${n.employeeName}: ${n.skill}`, sub: `from ${n.source.toLowerCase()}`, pill: { text: n.status.toLowerCase(), tone: n.status === 'DONE' ? 'green' : 'blue' } })} />
      );
      case 'paths': return <PathsAdmin users={users} />;
      case 'certs': return (
        <GenericManager key="certs" title="Certification and compliance tracker" subtitle="Expired items are flagged red; items expiring in 60 days amber." prefix="cert" users={users}
          fields={[
            { key: 'employeeUid', label: 'Employee', type: 'person' }, { key: 'name', label: 'Certificate or compliance item', type: 'text' }, { key: 'issuer', label: 'Issued by', type: 'text' },
            { key: 'issuedOn', label: 'Issued on', type: 'date' }, { key: 'expiresOn', label: 'Expires on', type: 'date' }, { key: 'mandatory', label: 'Mandatory', type: 'checkbox' },
          ]}
          row={(c) => ({ title: `${c.employeeName}: ${c.name}`, sub: `${c.issuer || ''}${c.expiresOn ? ` - expires ${c.expiresOn}` : ' - no expiry'}`, pill: { text: c.status.replace('_', ' ').toLowerCase(), tone: c.status === 'EXPIRED' ? 'red' : c.status === 'EXPIRING' ? 'amber' : 'green' } })} />
      );
      case 'surveysAdmin': return <Surveys manage />;
      case 'wellAdmin': return (
        <GenericManager key="well" title="Wellness programs" prefix="well" users={users}
          fields={[
            { key: 'title', label: 'Title', type: 'text' }, { key: 'type', label: 'Type', type: 'select', options: ['EVENT', 'PROGRAM', 'CHALLENGE'] }, { key: 'date', label: 'Date', type: 'date' },
            { key: 'description', label: 'Description', type: 'textarea' }, { key: 'active', label: 'Open for joining', type: 'checkbox' },
          ]}
          blank={{ type: 'EVENT', active: true }}
          row={(w) => ({ title: w.title, sub: `${w.type.toLowerCase()}${w.date ? ` - ${w.date}` : ''} - ${w.participantCount} joined`, pill: { text: w.active ? 'open' : 'closed', tone: w.active ? 'green' : 'slate' } })} />
      );
      case 'manager': return <ProjectManagerWorkspace />;
      case 'planner': return <ProjectManagerWorkspace initialPlanner />;
      case 'skills': return <MySkills />;
      case 'teamSkills': return <TeamSkills />;
      case 'me': return <MyHrbp />;
      case 'learning': return <MyLearning />;
      case 'pulse': return <Surveys manage={false} />;
      case 'recog': return <Recognition users={users} me={currentUser} />;
      default: return <WellnessList />;
    }
  };

  return (
    // The AI project manager and planner keep their own look: the app-wide styles skip anything inside .ws-untouched.
    <div className={`flex-1 min-w-0 overflow-y-auto ${section==='planner'?'':'bg-slate-50/70'} ${section==='planner'||section==='manager'?'ws-untouched':''}`}>
      <div className="mx-auto w-full max-w-7xl space-y-5 p-4 md:p-6">
        {!section.startsWith('bp') && <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-widest text-orange-600">People &amp; business</div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{section==='planner'?'HR Business Partner':currentSection?.label||'HR Business Partner'}</h1>
          <p className="mt-1 text-sm text-slate-500">{section==='planner'?'Organisation, talent, performance governance, engagement, learning and succession.':'HR Business Partner / '+(currentSection?.group||'Workspace')}</p>
        </div>}
        <div className="min-w-0">{Body()}</div>
      </div>
    </div>
  );
};

/** Learning paths (HRBP-012): build a path of steps, assign it to people, and follow progress. */
const PathsAdmin: React.FC<{ users: User[] }> = ({ users }) => {
  const [pathId, setPathId] = useState('');
  const [who, setWho] = useState<string[]>([]);
  const [due, setDue] = useState('');
  return (
    <div className="space-y-6">
      <GenericManager key="paths" title="Learning paths" subtitle="A path is an ordered list of steps." prefix="path" users={users}
        fields={[
          { key: 'name', label: 'Name', type: 'text' }, { key: 'role', label: 'For role (optional)', type: 'text' },
          { key: 'steps', label: 'Steps', type: 'lines', hint: 'One per line: Title | COURSE, READING, PROJECT or CERTIFICATION | hours', parse: stepsParse, format: stepsFormat, wide: true },
        ]}
        row={(p) => ({ title: p.name, sub: `${p.steps.length} steps${p.role ? ` - for ${p.role}` : ''}` })} />
      <AssignPath users={users} pathId={pathId} setPathId={setPathId} who={who} setWho={setWho} due={due} setDue={setDue} />
    </div>
  );
};

const AssignPath: React.FC<{ users: User[]; pathId: string; setPathId: (v: string) => void; who: string[]; setWho: (v: string[]) => void; due: string; setDue: (v: string) => void }> = ({ users, pathId, setPathId, who, setWho, due, setDue }) => {
  const paths = useLoad(() => hrbpService.get('path-list'), []);
  const { run, busy, note } = useRunner();
  const staff = users.filter((u) => u.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Card title="Assign a path" subtitle="People are emailed and can tick off steps in My learning.">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Path"><select className={input} value={pathId} onChange={(e) => setPathId(e.target.value)}><option value="">Choose</option>{(paths.data?.items || []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Due date (optional)"><input className={input} type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="People (Ctrl or Cmd to pick several)"><select multiple className={`${input} h-24`} value={who} onChange={(e) => setWho(Array.from(e.target.selectedOptions).map((o) => o.value))}>{staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      </div>
      <button className={`${btnPrimary} mt-3`} disabled={busy || !pathId || who.length === 0} onClick={() => run(async () => { await hrbpService.post('path-assign', { pathId, employeeUids: who, dueOn: due }); setWho([]); }, 'Assigned.')}>Assign and email</button>
    </Card>
  );
};
