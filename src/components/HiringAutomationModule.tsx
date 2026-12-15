import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Workflow, Mail, CalendarDays, AlertCircle, Activity } from 'lucide-react';
import { User } from '../types';
import { flowService, type FlowState } from '../services/flowService';
import { flowNav, type FlowSection } from './hiringflow/flowNav';
import { AutomationHome } from './hiringflow/AutomationHome';
import { AutomationActivity } from './hiringflow/AutomationActivity';
import { FlowBuilder } from './hiringflow/FlowBuilder';
import { FlowRuns } from './hiringflow/FlowRuns';
import { FollowUps } from './hiringflow/FollowUps';
import { InterviewSlots } from './hiringflow/InterviewSlots';
import { ToastProvider } from './leave/ui';

export type NewFlowStart = 'standard' | 'empty';

/**
 * Hiring > Automation, for the people who manage hiring: build the flows and watch applicants move through them.
 * The tasks a flow creates are on Hiring Home.
 */
export const HiringAutomationModule: React.FC<{ currentUser: User; users: User[] }> = ({ users }) => {
  const [flow, setFlow] = useState<FlowState | null>(null);
  const load = useCallback(() => { flowService.state().then((r) => setFlow(r as any)).catch(() => undefined); }, []);
  useEffect(load, [load]);
  const section = flowNav.useNav().section as FlowSection;

  // Opening a flow (or starting a new one) from the list lands in the flow builder.
  const [target, setTarget] = useState<{ id: string | null; adding: boolean; from: NewFlowStart; n: number }>({ id: null, adding: false, from: 'standard', n: 0 });
  const toBuilder = (id: string | null, adding: boolean, from: NewFlowStart = 'standard') => { setTarget((t) => ({ id, adding, from, n: t.n + 1 })); flowNav.setSection('flow'); };
  // After a reload there is no chosen flow, so the builder gives way to the list.
  const view: FlowSection = (section === 'flow' && target.n === 0) || section === 'rules' ? 'workflows' : section;
  const toList = () => { load(); flowNav.setSection('workflows'); };

  return (
    <ToastProvider>
      <div className="min-w-0 flex-1 space-y-5 overflow-y-auto px-4 pb-10 pt-4 sm:px-8">
        <div className="grid items-start gap-4 lg:grid-cols-[215px_minmax(0,1fr)]"><nav className="hx-card space-y-1 p-2" aria-label="Hiring settings">{([{value:'workflows',label:'Workflows',description:'Hiring stages',Icon:Workflow},{value:'followups',label:'Follow-ups',description:'Reminders and emails',Icon:Mail},{value:'slots',label:'Interview slots',description:'Availability',Icon:CalendarDays},{value:'runs',label:'Needs attention',description:'Applicant exceptions',Icon:AlertCircle},{value:'activity',label:'Activity',description:'Automation history',Icon:Activity}] as const).map(s => <button type="button" key={s.value} aria-current={(view === 'flow' ? 'workflows' : view) === s.value ? 'page' : undefined} onClick={() => flowNav.setSection(s.value)} className={`flex w-full items-center gap-3 rounded-lg p-3 text-left ${(view === 'flow' ? 'workflows' : view) === s.value ? 'hx-nav-active' : 'hover:bg-slate-50'}`}><s.Icon size={18}/><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{s.label}{s.value === 'runs' && !!flow?.counts?.STUCK ? ` (${flow.counts.STUCK})` : ''}</span><span className="block text-xs text-slate-500">{s.description}</span></span></button>)}</nav><section className="hx-card min-w-0 space-y-4 p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-slate-900">{view === 'workflows' || view === 'flow' ? 'Hiring workflows' : view === 'runs' ? 'Applicants requiring attention' : view === 'slots' ? 'Interview availability' : view === 'followups' ? 'Follow-ups' : 'Activity log'}</h3><p className="text-sm text-slate-500">{view === 'runs' ? 'Fix or remove applicants the flow cannot move on its own.' : view === 'activity' ? 'Everything the automation did, newest first.' : view === 'slots' ? 'Times interviewers are free, for HR or candidates to pick.' : view === 'followups' ? 'Reminders the app sends when someone has not acted.' : 'Build the steps every applicant goes through.'}</p></div>
          {view === 'workflows' && <button type="button" onClick={() => toBuilder(null, true)} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-[#4C3EB0] px-4 text-[13px] font-semibold text-white hover:bg-[#3F3393]"><Plus className="h-4 w-4" />New flow</button>}
        </div>
        {view === 'workflows' && <AutomationHome onOpenFlow={(id) => toBuilder(id, false)} onCreate={(from) => toBuilder(null, true, from)} onShowStuck={() => flowNav.setSection('runs')} />}
        {view === 'flow' && <FlowBuilder key={target.n} onChanged={load} initialFamilyId={target.id} startAdding={target.adding} startFrom={target.from} onBack={toList} />}
        {view === 'followups' && <FollowUps onShowActivity={() => flowNav.setSection('activity')} />}
        {view === 'slots' && <InterviewSlots users={users} />}
        {view === 'runs' && <FlowRuns people={flow?.people || []} onChanged={load} />}
        {view === 'activity' && <AutomationActivity />}
        </section></div>
      </div>
    </ToastProvider>
  );
};
