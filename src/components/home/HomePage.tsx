import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Settings2, Users, Briefcase, CalendarDays, CreditCard, ArrowRight, ClipboardList, CheckCircle2, FileText, Search } from 'lucide-react';
import type { DashboardWidget, WidgetId, WidgetTarget } from '../../../shared/dashboard';
import { dashboardService } from '../../services/dashboardService';
import { homeService } from '../../services/homeService';
import { Notice, niceDate } from '../leave/ui';
import { WidgetCard } from './HomeDashboard';
import { useLoad } from './useLoad';
import { planAllows } from '../../utils/planAccess';
import { ManageHome } from './ManageHome';
import { ProfileCard } from './cards/ProfileCard';
import { MoodCard } from './cards/MoodCard';
import { CalendarCard } from './cards/CalendarCard';
import { AttendanceCard } from './cards/AttendanceCard';
import { QuickLinksCard, QuickReportsCard } from './cards/QuickCards';
import { OnLeaveCard } from './cards/OnLeaveCard';
import { CelebrationsCard } from './cards/CelebrationsCard';
import { AnnouncementsCard } from './cards/AnnouncementsCard';
import { LoginSummaryCard } from './cards/LoginSummaryCard';
import { AcksCard } from './cards/AcksCard';
import { MyTasks, taskRows } from './HomeOverview';
import { Masonry } from './Masonry';
import { lifecycleService } from '../../services/lifecycleService';
import { pipelineService } from '../../services/pipelineService';
import { LeaveBalanceCard, PipelineChart, QuickActionsGrid, TeamAttendanceCard, UpcomingCard } from './HomeBlocks';

interface Props { fallbackName?: string; onOpen: (target: WidgetTarget) => void; isAdmin?: boolean; features?: string[] | null }

// These dashboard widgets have their own full card on Home now.
const REPLACED: WidgetId[] = ['attendance', 'acknowledgements', 'latest-payslip'];
// Leave balance is a personal, low-urgency item and sits beside the profile.
const LEFT_WIDGETS: WidgetId[] = ['leave-balance'];


const panel = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm';
const link = 'inline-flex items-center gap-1 text-xs font-semibold text-[#B54708] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#C64B08] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#A63C06] disabled:opacity-50 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const secondary = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const heading = 'flex items-center gap-2 text-sm font-semibold text-slate-900';
const labelStatus = (status: unknown) => String(status || 'Unknown').toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

const WorkspaceTile: React.FC<{ label: string; value: React.ReactNode; Icon: typeof Users; detail: string; onClick?: () => void }> = ({ label, value, Icon, detail, onClick }) => {
  const body = <><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#C64B08]"><Icon className="h-5 w-5" aria-hidden /></span><span className="min-w-0 flex-1"><span className="block text-xs font-medium text-slate-600">{label}</span><span className="mt-1 block text-xl font-bold tracking-tight text-slate-950 tabular-nums">{value}</span><span className="mt-1 block text-[11px] text-slate-500">{detail}</span></span></>;
  const cls = panel + ' flex items-center gap-3 text-left';
  return onClick ? <button type="button" className={cls + ' hover:border-orange-300 transition-colors focus-visible:outline focus-visible:outline-2'} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
};

