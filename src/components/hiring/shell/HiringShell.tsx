import React from 'react';
import { hiringTabs, tabOfModule, type HiringAccess, type HiringModuleId } from './hiringNav';
import { Segmented } from './Segmented';
import './hiring.css';

/** The shared frame of every hiring screen: one title, one row of tabs, and the open screen underneath. */
export const HiringShell: React.FC<{ active: string; access: HiringAccess; onNavigate: (m: HiringModuleId) => void; children: React.ReactNode }> = ({ active, access, onNavigate, children }) => {
  const tabs = hiringTabs(access);
  const current = active === 'talent-acquisition' ? 'talent-acquisition-overview' : active;
  const openTab = tabs.find((t) => t.key === tabOfModule(active));
  return (
    <div className="hx flex min-h-full w-full min-w-0 flex-1 flex-col bg-[#F7F8FA]">
      <header className="border-b border-slate-200 bg-white px-4 pt-4 sm:px-6">
        <p className="mb-1 text-xs font-medium text-slate-500">Workspace / Hiring</p><h1 className="text-2xl font-bold tracking-tight text-slate-950">Hiring</h1><p className="mt-1 text-sm text-slate-600">Manage recruitment, candidates and joining in one workspace.</p>
        <nav className="-mb-px mt-2 flex gap-7 overflow-x-auto" aria-label="Hiring">
          {tabs.map((t) => {
            const on = t.key === openTab?.key;
            return (
              <button key={t.key} type="button" aria-current={on ? 'page' : undefined} onClick={() => onNavigate(t.pages[0].module)}
                className={`h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 text-sm transition-colors ${on ? 'border-[#C64B08] font-semibold text-[#B54708]' : 'border-transparent font-medium text-[#5c626d] hover:text-[#16181d]'}`}>
                {t.label}
              </button>
            );
          })}
        </nav>
      </header>
      {openTab && openTab.pages.length > 1 && (
        <div className="px-4 pt-4 sm:px-6">
          <Segmented label={`${openTab.label} views`} value={current as HiringModuleId} onChange={onNavigate} options={openTab.pages.map((p) => ({ value: p.module, label: p.label }))} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
};
