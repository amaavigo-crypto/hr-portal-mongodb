import React, { useState, useEffect, useRef } from 'react';
import { homeService } from '../services/homeService';
import { toProfilePhoto, announcePhotoChange, PHOTO_EVENT } from '../utils/profilePhoto';
import {
  Briefcase,
  Layers,
  ListChecks,
  Users,
  LayoutDashboard,
  FileSpreadsheet,
  UserCheck,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Bot,
  Menu,
  X,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Camera,
  HelpCircle,
  Shield,
  KeyRound,
  Sparkles,
  Settings2,
  CalendarDays,
  Wallet,
  Target,
  Home,
  FileCheck2,
  ClipboardList,
  Contact,
  Workflow,
  Gamepad2,
  Search,
  Bell,
  LayoutGrid,
  BarChart3,
} from 'lucide-react';
import { User, UserRole } from '../types';
import { AmaavigoLogo } from './AmaavigoLogo';
import { LeaveSubNav } from './leave/LeaveSubNav';
import { useLeaveNav, leaveNav, resolveSection as resolveLeaveSection } from './leave/leaveNav';
import { WorkspaceTabs, type WsTab } from './shell/WorkspaceTabs';
import { NavBadge } from './NavBadge';
import { sumOf, useNavBadges } from '../services/navBadges';
import { ModuleSubNav } from './moduleNav';
import { FLOW_MANAGE_PERMS, hiringPageLabel, hiringTabs, isHiringModule } from './hiring/shell/hiringNav';
import { OrgSwitcher } from './OrgSwitcher';
import { payrollNav } from './payroll/payrollNav';
import { peopleNav } from './lifecycle/peopleNav';
import { hrbpNav } from './hrbp/hrbpNav';
import { wellbeingNav } from './wellbeing/wellbeingNav';
import { perfNav } from './perf/kit';
import { taskNav } from './tasks/taskNav';
import { employeeNav } from './employee/employeeNav';
import {
  hasModulePermission,
  getAuthorizationLabel,
  getAuthorizationBadgeText,
  normalizeAuthorizedModules,
} from '../utils/authorization';
import { hasAnyPerm } from '../../shared/permissions';
import { AskHrPanel, openAskHr } from './assistant/AskHrPanel';
import { hasPlanFeature, planAllows } from '../utils/planAccess';

export type HRAgentModule =
  | 'home'
  | 'talent-hiring'
  | 'policies'
  | 'document-version-control'
  | 'talent-acquisition'
  | 'talent-acquisition-overview'
  | 'talent-acquisition-requisitions'
  | 'talent-acquisition-applications'
  | 'talent-acquisition-pipeline'
  | 'talent-acquisition-interviews'
  | 'talent-acquisition-onboarding'
  | 'talent-acquisition-careers'
  | 'my-hiring'
  | 'hrbp'
  | 'performance'
  | 'tasks'
  | 'hiring-automation'
  | 'wellbeing'
  | 'leave-management'
  | 'payroll'
  | 'people'
  | 'employee'
  | 'administration'
  /** Company Admins only, opened from Quick Actions on Home; deliberately not in the sidebar. */
  | 'audit-trail';

interface HRAgentShellProps {
  currentUser: User;
  activeModule: HRAgentModule;
  onSelectModule: (module: HRAgentModule) => void;
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  onLogout?: () => void;
  onRefreshData?: () => void;
  /** Policies the person still has to acknowledge (badge on "My policies"). */
  pendingPolicyCount?: number;
  /** Opens the notifications drawer (the bell in the top bar). */
  onOpenNotifications?: () => void;
  /** Unread notifications: shows a dot on the bell. */
  notificationCount?: number;
  children: React.ReactNode;
}