const Priorities: React.FC<{ widgets: DashboardWidget[]; onOpen: (t: WidgetTarget) => void; loading: boolean; error: string | null }> = ({ widgets, onOpen, loading, error }) => {
  const [filter, setFilter] = useState('All');
  const rows = taskRows(widgets);
  const category = (key: string) => ['ap', 'rq'].includes(key) ? 'Approvals' : ['rr', 'ak', 'mr'].includes(key) ? 'Follow-ups' : 'Tasks';
  const tabs = ['All', 'Approvals', 'Tasks', 'Follow-ups'];
  const visible = rows.filter(r => filter === 'All' || category(r.key) === filter);
  return <section id="home-my-tasks" className={panel}>
    <div className="mb-4 flex items-center justify-between gap-2"><h2 className={heading}><ClipboardList className="h-5 w-5 text-slate-500" />Today’s priorities</h2><span className="text-xs font-semibold text-[#B54708]">{rows.reduce((n,r)=>n+r.count,0)} pending</span></div>
    <div className="flex flex-wrap gap-1 border-b border-slate-100 pb-2" aria-label="Priority filters">{tabs.map(t => <button key={t} type="button" aria-pressed={filter===t} onClick={()=>setFilter(t)} className={'rounded-md px-2 py-1.5 text-xs font-medium ' + (filter===t?'bg-orange-50 text-[#B54708]':'bg-slate-50 text-slate-600 hover:bg-slate-100')}>{t} ({rows.filter(r=>t==='All'||category(r.key)===t).reduce((n,r)=>n+r.count,0)})</button>)}</div>
    {error ? <p className="py-5 text-sm text-rose-700">{error}</p> : loading && !rows.length ? <p className="py-5 text-sm text-slate-500" role="status">Loading priorities…</p> : !visible.length ? <p className="py-6 text-center text-sm text-slate-500">Nothing waiting in this view.</p> : <ul className="divide-y divide-slate-100">{visible.map(r=><li key={r.key}><button type="button" disabled={!r.target} onClick={()=>r.target&&onOpen(r.target)} className="flex w-full items-center gap-2 py-3 text-left hover:bg-slate-50 disabled:cursor-default"><span className="rounded-lg bg-slate-100 p-2 text-slate-600"><r.Icon className="h-4 w-4"/></span><span className="min-w-0 flex-1 text-xs font-medium text-slate-800">{r.text}</span><span className="rounded bg-orange-50 px-1.5 py-1 text-[10px] font-medium text-[#B54708]">{category(r.key)}</span>{r.target&&<ArrowRight className="h-4 w-4 shrink-0 text-slate-400"/>}</button></li>)}</ul>}
  </section>;
};

const HiringPanel: React.FC<{ refreshKey: number; onOpen: (t: WidgetTarget) => void; widget?: DashboardWidget }> = ({ refreshKey, onOpen, widget }) => {
  const board = useLoad(()=>pipelineService.board(),[refreshKey]);
  const rows: any[] = board.data?.rows || [];
  const stages = [{label:'Candidates',terms:[]},{label:'Screening',terms:['screen']},{label:'Interview',terms:['interview']},{label:'Offer',terms:['offer','selected']},{label:'Joined',terms:['join','hired']}];
  const counts = stages.map(s=>s.terms.length?rows.filter(r=>s.terms.some(t=>String(r.status||'').toLowerCase().includes(t))).length:rows.length);
  const max = Math.max(1,...counts);
  const colors = ['#C4B5FD','#93C5FD','#7DD3FC','#6EE7B7','#86EFAC'];
  return <section className={panel}><div className="mb-4 flex items-center justify-between gap-2"><h2 className={heading}><Briefcase className="h-5 w-5 text-[#C64B08]"/>Hiring pipeline</h2><button type="button" className={link} onClick={()=>onOpen(widget?.target || {module:'talent-acquisition-overview'})}>View hiring <ArrowRight className="h-3 w-3"/></button></div>
    {typeof widget?.data?.open==='number'&&<p className="mb-4 text-sm text-slate-600"><strong className="mr-1 text-xl text-slate-950">{widget.data.open}</strong> open requisitions</p>}
    {board.error?<p className="text-xs text-slate-500">Pipeline data unavailable.</p>:board.loading&&!board.data?<p className="text-xs text-slate-500" role="status">Loading pipeline…</p>:<div className="space-y-3">{stages.map((stage,i)=><div key={stage.label} className="grid grid-cols-[75px_1fr_30px] items-center gap-2 text-xs"><span className="text-slate-700">{stage.label}</span><span className="h-3 overflow-hidden rounded bg-slate-100"><span className="block h-full rounded transition-all motion-reduce:transition-none" style={{width:(counts[i]/max*100)+'%',background:colors[i]}}/></span><strong className="text-right tabular-nums text-slate-800">{counts[i]}</strong></div>)}</div>}
  </section>;
};

