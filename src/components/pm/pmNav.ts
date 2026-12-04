import { createModuleNav, NavItem } from '../moduleNav';

export type Section = 'home' | 'mine' | 'team' | 'hr' | 'reports';
export type HrTab = 'setup' | 'plans' | 'reviews' | 'exceptions' | 'reports';

const ALL: Section[] = ['home', 'mine', 'team', 'hr', 'reports'];
const HR_TABS: HrTab[] = ['setup', 'plans', 'reviews', 'exceptions', 'reports'];
export const pmNav = createModuleNav('amaavigo_pm2_tab', ALL, 'home', {});
/** Which tab inside "HR" is open. */
export const pmHrNav = createModuleNav('amaavigo_pm_hr_tab', HR_TABS, 'reviews', {});

/** Opens a place by name, wherever it now lives ("setup" and friends are tabs inside HR). */
export const openSection = (key: string) => {
  const isHrTab = (HR_TABS as string[]).includes(key) && !(key === 'reports' && !pmNav.getState().items.some((i) => i.key === 'hr'));
  if (isHrTab) { pmHrNav.setSection(key); pmNav.setSection('hr'); } else pmNav.setSection(key);
};

export interface Who { hr: boolean; approver: boolean; manager: boolean; reports: boolean }
/** Four words: To do, Me, Team, HR. Each person sees only what they need. */
export const pmNavItems = (w: Who, badge = 0): NavItem[] => [
  { key: 'home', label: 'To do', ...(badge ? { badge } : {}) },
  { key: 'mine', label: 'Me' },
  ...(w.manager ? [{ key: 'team', label: 'Team' }] : []),
  ...(w.hr || w.approver ? [{ key: 'hr', label: 'HR' }] : w.reports ? [{ key: 'reports', label: 'Reports' }] : []),
];
