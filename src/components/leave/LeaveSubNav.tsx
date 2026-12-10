import React from 'react';
import { Briefcase, CalendarCheck, ClipboardCheck, FilePenLine, FileBarChart, CalendarDays, Home, Inbox, Palmtree } from 'lucide-react';
import { LeaveSection, resolveSection, useLeaveNav, leaveNav } from './leaveNav';
import { NavBadge } from '../NavBadge';

export const LEAVE_ICON: Record<LeaveSection, React.FC<{ className?: string }>> = {
  today: Home, my: Palmtree, attendance: CalendarCheck, regularization: ClipboardCheck, application: FilePenLine, reports: FileBarChart, team: CalendarDays, approvals: Inbox, manage: Briefcase,
};

/**
 * The leave sections as a menu.
 * variant "sidebar": indented list under "Leave & Attendance" in the app sidebar (matches the Talent Acquisition sub-menu).
 * variant "pills": horizontal pills at the top of the page, for screens that have no sidebar (employee portal).
 */
export const LeaveSubNav: React.FC<{ variant: 'sidebar' | 'pills'; onNavigate?: () => void; counts?: Partial<Record<LeaveSection, number>>; highlight?: boolean }> = ({ variant, onNavigate, counts, highlight = true }) => {
  const { section, items } = useLeaveNav();
  if (items.length === 0) return null;
  const active = highlight ? resolveSection(section, items) : null;
  const go = (k: LeaveSection) => { leaveNav.setSection(k); onNavigate?.(); };

  if (variant === 'pills') {
    return (
      <nav className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-1" aria-label="Leave and attendance">
        {items.map(({ key, label, badge: own }) => {
          const badge = counts?.[key] ?? own;
          const Icon = LEAVE_ICON[key];
          return (
            <button key={key} type="button" onClick={() => go(key)} aria-current={active === key ? 'page' : undefined}
              ref={active === key ? (el) => el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) : undefined}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold transition-colors ${active === key ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300'}`}>
              <Icon className="w-4 h-4" />{label}
              <NavBadge count={badge} className="ml-0.5" />
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="pl-3 pr-0.5 pt-1 pb-1 space-y-0.5" role="navigation" aria-label="Leave and attendance sections">
      {items.map(({ key, label, badge: own }) => {
          const badge = counts?.[key] ?? own;
        const Icon = LEAVE_ICON[key];
        const on = active === key;
        return (
          <button key={key} id={`nav-submodule-leave-${key}`} type="button" onClick={() => go(key)} aria-current={on ? 'page' : undefined}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[14px] font-medium transition-all cursor-pointer ${on ? 'bg-[#5B3BB0]/70 text-white font-semibold shadow-sm shadow-black/20' : 'text-slate-200 hover:text-white hover:bg-white/10'}`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`w-1.5 h-1.5 rounded-full transition-colors shrink-0 ${on ? 'bg-white' : 'bg-white/40'}`} />
              <Icon className={`w-[18px] h-[18px] shrink-0 transition-colors ${on ? 'text-white' : 'text-slate-300'}`} />
              <span className="truncate">{label}</span>
            </div>
            <NavBadge tone="dark" count={badge} />
          </button>
        );
      })}
    </div>
  );
};