const PayrollPanel: React.FC<{ widget: DashboardWidget; onOpen: (t: WidgetTarget) => void }> = ({widget,onOpen}) => {
  const run = widget.data?.run;
  const status = String(run?.status||'').toUpperCase();
  const stage = status==='DRAFT'?0:status==='APPROVED'?1:['PAID','DISBURSED','PUBLISHED','CLOSED'].includes(status)?2:-1;
  return <section className={panel}><div className="mb-4 flex items-center justify-between gap-2"><h2 className={heading}><CreditCard className="h-5 w-5 text-[#C64B08]"/>Payroll processing</h2>{widget.target&&<button type="button" className={link} onClick={()=>onOpen(widget.target!)}>View details <ArrowRight className="h-3 w-3"/></button>}</div>
    {!run?<p className="py-5 text-sm text-slate-500">No payroll run yet.</p>:<><p className="text-xs text-slate-500">Latest payroll · {run.month}</p><p className="mt-2 text-lg font-semibold text-slate-900">{labelStatus(status)}</p>{stage>=0&&<div className="mt-5 grid grid-cols-3 gap-2">{['Draft','Approved','Finalized'].map((name,i)=><div key={name} className="flex flex-col items-center gap-2 text-center"><span className={'flex h-8 w-8 items-center justify-center rounded-full border '+(i<=stage?'border-orange-600 bg-orange-50 text-[#B54708]':'border-slate-200 text-slate-400')}>{i<stage?<CheckCircle2 className="h-5 w-5"/>:i+1}</span><span className="text-xs text-slate-600">{name}</span><span className={'h-1 w-full rounded '+(i<=stage?'bg-orange-600':'bg-slate-100')}/></div>)}</div>}</>}
  </section>;
};

const DirectoryPanel: React.FC<{ refreshKey: number; onOpen: (t: WidgetTarget) => void }> = ({refreshKey,onOpen}) => {
  const dir=useLoad(()=>lifecycleService.directory(),[refreshKey]);
  const [query,setQuery]=useState('');
  const people:any[]=dir.data?.people||[];
  const filtered=people.filter(p=>[p.name,p.empId,p.department,p.departmentName,p.title,p.designation].some(v=>String(v||'').toLowerCase().includes(query.trim().toLowerCase())));
  return <section className={panel}><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className={heading}><Users className="h-5 w-5 text-slate-500"/>Employee directory</h2><button type="button" className={link} onClick={()=>onOpen({module:'people',section:'directory'})}>View directory <ArrowRight className="h-3 w-3"/></button></div>
    <div className="mb-3 flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2"><Search className="h-4 w-4 text-slate-400"/><input aria-label="Search employees" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search employees…" className="w-full bg-transparent text-sm outline-none focus-visible:ring-2 focus-visible:ring-orange-400"/></div>
    {dir.error?<p className="py-4 text-sm text-slate-500">Directory unavailable.</p>:dir.loading&&!dir.data?<p role="status" className="py-4 text-sm text-slate-500">Loading employees…</p>:<><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-50 text-slate-600"><tr>{['Employee','Department','Role','Status'].map(h=><th key={h} scope="col" className="px-2 py-2 font-semibold">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filtered.slice(0,5).map((p,i)=><tr key={p.uid||p.id||i}><td className="px-2 py-3"><div className="flex items-center gap-2"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 font-semibold text-slate-600">{String(p.name||'?').slice(0,1).toUpperCase()}</span><span><strong className="block text-slate-800">{p.name||'Unnamed'}</strong><span className="text-slate-500">{p.empId||''}</span></span></div></td><td className="px-2 py-3 text-slate-600">{p.departmentName||p.department||'—'}</td><td className="px-2 py-3 text-slate-600">{p.title||p.designation||'—'}</td><td className="px-2 py-3"><span className={'whitespace-nowrap rounded-full px-2 py-1 font-medium '+(p.active===true?'bg-emerald-50 text-emerald-700':'bg-slate-100 text-slate-600')}>{p.active===true?'Active':p.active===false?'Inactive':'—'}</span></td></tr>)}</tbody></table></div><p className="mt-3 text-xs text-slate-500">{filtered.length?('Showing '+Math.min(5,filtered.length)+' of '+filtered.length+' employees'):'No matching employees.'}</p></>}
  </section>;
};