export const HRAgentShell: React.FC<HRAgentShellProps> = ({
  currentUser,
  activeModule,
  onSelectModule,
  isSidebarOpen,
  onToggleSidebar,
  onLogout,
  onRefreshData,
  pendingPolicyCount = 0,
  onOpenNotifications,
  notificationCount = 0,
  children,
}) => {
  const isHR = currentUser.role === UserRole.CREATOR;

  // Check authorization in database for Talent Acquisition & Document Version Control
  const hasTalentAccess = hasModulePermission(currentUser, 'talent-acquisition');
  const hasDocGovAccess = hasModulePermission(currentUser, 'document-version-control');
  const authorizedCount = (hasTalentAccess ? 1 : 0) + (hasDocGovAccess ? 1 : 0);

  // Company administration (people, departments, roles) is available to anyone holding an admin permission
  // HR (leave.manage) opens it too, to choose which branches are leave locations.
  const hasAdminAccess = !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['users.manage', 'departments.manage', 'roles.manage', 'leave.manage']);

  // Modules the company's plan leaves out are not shown.
  const features = currentUser.planFeatures;
  const inPlan = (module: string) => planAllows(features, module);

  // Everyone has a Home; the rest of these links follow what the person is allowed to do.
  const canAcknowledge = hasAnyPerm(currentUser.perms, ['doc.acknowledge']);

  // where the Ask HR button sits in the desktop and small-screen top bars
  const [askHrSlot, setAskHrSlot] = useState<HTMLElement | null>(null);
  const [askHrMobileSlot, setAskHrMobileSlot] = useState<HTMLElement | null>(null);
  const [isLeaveExpanded, setIsLeaveExpanded] = useState<boolean>(true);
  const [isPayrollExpanded, setIsPayrollExpanded] = useState<boolean>(true);
  const [isPeopleExpanded, setIsPeopleExpanded] = useState<boolean>(true);
  const [isEmployeeExpanded, setIsEmployeeExpanded] = useState<boolean>(true);
  const [isHrbpExpanded, setIsHrbpExpanded] = useState<boolean>(true);
  const [isPmExpanded, setIsPmExpanded] = useState<boolean>(true);
  const [isTaskExpanded, setIsTaskExpanded] = useState<boolean>(true);
  const [isWellbeingExpanded, setIsWellbeingExpanded] = useState<boolean>(true);
  // Counts of what is waiting for this person, shown on the module titles and their sections.
  const badges = useNavBadges();

  // Mobile sidebar drawer state
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);

  // Auto-redirect if currently selected module is not permitted
  useEffect(() => {
    if (!planAllows(features, activeModule)) { onSelectModule('home'); return; }
    if (activeModule === 'home' || activeModule === 'policies') return;
    if (activeModule === 'administration' || activeModule === 'leave-management' || activeModule === 'payroll' || activeModule === 'people' || activeModule === 'employee' || activeModule === 'my-hiring' || activeModule === 'hrbp' || activeModule === 'performance' || activeModule === 'tasks' || activeModule === 'hiring-automation' || activeModule === 'wellbeing' || activeModule === 'audit-trail') return;
    if (activeModule === 'document-version-control' && !hasDocGovAccess && hasTalentAccess) {
      onSelectModule('talent-acquisition-overview');
    } else if (
      (activeModule === 'talent-acquisition' ||
        activeModule === 'talent-acquisition-overview' ||
        activeModule === 'talent-acquisition-requisitions' ||
        activeModule === 'talent-acquisition-applications' ||
        activeModule === 'talent-acquisition-pipeline' ||
        activeModule === 'talent-acquisition-interviews' ||
        activeModule === 'talent-acquisition-onboarding' ||
        activeModule === 'talent-acquisition-careers') &&
      !hasTalentAccess &&
      hasDocGovAccess
    ) {
      onSelectModule('document-version-control');
    }
  }, [activeModule, hasTalentAccess, hasDocGovAccess, onSelectModule, features]);

  const hiringAccess = {
    talent: hasTalentAccess,
    canRequest: hasAnyPerm(currentUser.perms, ['req.create']),
    manageFlows: !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, FLOW_MANAGE_PERMS),
  };

  // Pages this person can open: used for the top bar title and the "go to a page" search.
  const pages: { id: HRAgentModule; label: string }[] = ([
    { id: 'home', label: 'Home', show: true },
    ...hiringTabs(hiringAccess).flatMap((t) => t.pages.map((p) => ({ id: p.module, label: p.module === 'talent-hiring' ? 'Hiring' : `Hiring: ${p.label === 'Automation' || p.label === 'Onboarding' ? t.label : p.label}`, show: true }))),
    { id: 'policies', label: 'My policies', show: canAcknowledge },
    { id: 'document-version-control', label: 'Document Version Control', show: hasDocGovAccess },
    { id: 'leave-management', label: 'Leave & Attendance', show: true },
    { id: 'payroll', label: 'Payroll', show: true },
    { id: 'hrbp', label: 'HR Business Partner', show: true },
    { id: 'performance', label: 'Performance', show: true },
    { id: 'tasks', label: 'Tasks', show: true },
    { id: 'wellbeing', label: 'Wellbeing', show: true },
    { id: 'people', label: 'People', show: true },
    { id: 'employee', label: 'Employee', show: true },
    { id: 'administration', label: 'Administration', show: hasAdminAccess },
  ] as { id: HRAgentModule; label: string; show: boolean }[]).filter((p) => p.show && inPlan(p.id));
  const pageTitle = pages.find((p) => p.id === activeModule)?.label || 'HR Platform';

  // Top bar breadcrumb: "Section › Page". The page is whatever is open in that module's sidebar menu.
  const leaveState = useLeaveNav();
  const payrollState = payrollNav.useNav();
  const peopleState = peopleNav.useNav();
  const pmState = perfNav.useNav();
  const taskState = taskNav.useNav();
  const hrbpState = hrbpNav.useNav();
  const wellbeingState = wellbeingNav.useNav();
  const employeeState = employeeNav.useNav();
  const labelOf = (nav: { resolve: (s: string, i: any[]) => string }, st: { section: string; items: { key: string; label: string }[] }) => {
    if (!st.items.length) return '';
    const key = nav.resolve(st.section, st.items);
    return st.items.find((i) => i.key === key)?.label || '';
  };
  const crumb: { section: string; page: string } | null = (() => {
    if (activeModule === 'home') return null;
    if (activeModule === 'audit-trail') return { section: 'Audit Trail', page: '' };
    if (isHiringModule(activeModule)) return { section: 'Hiring', page: hiringPageLabel(activeModule).replace(/^Hiring · /, '') };
    let page = '';
    if (activeModule === 'leave-management') {
      page = leaveState.items.find((i) => i.key === resolveLeaveSection(leaveState.section, leaveState.items))?.label || '';
    }
    else if (activeModule === 'payroll') page = labelOf(payrollNav, payrollState);
    else if (activeModule === 'people') page = labelOf(peopleNav, peopleState);
    else if (activeModule === 'performance') page = labelOf(perfNav, pmState);
    else if (activeModule === 'tasks') page = labelOf(taskNav, taskState);
    else if (activeModule === 'hrbp') page = labelOf(hrbpNav, hrbpState);
    else if (activeModule === 'wellbeing') page = labelOf(wellbeingNav, wellbeingState);
    else if (activeModule === 'employee') page = labelOf(employeeNav, employeeState);
    return { section: pageTitle, page };
  })();
  // Modules with their own section menu: a tab per section, and opening a tab picks that section again.
  type NavRef = { setSection: (s: string) => void; st: { section: string; items: { key: string; label: string }[] }; resolve: (s: string, i: any[]) => string };
  const NAVS: Partial<Record<HRAgentModule, NavRef>> = {
    'leave-management': { setSection: (x) => leaveNav.setSection(x as any), st: leaveState as any, resolve: (x, i) => resolveLeaveSection(x as any, i as any) },
    payroll: { setSection: (x) => payrollNav.setSection(x), st: payrollState, resolve: payrollNav.resolve },
    people: { setSection: (x) => peopleNav.setSection(x), st: peopleState, resolve: peopleNav.resolve },
    performance: { setSection: (x) => perfNav.setSection(x), st: pmState, resolve: perfNav.resolve },
    tasks: { setSection: (x) => taskNav.setSection(x), st: taskState, resolve: taskNav.resolve },
    hrbp: { setSection: (x) => hrbpNav.setSection(x), st: hrbpState, resolve: hrbpNav.resolve },
    wellbeing: { setSection: (x) => wellbeingNav.setSection(x), st: wellbeingState, resolve: wellbeingNav.resolve },
    employee: { setSection: (x) => employeeNav.setSection(x), st: employeeState, resolve: employeeNav.resolve },
  };
  const moduleTitle = (m: string) => (m === 'home' ? 'Home' : m === 'audit-trail' ? 'Audit Trail' : isHiringModule(m as HRAgentModule) ? 'Hiring' : pages.find((p) => p.id === m)?.label || 'HR Platform');
  const currentTab: WsTab | null = (() => {
    const nav = NAVS[activeModule];
    if (nav) {
      if (!nav.st.items.length) return null; // the module has not said which sections this person gets yet
      const sec = nav.resolve(nav.st.section, nav.st.items);
      const label = nav.st.items.find((i) => i.key === sec)?.label || pageTitle;
      return { key: `${activeModule}:${sec}`, module: activeModule, section: sec, label, title: `${pageTitle} › ${label}` };
    }
    const label = activeModule === 'home' ? 'Home' : crumb?.page || crumb?.section || pageTitle;
    return { key: activeModule, module: activeModule, label, title: crumb?.page ? `${crumb.section} › ${crumb.page}` : (activeModule === 'home' ? 'Home' : label) };
  })();
  const openTab = (t: { module: string; section?: string }) => {
    if (t.section) NAVS[t.module as HRAgentModule]?.setSection(t.section);
    onSelectModule(t.module as HRAgentModule);
  };
  const tabAllowed = (m: string) => m === 'home' || (m === 'audit-trail' && !!currentUser.isCompanyAdmin) || pages.some((p) => p.id === m);
  const MODULE_ICONS: Record<string, React.FC<{ className?: string }>> = {
    home: Home, policies: FileCheck2, 'document-version-control': Layers, 'leave-management': CalendarDays, payroll: Wallet, people: Users,
    employee: Contact, hrbp: Layers, performance: Target, tasks: ListChecks, wellbeing: Gamepad2, administration: Settings2, 'audit-trail': ClipboardList,
  };
  const iconForModule = (m: string) => MODULE_ICONS[m] || (isHiringModule(m as HRAgentModule) ? (m === 'talent-acquisition-applications' || m === 'talent-acquisition-pipeline' ? UserCheck : Briefcase) : LayoutDashboard);
  // Search: every page, plus the sections of modules that have published them.
  const searchEntries: { id: HRAgentModule; section?: string; label: string }[] = [
    ...pages,
    ...(Object.keys(NAVS) as HRAgentModule[]).filter((m) => pages.some((p) => p.id === m)).flatMap((m) => NAVS[m]!.st.items.map((i) => ({ id: m, section: i.key, label: `${moduleTitle(m)} › ${i.label}` }))),
  ];
  const [isAppsOpen, setIsAppsOpen] = useState(false);
  const focusSearch = () => { const el = document.getElementById('topbar-page-search') as HTMLInputElement | null; if (el) { el.focus(); el.select(); } };
  const [pageQuery, setPageQuery] = useState('');
  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [photo, setPhoto] = useState('');
  const [photoMsg, setPhotoMsg] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);
  // Side panel tab (icon only): can be dragged up and down the left edge; the position is remembered in this browser.
  const DOCK_KEY = 'hr-agent-dock-top';
  const DOCK_MIN = 76;
  const dockBtn = useRef<HTMLButtonElement>(null);
  const dockDrag = useRef<{ startY: number; startTop: number; moved: boolean } | null>(null);
  const dockSkipClick = useRef(false);
  const clampDock = (top: number) => {
    const h = dockBtn.current?.offsetHeight || 36;
    return Math.max(DOCK_MIN, Math.min(top, Math.max(DOCK_MIN, window.innerHeight - h - 8)));
  };
  const [dockTop, setDockTop] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(DOCK_KEY)); if (Number.isFinite(v) && v > 0) return v; } catch { /* storage blocked: use the default */ }
    return 76;
  });
  useEffect(() => {
    const fit = () => setDockTop((t) => clampDock(t));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const onDockDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dockSkipClick.current = false;
    dockDrag.current = { startY: e.clientY, startTop: dockTop, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDockMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dockDrag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dy) < 5) return;
    d.moved = true;
    setDockTop(clampDock(d.startTop + dy));
  };
  const onDockUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dockDrag.current;
    dockDrag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.moved) {
      dockSkipClick.current = true;
      try { localStorage.setItem(DOCK_KEY, String(dockTop)); } catch { /* storage blocked: position lasts until reload */ }
    }
  };
  useEffect(() => {
    const load = () => { homeService.myPhoto().then((r) => setPhoto(r.photo || '')).catch(() => undefined); };
    load();
    window.addEventListener(PHOTO_EVENT, load);
    return () => window.removeEventListener(PHOTO_EVENT, load);
  }, [currentUser.id]);
  const choosePhoto = async (file?: File | null) => {
    if (!file) return;
    setPhotoMsg('Saving…');
    try { const p = await toProfilePhoto(file); const r = await homeService.saveMyPhoto(p); setPhoto(r.photo || p); setPhotoMsg(''); announcePhotoChange(); }
    catch (e: any) { setPhotoMsg(e?.message || 'Could not save the photo.'); }
    if (photoInput.current) photoInput.current.value = '';
  };
  const removePhoto = async () => { setPhotoMsg('Removing…'); try { await homeService.saveMyPhoto(''); setPhoto(''); setPhotoMsg(''); announcePhotoChange(); } catch (e: any) { setPhotoMsg(e?.message || 'Could not remove the photo.'); } };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const el = document.getElementById('topbar-page-search') as HTMLInputElement | null;
        if (el && el.offsetParent !== null) { e.preventDefault(); el.focus(); el.select(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pageMatches = pageQuery.trim() ? searchEntries.filter((p) => p.label.toLowerCase().includes(pageQuery.trim().toLowerCase())).slice(0, 8) : [];
  const initial = (currentUser.name || 'U').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') || 'U';

  const displayId = currentUser.empId || currentUser.loginId || currentUser.id || '';
  const authLabel = hasTalentAccess && hasDocGovAccess ? 'All Modules' : hasTalentAccess ? 'Talent Acquisition' : hasDocGovAccess ? 'Document Version Control' : 'Employee Portal';

  return (
    <div className="h-screen w-full bg-[#F8FAFC] flex flex-col font-sans text-slate-900 overflow-hidden">
      {/* MOBILE TOP BAR (Only visible on small screens to toggle sidebar) */}
      <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between sticky top-0 z-30 shadow-2xs shrink-0">
        <div className="flex items-center space-x-3">
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
            className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Toggle Navigation Sidebar"
          >
            {isMobileSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div className="flex items-center space-x-2">
            <AmaavigoLogo size="sm" variant="mark" theme="light" height={28} />
            <div className="flex flex-col">
              <span className="font-extrabold text-sm text-slate-900 tracking-tight flex items-center gap-1.5">
                HR AI Agent
                <span className="bg-[#6A3DE8]/10 text-[#6A3DE8] text-[9px] px-1.5 py-0.2 rounded font-bold border border-[#6A3DE8]/20">
                  Platform
                </span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <span ref={setAskHrMobileSlot} className="contents" />
          <span className="text-xs font-semibold text-slate-600 font-mono bg-slate-100 px-2.5 py-1 rounded-md border border-slate-200">
            {displayId}
          </span>
          {onLogout && <button type="button" onClick={onLogout} aria-label="Log out" title="Log out" className="p-2 rounded-lg text-slate-600 hover:text-rose-600 hover:bg-slate-100 cursor-pointer"><LogOut className="w-4 h-4" /></button>}
        </div>
      </div>

      {/* TOP BAR (desktop): brand, search everything, help, notifications, apps, account */}
      <header className="hidden lg:flex shrink-0 h-16 items-center gap-4 pr-5 bg-gradient-to-r from-[#211238] via-[#25143F] to-[#2A1748] border-b border-white/5 relative z-40">
        <div className="w-64 shrink-0 h-full flex items-center gap-2.5 pl-5">
          <AmaavigoLogo size="md" variant="mark" theme="dark" height={30} className="shrink-0" />
          <span className="text-[19px] font-bold tracking-tight text-white whitespace-nowrap">Amaavigo HR</span>
        </div>
        <div className="flex-1 min-w-0 flex justify-center">
          <div className="relative w-full max-w-[38rem] min-w-0">
            <Search className="w-[18px] h-[18px] text-white/70 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
            <input
              id="topbar-page-search"
              type="search"
              value={pageQuery}
              onChange={(e) => setPageQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && pageMatches[0]) { openTab({ module: pageMatches[0].id, section: pageMatches[0].section }); setPageQuery(''); }
                if (e.key === 'Escape') setPageQuery('');
              }}
              placeholder="Search people, jobs, leaves, reports…"
              aria-label="Search pages or ask HR (Ctrl + K)"
              title="Press Ctrl + K to search from anywhere"
              className="w-full h-11 pl-11 pr-20 rounded-xl border border-white/15 bg-white/10 text-[15px] text-white placeholder:text-white/65 focus:outline-none focus:bg-white/15 focus:border-white/30 [&::-webkit-search-cancel-button]:invert"
            />
            {!pageQuery && <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1">
              <kbd className="h-6 min-w-6 px-1.5 rounded-md bg-white/15 text-[11px] font-semibold text-white/85 flex items-center justify-center">Ctrl</kbd>
              <kbd className="h-6 min-w-6 px-1.5 rounded-md bg-white/15 text-[11px] font-semibold text-white/85 flex items-center justify-center">K</kbd>
            </span>}
            {pageQuery.trim().length > 1 && (
              <ul className="absolute left-0 right-0 top-12 z-50 rounded-xl border border-slate-200 bg-white shadow-lg py-1 overflow-hidden">
                {pageMatches.map((p) => {
                  const I = iconForModule(p.id);
                  return (
                    <li key={`${p.id}:${p.section || ''}`}>
                      <button type="button" onClick={() => { openTab({ module: p.id, section: p.section }); setPageQuery(''); }} className="w-full flex items-center gap-2.5 text-left px-3 py-2 text-sm text-slate-700 hover:bg-brand-50 hover:text-[#6A3DE8] cursor-pointer"><I className="w-4 h-4 shrink-0 text-slate-400" /><span className="truncate">{p.label}</span></button>
                    </li>
                  );
                })}
                <li className={pageMatches.length ? 'border-t border-slate-100' : ''}>
                  <button type="button" hidden={!hasPlanFeature(features, 'assistant')} onClick={() => { openAskHr(pageQuery.trim()); setPageQuery(''); }} className="w-full flex items-center gap-2.5 text-left px-3 py-2 text-sm text-slate-700 hover:bg-brand-50 hover:text-[#6A3DE8] cursor-pointer truncate"><Sparkles className="w-4 h-4 shrink-0 text-violet-500" />Ask HR: {pageQuery.trim()}</button>
                </li>
                {!pageMatches.length && !hasPlanFeature(features, 'assistant') && <li className="px-3 py-2 text-sm text-slate-500">No page matches.</li>}
              </ul>
            )}
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-2 text-white">
          <span ref={setAskHrSlot} className="contents" />
          {onOpenNotifications && (
            <button type="button" onClick={onOpenNotifications} aria-label={notificationCount > 0 ? `Notifications (${notificationCount} unread)` : 'Notifications'} title="Notifications" className="relative w-10 h-10 rounded-xl flex items-center justify-center text-white/90 hover:bg-white/10 cursor-pointer">
              <Bell className="w-[22px] h-[22px]" />
              {notificationCount > 0 && <span aria-hidden className="absolute top-2 right-2.5 w-2.5 h-2.5 rounded-full bg-[#A78BFA] ring-2 ring-[#25143F]" />}
            </button>
          )}
          <div className="relative">
            <button type="button" onClick={() => setIsAppsOpen((v) => !v)} aria-haspopup="menu" aria-expanded={isAppsOpen} aria-label="All modules" title="All modules" className="w-10 h-10 rounded-xl flex items-center justify-center text-white/90 hover:bg-white/10 cursor-pointer"><LayoutGrid className="w-[22px] h-[22px]" /></button>
            {isAppsOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsAppsOpen(false)} aria-hidden />
                <div role="menu" className="absolute right-0 top-12 z-50 w-[22rem] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
                  <div className="px-1 pb-2 text-xs font-semibold text-slate-500">Open a module</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {pages.filter((p) => p.id === 'home' || p.id === 'talent-hiring' || !isHiringModule(p.id)).map((p) => {
                      const I = iconForModule(p.id);
                      return (
                        <button key={p.id} type="button" role="menuitem" onClick={() => { setIsAppsOpen(false); onSelectModule(p.id); }}
                          className={`flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center cursor-pointer ${activeModule === p.id ? 'bg-violet-50 text-[#6A3DE8]' : 'text-slate-700 hover:bg-slate-50'}`}>
                          <span className="w-10 h-10 rounded-xl bg-[#F1ECFE] text-[#6A3DE8] flex items-center justify-center"><I className="w-5 h-5" /></span>
                          <span className="text-[12px] font-semibold leading-tight line-clamp-2">{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
          <span aria-hidden className="mx-2 h-8 w-px bg-white/15" />
          <div className="relative shrink-0">
            <button type="button" onClick={() => setIsAccountOpen((v) => !v)} aria-haspopup="menu" aria-expanded={isAccountOpen} aria-label="Account menu" title={currentUser.name || 'Account'} className="flex items-center gap-3 cursor-pointer rounded-xl pl-1 pr-2 py-1 hover:bg-white/10">
              <span className="w-10 h-10 rounded-full bg-violet-200 text-[#5A2FD0] font-bold text-sm flex items-center justify-center overflow-hidden ring-2 ring-white/20">{photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initial}</span>
              <span className="hidden xl:block text-left min-w-0 max-w-[10rem]">
                <span className="block truncate text-[14.5px] font-semibold text-white">{currentUser.name || 'User'}</span>
                <span className="block truncate text-[12.5px] text-white/70">{currentUser.title || (currentUser.isCompanyAdmin ? 'Company Admin' : authLabel)}</span>
              </span>
              <ChevronDown aria-hidden className="w-4 h-4 text-white/80" />
            </button>
            {isAccountOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsAccountOpen(false)} aria-hidden />
                <div role="menu" className="absolute right-0 top-12 z-50 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-lg text-slate-900">
                  <div className="px-1 pb-2">
                    <div className="truncate text-sm font-bold text-slate-900">{currentUser.name || 'User'}</div>
                    <div className="truncate text-xs text-slate-500">{[displayId, currentUser.title].filter(Boolean).join(' · ')}</div>
                    <div className="mt-1 text-[11px] text-slate-400">{authLabel}</div>
                  </div>
                  <input ref={photoInput} type="file" accept="image/*" className="hidden" aria-label="Choose a profile photo" onChange={(e) => void choosePhoto(e.target.files?.[0])} />
                  <button type="button" role="menuitem" onClick={() => photoInput.current?.click()} className="flex w-full items-center gap-2 rounded-lg border-t border-slate-100 px-2 pt-3 pb-2 text-sm font-semibold text-slate-700 hover:text-[#6A3DE8] cursor-pointer"><Camera className="h-4 w-4" />{photo ? 'Change photo' : 'Upload photo'}</button>
                  {photo && <button type="button" role="menuitem" onClick={() => void removePhoto()} className="flex w-full items-center gap-2 rounded-lg px-2 pb-2 text-sm font-semibold text-slate-700 hover:text-rose-600 cursor-pointer">Remove photo</button>}
                  {photoMsg && <p className="px-2 pb-2 text-xs text-slate-600" role="status">{photoMsg}</p>}
                  {onLogout && <button id="btn-sidebar-logout" type="button" role="menuitem" onClick={() => { setIsAccountOpen(false); onLogout(); }} className="flex w-full items-center gap-2 rounded-lg border-t border-slate-100 px-2 pt-3 pb-1 text-sm font-semibold text-slate-700 hover:text-rose-600 cursor-pointer"><LogOut className="h-4 w-4" />Log Out</button>}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* MOBILE BACKDROP */}
        {isMobileSidebarOpen && (
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-40 lg:hidden"
            onClick={() => setIsMobileSidebarOpen(false)}
          />
        )}

        {/* SIDE PANEL TAB (desktop): always there, opens and closes the sidebar. It sits on the sidebar's edge while open. */}
          <button
            id="btn-toggle-sidebar-docked"
            ref={dockBtn}
            type="button"
            onClick={() => { if (dockSkipClick.current) { dockSkipClick.current = false; return; } onToggleSidebar?.(); }}
            onPointerDown={onDockDown}
            onPointerMove={onDockMove}
            onPointerUp={onDockUp}
            onPointerCancel={onDockUp}
            style={{ top: dockTop }}
            className={`hidden lg:flex fixed ${isSidebarOpen ? 'left-64' : 'left-0'} z-40 touch-none select-none bg-white/95 backdrop-blur-xs border border-l-0 border-slate-200 shadow-md py-2 px-1.5 rounded-r-xl hover:bg-brand-50 hover:text-[#6A3DE8] hover:border-brand-300 items-center text-xs font-bold text-slate-700 transition-colors cursor-pointer group`}
            title={`${isSidebarOpen ? 'Close' : 'Open'} side panel (drag to move up or down)`}
            aria-label={isSidebarOpen ? 'Close side panel' : 'Open side panel'}
            aria-expanded={isSidebarOpen}
            aria-controls="hr-agent-sidebar"
          >
            {isSidebarOpen
              ? <PanelLeftClose className="w-4 h-4 text-slate-500 group-hover:text-[#6A3DE8] transition-colors" />
              : <PanelLeftOpen className="w-4 h-4 text-slate-500 group-hover:text-[#6A3DE8] transition-colors" />}
          </button>

        {/* ============================================================ */}
        {/* LEFT SIDEBAR: HR AI AGENT MAIN NAVIGATION                   */}
        {/* ============================================================ */}
        <aside
          id="hr-agent-sidebar"
          className={`
            fixed lg:relative inset-y-0 left-0 z-50 lg:z-30
            h-full shrink-0
            overflow-hidden bg-gradient-to-b from-[#25143F] via-[#27153F] to-[#2B1748] border-r border-white/5
            flex flex-col
            transition-all duration-200 ease-in-out
            ${
              isMobileSidebarOpen
                ? 'translate-x-0 w-64'
                : '-translate-x-full lg:translate-x-0'
            }
            ${
              isSidebarOpen
                ? 'lg:w-64 lg:border-r lg:opacity-100'
                : 'lg:w-0 lg:border-r-0 lg:overflow-hidden lg:pointer-events-none lg:opacity-0'
            }
          `}
        >
          {/* Top Section: Branding & Navigation Tree */}
          <div className="relative z-10 flex flex-col flex-1 min-h-0 overflow-y-auto min-w-[16rem]">
            {/* Platform Brand Header */}
            <div className="px-4 pt-4 pb-2 flex flex-col gap-3 shrink-0 lg:pt-3">
              <div className="flex items-center justify-between lg:hidden">
                <div className="flex items-center gap-2.5 min-w-0 lg:hidden"><AmaavigoLogo size="md" variant="mark" theme="dark" height={26} className="shrink-0" /><div className="text-[15px] font-bold tracking-tight text-white">Amaavigo HR</div></div>
                
                <div className="flex items-center space-x-1">
                  {/* Mobile close button */}
                  <button
                    type="button"
                    onClick={() => setIsMobileSidebarOpen(false)}
                    className="lg:hidden p-1.5 rounded-lg text-indigo-200/70 hover:text-white hover:bg-white/10 cursor-pointer"
                    title="Close navigation"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {currentUser.isGroupAdmin && <OrgSwitcher currentName={currentUser.companyName} />}
            </div>

            {/* Navigation Category Tree */}
            <div className="px-3 pt-2 pb-4 lg:pt-1 flex-1 flex flex-col min-h-0 space-y-3">
              <nav className="space-y-1 flex-1">
                {/* HOME: every person's own dashboard */}
                {([
                  { id: 'home' as const, label: 'Home', hint: 'What needs you today', icon: Home, show: true, badge: 0 },
                  { id: 'talent-hiring' as const, label: 'Hiring', hint: 'Jobs, candidates, onboarding and automation', icon: Briefcase, show: true, badge: 0 },
                  { id: 'policies' as const, label: 'My policies', hint: 'Read and acknowledge', icon: FileCheck2, show: canAcknowledge, badge: pendingPolicyCount },
                ]).filter((n) => n.show && inPlan(n.id)).map((n) => {
                  const active = n.id === 'talent-hiring' ? isHiringModule(activeModule) : activeModule === n.id;
                  const Icon = n.icon;
                  return (
                    <button
                      key={n.id}
                      id={`nav-module-${n.id}`}
                      type="button"
                      onClick={() => { onSelectModule(n.id); setIsMobileSidebarOpen(false); }}
                      className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                        active ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent shadow-md shadow-black/20' : 'bg-transparent border-transparent hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center space-x-2.5 min-w-0">
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${active ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'}`}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="truncate">
                          <span className={`text-[15px] font-medium block truncate ${active ? 'text-white' : 'text-slate-100'}`}>{n.label}</span>
                          <span className="hidden">{n.hint}</span>
                        </div>
                      </div>
                      {n.badge > 0 && <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-white text-violet-700 text-[10px] font-bold flex items-center justify-center">{n.badge}</span>}
                    </button>
                  );
                })}
                {/* ---------------------------------------------------- */}
                {/* 2. DOCUMENT VERSION CONTROL (Authorized check)       */}
                {/* ---------------------------------------------------- */}
                {hasDocGovAccess && inPlan('document-version-control') && (
                  <button
                    id="nav-module-document-version-control"
                    type="button"
                    onClick={() => {
                      onSelectModule('document-version-control');
                      setIsMobileSidebarOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                      activeModule === 'document-version-control'
                        ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                        : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          activeModule === 'document-version-control'
                            ? 'bg-transparent text-white'
                            : 'bg-transparent text-slate-300'
                        }`}
                      >
                        <Layers className="w-5 h-5" />
                      </div>
                      <div className="truncate">
                        <div className="flex items-center space-x-1.5">
                          <span
                            className={`text-[15px] font-medium block truncate ${
                              activeModule === 'document-version-control'
                                ? 'text-white'
                                : 'text-slate-100'
                            }`}
                          >
                            Document Version Control
                          </span>
                        </div>
                        <span className="hidden">
                          {isHR ? 'Policy Governance & Lifecycle' : 'Review & Authorizations'}
                        </span>
                      </div>
                    </div>

                  </button>
                )}

                {/* ---------------------------------------------------- */}
                {/* LEAVE & ATTENDANCE (every role)                      */}
                {/* ---------------------------------------------------- */}
                {inPlan('leave-management') && (<>
                <div className="relative">
                <button
                  id="nav-module-leave-management"
                  type="button"
                  onClick={() => {
                    onSelectModule('leave-management');
                    setIsLeaveExpanded(true);
                    setIsMobileSidebarOpen(false);
                  }}
                  className={`w-full ${activeModule === 'leave-management' ? 'pl-3 pr-10' : 'px-3'} py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                    activeModule === 'leave-management'
                      ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                      : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        activeModule === 'leave-management' ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'
                      }`}
                    >
                      <CalendarDays className="w-5 h-5" />
                    </div>
                    <div className="truncate">
                      <span className={`text-[15px] font-medium block truncate ${activeModule === 'leave-management' ? 'text-white' : 'text-slate-100'}`}>
                        Leave &amp; Attendance
                      </span>
                      <span className="hidden">Leave, holidays, attendance &amp; approvals</span>
                    </div>
                  </div>
                  <NavBadge tone="dark" count={sumOf(badges.leave)} className="ml-1.5" />
                </button>
                {activeModule !== 'leave-management' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                {activeModule === 'leave-management' && (
                  <button
                    id="nav-module-leave-toggle"
                    type="button"
                    onClick={() => setIsLeaveExpanded((v) => !v)}
                    aria-expanded={isLeaveExpanded}
                    aria-label={isLeaveExpanded ? 'Hide leave sections' : 'Show leave sections'}
                    title={isLeaveExpanded ? 'Hide sections' : 'Show sections'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                  >
                    {isLeaveExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                )}
                </div>

                {/* Leave sections (Today, My leave, Attendance, Team calendar, Approvals, Manage) */}
                {activeModule === 'leave-management' && isLeaveExpanded && (
                  <LeaveSubNav variant="sidebar" counts={badges.leave} onNavigate={() => setIsMobileSidebarOpen(false)} />
                )}
                </>)}

                {/* ---------------------------------------------------- */}
                {/* PAYROLL (everyone sees payslips; payroll.* sees more) */}
                {/* ---------------------------------------------------- */}
                {inPlan('payroll') && (<>
                <div className="relative">
                <button
                  id="nav-module-payroll"
                  type="button"
                  onClick={() => {
                    onSelectModule('payroll');
                    setIsPayrollExpanded(true);
                    setIsMobileSidebarOpen(false);
                  }}
                  className={`w-full ${activeModule === 'payroll' ? 'pl-3 pr-10' : 'px-3'} py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                    activeModule === 'payroll'
                      ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                      : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        activeModule === 'payroll' ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'
                      }`}
                    >
                      <Wallet className="w-5 h-5" />
                    </div>
                    <div className="truncate">
                      <span className={`text-[15px] font-medium block truncate ${activeModule === 'payroll' ? 'text-white' : 'text-slate-100'}`}>
                        Payroll
                      </span>
                      <span className="hidden">Payslips, salary runs &amp; statutory setup</span>
                    </div>
                  </div>
                  <NavBadge tone="dark" count={sumOf(badges.payroll)} className="ml-1.5" />
                </button>
                {activeModule !== 'payroll' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                {activeModule === 'payroll' && (
                  <button
                    id="nav-module-payroll-toggle"
                    type="button"
                    onClick={() => setIsPayrollExpanded((v) => !v)}
                    aria-expanded={isPayrollExpanded}
                    aria-label={isPayrollExpanded ? 'Hide payroll sections' : 'Show payroll sections'}
                    title={isPayrollExpanded ? 'Hide sections' : 'Show sections'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                  >
                    {isPayrollExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                )}
                </div>

                {activeModule === 'payroll' && isPayrollExpanded && (
                  <ModuleSubNav nav={payrollNav} counts={badges.payroll} label="Payroll sections" variant="sidebar" idPrefix="nav-submodule-payroll" onNavigate={() => setIsMobileSidebarOpen(false)} />
                )}
                </>)}

                {/* ---------------------------------------------------- */}
                {/* MY HIRING (everyone: refer a candidate, interviews you are on) and HRBP (HR business partners) */}
                {/* ---------------------------------------------------- */}
                <div aria-hidden className="my-3 mx-2 border-t border-white/10" />
                {([
                  { key: 'hrbp' as const, title: 'HR Business Partner', sub: (hasAnyPerm(currentUser.perms, ['hrbp.manage', 'hrbp.view']) || !!currentUser.isCompanyAdmin) ? 'Org, talent, engagement & succession' : 'Surveys, recognition, learning & wellness', Icon: Layers, show: true },
                  { key: 'performance' as const, title: 'Performance', sub: 'Targets, reviews, check-ins & growth', Icon: Check, show: true },
                  { key: 'tasks' as const, title: 'Tasks', sub: 'My tasks, boards & dashboards', Icon: ListChecks, show: true },
                  { key: 'wellbeing' as const, title: 'Wellbeing', sub: 'Short games for a break', Icon: Gamepad2, show: true },
                ]).filter((m) => m.show && inPlan(m.key)).map((m) => (
                  <React.Fragment key={m.key}>
                  <div className="relative">
                  <button
                    id={`nav-module-${m.key}`}
                    type="button"
                    onClick={() => {
                      onSelectModule(m.key);
                      if (m.key === 'hrbp') setIsHrbpExpanded(true);
                      if (m.key === 'performance') setIsPmExpanded(true);
                      if (m.key === 'tasks') setIsTaskExpanded(true);
                      if (m.key === 'wellbeing') setIsWellbeingExpanded(true);
                      setIsMobileSidebarOpen(false);
                    }}
                    className={`w-full ${activeModule === m.key ? (m.key === 'hrbp' || m.key === 'performance' || m.key === 'tasks' || m.key === 'wellbeing' ? 'pl-3 pr-10' : 'pl-3 pr-3') : 'px-3'} py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                      activeModule === m.key ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30' : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${activeModule === m.key ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'}`}>
                        <m.Icon className="w-5 h-5" />
                      </div>
                      <div className="truncate">
                        <span className={`text-[15px] font-medium block truncate ${activeModule === m.key ? 'text-white' : 'text-slate-100'}`}>{m.title}</span>
                        <span className="hidden">{m.sub}</span>
                      </div>
                    </div>
                  </button>
                  {m.key === 'hrbp' && activeModule !== 'hrbp' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                  {m.key === 'hrbp' && activeModule === 'hrbp' && (
                    <button
                      id="nav-module-hrbp-toggle"
                      type="button"
                      onClick={() => setIsHrbpExpanded((v) => !v)}
                      aria-expanded={isHrbpExpanded}
                      aria-label={isHrbpExpanded ? 'Hide HR Business Partner sections' : 'Show HR Business Partner sections'}
                      title={isHrbpExpanded ? 'Hide sections' : 'Show sections'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                    >
                      {isHrbpExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                  )}
                  {m.key === 'performance' && activeModule !== 'performance' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                  {m.key === 'performance' && activeModule === 'performance' && (
                    <button
                      id="nav-module-performance-toggle"
                      type="button"
                      onClick={() => setIsPmExpanded((v) => !v)}
                      aria-expanded={isPmExpanded}
                      aria-label={isPmExpanded ? 'Hide Performance sections' : 'Show Performance sections'}
                      title={isPmExpanded ? 'Hide sections' : 'Show sections'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                    >
                      {isPmExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                  )}
                  {m.key === 'tasks' && activeModule !== 'tasks' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                  {m.key === 'tasks' && activeModule === 'tasks' && (
                    <button
                      id="nav-module-tasks-toggle"
                      type="button"
                      onClick={() => setIsTaskExpanded((v) => !v)}
                      aria-expanded={isTaskExpanded}
                      aria-label={isTaskExpanded ? 'Hide Tasks sections' : 'Show Tasks sections'}
                      title={isTaskExpanded ? 'Hide sections' : 'Show sections'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                    >
                      {isTaskExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                  )}
                  {m.key === 'wellbeing' && activeModule !== 'wellbeing' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                  {m.key === 'wellbeing' && activeModule === 'wellbeing' && (
                    <button
                      id="nav-module-wellbeing-toggle"
                      type="button"
                      onClick={() => setIsWellbeingExpanded((v) => !v)}
                      aria-expanded={isWellbeingExpanded}
                      aria-label={isWellbeingExpanded ? 'Hide Wellbeing sections' : 'Show Wellbeing sections'}
                      title={isWellbeingExpanded ? 'Hide sections' : 'Show sections'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                    >
                      {isWellbeingExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                  )}
                  </div>
                  {m.key === 'performance' && activeModule === 'performance' && isPmExpanded && (
                    <ModuleSubNav nav={perfNav} label="Performance sections" variant="sidebar" idPrefix="nav-submodule-performance" onNavigate={() => setIsMobileSidebarOpen(false)} />
                  )}
                  {m.key === 'tasks' && activeModule === 'tasks' && isTaskExpanded && (
                    <ModuleSubNav nav={taskNav} label="Tasks sections" variant="sidebar" idPrefix="nav-submodule-tasks" onNavigate={() => setIsMobileSidebarOpen(false)} />
                  )}
                  {m.key === 'hrbp' && activeModule === 'hrbp' && isHrbpExpanded && (
                    <ModuleSubNav nav={hrbpNav} label="HR Business Partner sections" variant="sidebar" idPrefix="nav-submodule-hrbp" onNavigate={() => setIsMobileSidebarOpen(false)} />
                  )}
                  {m.key === 'wellbeing' && activeModule === 'wellbeing' && isWellbeingExpanded && (
                    <ModuleSubNav nav={wellbeingNav} label="Wellbeing sections" variant="sidebar" idPrefix="nav-submodule-wellbeing" onNavigate={() => setIsMobileSidebarOpen(false)} />
                  )}
                  </React.Fragment>
                ))}

                {/* ---------------------------------------------------- */}
                {/* PEOPLE (directory, joining tasks, exits, letters) */}
                {/* ---------------------------------------------------- */}
                {inPlan('people') && (<>
                <div className="relative">
                <button
                  id="nav-module-people"
                  type="button"
                  onClick={() => {
                    onSelectModule('people');
                    setIsPeopleExpanded(true);
                    setIsMobileSidebarOpen(false);
                  }}
                  className={`w-full ${activeModule === 'people' ? 'pl-3 pr-10' : 'px-3'} py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                    activeModule === 'people'
                      ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                      : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        activeModule === 'people' ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'
                      }`}
                    >
                      <Users className="w-5 h-5" />
                    </div>
                    <div className="truncate">
                      <span className={`text-[15px] font-medium block truncate ${activeModule === 'people' ? 'text-white' : 'text-slate-100'}`}>
                        People
                      </span>
                      <span className="hidden">Directory, onboarding, exits &amp; letters</span>
                    </div>
                  </div>
                  <NavBadge tone="dark" count={sumOf(badges.people)} className="ml-1.5" />
                </button>
                {activeModule !== 'people' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                {activeModule === 'people' && (
                  <button
                    id="nav-module-people-toggle"
                    type="button"
                    onClick={() => setIsPeopleExpanded((v) => !v)}
                    aria-expanded={isPeopleExpanded}
                    aria-label={isPeopleExpanded ? 'Hide people sections' : 'Show people sections'}
                    title={isPeopleExpanded ? 'Hide sections' : 'Show sections'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                  >
                    {isPeopleExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                )}
                </div>

                {activeModule === 'people' && isPeopleExpanded && (
                  <ModuleSubNav nav={peopleNav} counts={badges.people} label="People sections" variant="sidebar" idPrefix="nav-submodule-people" onNavigate={() => setIsMobileSidebarOpen(false)} />
                )}
                </>)}

                {/* ---------------------------------------------------- */}
                {/* EMPLOYEE (transactions and reports) */}
                {/* ---------------------------------------------------- */}
                <div className="relative">
                <button
                  id="nav-module-employee"
                  type="button"
                  onClick={() => {
                    onSelectModule('employee');
                    setIsEmployeeExpanded(true);
                    setIsMobileSidebarOpen(false);
                  }}
                  className={`w-full ${activeModule === 'employee' ? 'pl-3 pr-10' : 'px-3'} py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                    activeModule === 'employee'
                      ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                      : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        activeModule === 'employee' ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'
                      }`}
                    >
                      <Contact className="w-5 h-5" />
                    </div>
                    <div className="truncate">
                      <span className={`text-[15px] font-medium block truncate ${activeModule === 'employee' ? 'text-white' : 'text-slate-100'}`}>
                        Employee
                      </span>
                      <span className="hidden">Master data, acknowledgements &amp; reports</span>
                    </div>
                  </div>
                  <NavBadge tone="dark" count={sumOf(badges.employee)} className="ml-1.5" />
                </button>
                {activeModule !== 'employee' && <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />}
                {activeModule === 'employee' && (
                  <button
                    id="nav-module-employee-toggle"
                    type="button"
                    onClick={() => setIsEmployeeExpanded((v) => !v)}
                    aria-expanded={isEmployeeExpanded}
                    aria-label={isEmployeeExpanded ? 'Hide employee sections' : 'Show employee sections'}
                    title={isEmployeeExpanded ? 'Hide sections' : 'Show sections'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-white/80 hover:bg-white/10 cursor-pointer"
                  >
                    {isEmployeeExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                )}
                </div>

                {activeModule === 'employee' && isEmployeeExpanded && (
                  <ModuleSubNav nav={employeeNav} counts={badges.employee} label="Employee sections" variant="sidebar" idPrefix="nav-submodule-employee" onNavigate={() => setIsMobileSidebarOpen(false)} />
                )}

                {/* ---------------------------------------------------- */}
                {/* 3. ADMINISTRATION (people, departments, roles)       */}
                {/* ---------------------------------------------------- */}
                {hasAdminAccess && <div aria-hidden className="my-3 mx-2 border-t border-white/10" />}
                {hasAdminAccess && (
                  <button
                    id="nav-module-administration"
                    type="button"
                    onClick={() => {
                      onSelectModule('administration');
                      setIsMobileSidebarOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                      activeModule === 'administration'
                        ? 'bg-gradient-to-r from-[#5931c8] to-[#7546df] border-transparent text-white shadow-lg shadow-black/30'
                        : 'bg-transparent border-transparent text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          activeModule === 'administration' ? 'bg-transparent text-white' : 'bg-transparent text-slate-300'
                        }`}
                      >
                        <Settings2 className="w-5 h-5" />
                      </div>
                      <div className="truncate">
                        <span className={`text-[15px] font-medium block truncate ${activeModule === 'administration' ? 'text-white' : 'text-slate-100'}`}>
                          Administration
                        </span>
                        <span className="hidden">People, departments &amp; roles</span>
                      </div>
                    </div>
                  </button>
                )}
              </nav>
            </div>
          </div>

          {/* ============================================================ */}
          {/* BOTTOM SECTION: CURRENT USER PROFILE & LOGOUT OPTION         */}
          {/* ============================================================ */}
          <div className="relative z-10 shrink-0 p-3 min-w-[16rem] lg:hidden">
            <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-[12px] font-medium text-slate-100">
              <HelpCircle className="w-3.5 h-3.5" aria-hidden />
              <span>Help &amp; Support</span>
            </div>
          </div>
        </aside>

        {/* ============================================================ */}
        {/* RIGHT CONTENT AREA: HOSTS SELECTED MODULE                   */}
        {/* ============================================================ */}
        <div className="flex-1 min-w-0 h-full flex flex-col">
          {/* OPEN PAGES as tabs (desktop) */}
          <WorkspaceTabs
            storageKey={`hr-ws-tabs:${currentUser.authUid || currentUser.id}`}
            current={currentTab}
            onOpen={openTab}
            iconFor={iconForModule}
            onNewTab={focusSearch}
            isAllowed={tabAllowed}
          />
          <main
            id="hr-agent-right-workspace"
            className="flex-1 min-h-0 min-w-0 overflow-y-auto bg-[#F8FAFC]"
            // Home and Hiring Pipeline are already built at the compact size; every other screen is scaled to match them.
            style={activeModule === 'home' || isHiringModule(activeModule) ? undefined : { zoom: 0.86 }}
          >
            {children}
          </main>
        </div>
      </div>
      {hasPlanFeature(features, 'assistant') && <AskHrPanel userId={currentUser.authUid || currentUser.id} perms={currentUser.perms} isAdmin={!!currentUser.isCompanyAdmin} slots={[askHrSlot, askHrMobileSlot]} />}

    </div>
  );
};

