import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Settings2 } from 'lucide-react';
import type { WidgetId, WidgetTarget } from '../../../shared/dashboard';
import { dashboardService } from '../../services/dashboardService';
import { homeService } from '../../services/homeService';
import { Notice, btnGhost, niceDate } from '../leave/ui';
import { WidgetCard } from './HomeDashboard';
import { useLoad } from './useLoad';
import { planAllows } from '../../utils/planAccess';
import { ManageHome } from './ManageHome';
import { ProfileCard } from './cards/ProfileCard';
import { MoodCard } from './cards/MoodCard';
import { CalendarCard } from './cards/CalendarCard';
import { BiometricOverview } from './cards/BiometricOverview';
import { AttendanceCard } from './cards/AttendanceCard';
import { QuickLinksCard, QuickReportsCard } from './cards/QuickCards';
import { OnLeaveCard } from './cards/OnLeaveCard';
import { CelebrationsCard } from './cards/CelebrationsCard';
import { AnnouncementsCard } from './cards/AnnouncementsCard';
import { LoginSummaryCard } from './cards/LoginSummaryCard';
import { AcksCard } from './cards/AcksCard';
import { MyTasks } from './HomeOverview';
import { Masonry } from './Masonry';
import { Greeting, LeaveBalanceCard, PipelineChart, QuickActionsGrid, TeamAttendanceCard, TopTiles, UpcomingCard } from './HomeBlocks';

interface Props { fallbackName?: string; onOpen: (target: WidgetTarget) => void; isAdmin?: boolean; features?: string[] | null }

// These dashboard widgets have their own full card on Home now.
const REPLACED: WidgetId[] = ['attendance', 'acknowledgements', 'latest-payslip'];
// Leave balance is a personal, low-urgency item and sits beside the profile.
const LEFT_WIDGETS: WidgetId[] = ['leave-balance'];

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

  return (
    <div className="w-full h-full overflow-y-auto bg-[#F7F8FA]">
      <div className="max-w-[1440px] mx-auto p-3 sm:p-4 xl:p-5 space-y-3">
        <Greeting first={first} today={today} actions={<>
          {canManage && (
            <button type="button" className={btnGhost} onClick={() => setManage(true)}>
              <Settings2 className="w-3.5 h-3.5" />Customize
            </button>
          )}
          <button type="button" className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold bg-[#6A3DE8] text-white hover:bg-[#5747C6] disabled:opacity-50 transition-colors shadow-sm" onClick={refresh} disabled={layout.loading || dash.loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${layout.loading || dash.loading ? 'animate-spin' : ''}`} />Refresh
          </button>
        </>} />

        {layout.error && <Notice tone="error">{layout.error} <button type="button" className="underline font-bold" onClick={refresh}>Try again</button></Notice>}

        {/* Company numbers: HR and administrators only. Hidden until the server confirms it. */}
        {can?.companyOverview && <TopTiles widgets={planWidgets} refreshKey={tick} onOpen={onOpen} />}
        {can?.companyOverview && leaveOn && <BiometricOverview refreshKey={tick} />}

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
            <div className="order-5"><MyTasks widgets={planWidgets} onOpen={onOpen} /></div>
          </div>
        </div>

        {/* Everything else. One masonry: columns end together, so there are no empty gaps between boxes. */}
        <Masonry id="home-more">
            {[
              can?.companyOverview && inPlan('talent-hiring') && <PipelineChart key="pipeline" refreshKey={tick} onOpen={onOpen} />,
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