export const HomePage: React.FC<Props> = ({ fallbackName, onOpen, isAdmin, features }) => {
  // Cards that belong to a module outside the company's plan are left off.
  const inPlan = (module: string) => planAllows(features, module);
  const leaveOn = inPlan('leave-management');
  const [tick, setTick] = useState(0);
  const [manage, setManage] = useState(false);
  const layout = useLoad(() => homeService.layout(), [tick]);
  const dash = useLoad(() => dashboardService.me(), [tick]);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  // Count one sign-in per browser tab session, not per visit to Home.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('home-login-logged')) return;
      sessionStorage.setItem('home-login-logged', '1');
    } catch { /* storage blocked: count it once per page load */ }
    void homeService.loginEvent().catch(() => undefined);
  }, []);

  const L = layout.data;
  const hidden = new Set(L?.hiddenCards || []);
  const show = (id: string) => !hidden.has(id);
  const can = L?.can;
  const planWidgets = (dash.data?.widgets || []).filter((w) => !w.target || inPlan(w.target.module));
  const widgets = planWidgets.filter((w) => !REPLACED.includes(w.id));
  const left = widgets.filter((w) => LEFT_WIDGETS.includes(w.id));
  const name = dash.data?.name || fallbackName || '';
  const first = name.split(' ')[0];
  const canManage = !!can && (can.announce || can.manageHome || can.people);
  const today = L?.today ? niceDate(L.today) : '';
  const company = !!can?.companyOverview;
  const admin = planWidgets.find(w=>w.id==='admin');
  const hiring = planWidgets.find(w=>w.id==='hiring');
  const payroll = planWidgets.find(w=>w.id==='payroll-run');
  const approvals = planWidgets.find(w=>w.id==='approvals');
  const compliance = planWidgets.find(w=>w.id==='compliance');
  const canDirectory = company && !!can?.people && inPlan('people');

  return (
    <div className="w-full h-full overflow-y-auto bg-[#F7F8FA]">
      <div className="max-w-[1680px] mx-auto p-3 sm:p-5 xl:p-6 space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-4 pb-1">
          <div><p className="mb-2 text-xs font-medium text-slate-500">Home <span aria-hidden className="mx-1">›</span> {company?'HR workspace':'My workspace'}</p><h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{company?'HR Workspace':first?'Welcome, '+first:'My Workspace'}</h1><p className="mt-1 text-sm text-slate-600">{company?'Manage your people, hiring, leave, payroll and compliance.':'Your attendance, tasks and everyday HR essentials.'}</p></div>
          <div className="flex flex-wrap items-center gap-2">{today&&<span className="mr-1 text-xs text-slate-500">{today}</span>}
            {canDirectory&&<button type="button" className={primary} onClick={()=>onOpen({module:'people',section:'directory'})}><Users className="h-4 w-4"/>Employee directory</button>}
            {canManage&&<button type="button" className={secondary} onClick={()=>setManage(true)}><Settings2 className="h-4 w-4"/>Customize</button>}
            <button type="button" className={secondary} onClick={refresh} disabled={layout.loading||dash.loading}><RefreshCw className={'h-4 w-4 '+(layout.loading||dash.loading?'animate-spin motion-reduce:animate-none':'')}/>Refresh</button>
          </div>
        </header>
        {layout.error&&<Notice tone="error">{layout.error} <button type="button" className="underline font-bold" onClick={refresh}>Try again</button></Notice>}
        {dash.error&&<Notice tone="error">{dash.error} <button type="button" className="underline font-bold" onClick={refresh}>Try again</button></Notice>}
        {company&&<>
          <section aria-label="Company overview" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {admin&&typeof admin.data?.activeEmployees==='number'&&<WorkspaceTile label="Total active employees" value={admin.data.activeEmployees} Icon={Users} detail="Current workforce" onClick={admin.target?()=>onOpen(admin.target!):undefined}/>}
            {hiring&&<WorkspaceTile label="Open requisitions" value={hiring.data.open} Icon={Briefcase} detail="Recruitment" onClick={hiring.target?()=>onOpen(hiring.target!):undefined}/>}
            {approvals&&<WorkspaceTile label="Leave & attendance requests" value={approvals.data.leave} Icon={CalendarDays} detail="Waiting for your decision" onClick={approvals.target?()=>onOpen(approvals.target!):undefined}/>}
            {payroll&&<WorkspaceTile label="Payroll status" value={payroll.data.run?labelStatus(payroll.data.run.status):'Not started'} Icon={CreditCard} detail={payroll.data.run?.month||'Latest payroll run'} onClick={payroll.target?()=>onOpen(payroll.target!):undefined}/>}
          </section>
          <div className="grid gap-3 xl:grid-cols-3 xl:items-start">
            <Priorities widgets={planWidgets} onOpen={onOpen} loading={dash.loading} error={dash.error}/>
            {inPlan('talent-hiring')&&hiring&&<HiringPanel refreshKey={tick} onOpen={onOpen} widget={hiring}/>}
            {payroll&&<PayrollPanel widget={payroll} onOpen={onOpen}/>}
          </div>
          <div className="grid gap-3 xl:grid-cols-3 xl:items-start">
            {canDirectory&&<div className="min-w-0 xl:col-span-2"><DirectoryPanel refreshKey={tick} onOpen={onOpen}/></div>}
            {compliance&&<section className={panel}><div className="mb-4 flex items-center justify-between gap-2"><h2 className={heading}><FileText className="h-5 w-5 text-[#C64B08]"/>Document governance</h2>{compliance.target&&<button type="button" className={link} onClick={()=>onOpen(compliance.target!)}>View <ArrowRight className="h-3 w-3"/></button>}</div><p className="text-3xl font-bold tabular-nums text-[#B54708]">{compliance.data.pending}</p><p className="mt-1 text-sm text-slate-600">Pending acknowledgements</p><div className="mt-4 h-2 overflow-hidden rounded bg-slate-100"><div className="h-full rounded bg-emerald-600" style={{width:Math.max(0,Math.min(100,compliance.data.rate||0))+'%'}}/></div><p className="mt-2 text-xs text-slate-500">{compliance.data.acknowledged} of {compliance.data.total} acknowledged</p></section>}
          </div>
          <h2 className="pt-2 text-base font-semibold text-slate-900">Your everyday workspace</h2>
        </>}
        {/*
          The five everyday cards come first. Wide screens: three columns. Narrower screens: the columns dissolve
          (display: contents) and the cards stack in the order profile, attendance, calendar, mood, tasks.
        */}
        <div id="home-top" className="flex flex-col gap-4 xl:grid xl:grid-cols-3 xl:items-start">
          <div className="contents xl:flex xl:flex-col xl:gap-4 xl:min-w-0">
            {L && <div className="order-1"><ProfileCard fallbackName={fallbackName || ''} refreshKey={tick} /></div>}
            {L && show('mood') && <div className="order-4"><MoodCard showSummary={!!can?.moodSummary} /></div>}
          </div>
          <div className="contents xl:flex xl:flex-col xl:gap-4 xl:min-w-0">
            {L && leaveOn && show('attendance') && <div className="order-2"><AttendanceCard refreshKey={tick} onChanged={refresh} /></div>}
          </div>
          <div className="contents xl:flex xl:flex-col xl:gap-4 xl:min-w-0">
            {L && show('calendar') && <div className="order-3"><CalendarCard refreshKey={tick} /></div>}
            {!company && <div className="order-5"><MyTasks widgets={planWidgets} onOpen={onOpen} /></div>}
          </div>
        </div>

        {/* Everything else. One masonry: columns end together, so there are no empty gaps between boxes. */}
        <Masonry id="home-more">
            {[
              company && !hiring && inPlan('talent-hiring') && <PipelineChart key="pipeline" refreshKey={tick} onOpen={onOpen} />,
              <QuickActionsGrid key="quick-actions" onOpen={onOpen} isAdmin={isAdmin} inPlan={inPlan} />,
              <UpcomingCard key="upcoming" refreshKey={tick} onOpen={onOpen} />,
              leaveOn && <LeaveBalanceCard key="leave-balance" refreshKey={tick} onOpen={onOpen} />,
              leaveOn && <TeamAttendanceCard key="team-attendance" refreshKey={tick} onOpen={onOpen} />,
              ...(L ? [
              show('celebrations') && <CelebrationsCard key="celebrations" refreshKey={tick} />,
              show('ceo-speak') && <AnnouncementsCard key="ceo-speak" kind="CEO_SPEAK" canManage={!!can?.announce} onManage={() => setManage(true)} refreshKey={tick} />,
              show('announcements') && <AnnouncementsCard key="announcements" kind="ANNOUNCEMENT" canManage={!!can?.announce} onManage={() => setManage(true)} refreshKey={tick} />,
              show('login-summary') && can?.loginSummary && <LoginSummaryCard key="login-summary" refreshKey={tick} />,
              show('acknowledgements') && can?.acknowledge && inPlan('policies') && <AcksCard key="acknowledgements" onOpen={onOpen} refreshKey={tick} />,
              show('quick-links') && <QuickLinksCard key="quick-links" links={L?.quickLinks || []} onOpen={onOpen} />,
              show('quick-reports') && <QuickReportsCard key="quick-reports" reports={(L?.quickReports || []).filter((r: any) => !r.target?.module || inPlan(r.target.module))} onOpen={onOpen} />,
              ...left.map((w) => <WidgetCard key={w.id} w={w} onOpen={onOpen} />),
              ] : []),
            ]}
        </Masonry>

        {/* Company-wide availability is a useful scan across the full page width. */}
        {L && leaveOn && show('on-leave') && <OnLeaveCard refreshKey={tick} />}

        {can && <ManageHome open={manage} onClose={() => setManage(false)} can={can} onChanged={refresh} />}
      </div>
    </div>
  );
};

export default HomePage;
