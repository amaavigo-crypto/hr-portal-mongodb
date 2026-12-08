import { createModuleNav, NavItem } from '../moduleNav';

export type Section =
  | 'dash' | 'org' | 'map' | 'talent' | 'kpi' | 'pip' | 'retention' | 'succ' | 'needs' | 'paths' | 'certs' | 'surveysAdmin' | 'wellAdmin'
  | 'pos' | 'transfer' | 'bunits' | 'cost' | 'probation' | 'okr' | 'promo' | 'quarterly' | 'me' | 'learning' | 'pulse' | 'recog' | 'well'
  | 'manager' | 'planner' | 'skills' | 'teamSkills' | 'governance' | 'workforce' | 'rules'
  | 'bpMine' | 'bpInbox' | 'bpRoles' | 'bpScopes' | 'bpRouting';

type Entry = { key: Section; label: string };

const CYCLE: Entry[] = [{ key: 'okr', label: 'OKRs' }, { key: 'probation', label: 'Probation' }, { key: 'promo', label: 'Promotions' }];
const SELF: Entry[] = [
  { key: 'me', label: 'My HRBP' }, { key: 'skills', label: 'My skills' }, { key: 'teamSkills', label: 'Team skills' }, { key: 'learning', label: 'My learning' }, { key: 'pulse', label: 'Pulse surveys' }, { key: 'recog', label: 'Recognition' }, { key: 'well', label: 'Wellness' },
];
const VIEW: Entry[] = [{ key: 'dash', label: 'Leadership dashboard' }, {key:'workforce',label:'Workforce intelligence'}, { key: 'org', label: 'Org & resources' }];
const MANAGE: Entry[] = [
  {key:'manager',label:'AI project manager'},{ key: 'planner', label: 'AI project planner' }, {key:'governance',label:'Approvals & history'},{key:'rules',label:'HRBP assignment rules'}, { key: 'map', label: 'People mapping' }, { key: 'bunits', label: 'Business units' }, { key: 'cost', label: 'Cost centres' }, { key: 'pos', label: 'Positions' }, { key: 'transfer', label: 'Transfers' }, { key: 'talent', label: 'Talent review' }, { key: 'kpi', label: 'KPIs' }, { key: 'pip', label: 'Improvement plans' },
  { key: 'retention', label: 'Retention' }, { key: 'succ', label: 'Succession' }, { key: 'needs', label: 'Training needs' }, { key: 'paths', label: 'Learning paths' },
  { key: 'certs', label: 'Certificates' }, { key: 'surveysAdmin', label: 'Survey admin' }, { key: 'wellAdmin', label: 'Wellness admin' },
];

const BP_KEYS: Section[] = ['bpMine', 'bpInbox', 'bpRoles', 'bpScopes', 'bpRouting'];
const ALL_KEYS: string[] = [...BP_KEYS, ...[...VIEW, ...MANAGE, ...CYCLE, { key: 'quarterly' as Section, label: '' }, ...SELF].map((e) => e.key)];

/** Sections of the HR Business Partner module. Each `group` is a collapsible dropdown in the app sidebar. */
export const hrbpNav = createModuleNav('amaavigo_hrbp_tab', ALL_KEYS, 'bpMine', {});

/**
 * What this person may open (Keka-style, Dec 2026): Business Partners plus the AI project manager and planner.
 * The older HRBP sections (mapping, positions, talent review, KPIs, surveys ...) are no longer in the menu; their screens, APIs and data
 * are kept (payroll, talent cycle and the AI tools read them). legacyHrbpNavItems below still lists them.
 */
export const hrbpNavItems = (view: boolean, manage: boolean, isBp = false): NavItem[] => [
  { key: 'bpMine', label: 'My business partners', group: 'For everyone' },
  ...(isBp ? [{ key: 'bpInbox', label: 'My partner inbox', group: 'For everyone' }] : []),
  ...(view ? [
    { key: 'bpRoles', label: 'Business Partner roles', group: 'Business Partners' },
    { key: 'bpScopes', label: 'Scopes & permissions', group: 'Business Partners' },
    { key: 'bpRouting', label: 'Approval routing', group: 'Business Partners' },
  ] : []),
  ...(manage ? [{ key: 'manager', label: 'AI project manager', group: 'AI tools' }, { key: 'planner', label: 'AI project planner', group: 'AI tools' }] : []),
];

/** The menu before December 2026, kept for reference. */
export const legacyHrbpNavItems = (view: boolean, manage: boolean): NavItem[] => {
  const tag = (group: string, list: Entry[]): NavItem[] => list.map((e) => ({ key: e.key, label: e.label, group }));
  const everyone = tag('For everyone', SELF);
  if (!view) return [...everyone, ...tag('Probation & growth', CYCLE)];
  return [
    ...tag('Leadership', VIEW),
    ...(manage ? [...tag('Workforce operations', MANAGE.filter(e=>['manager','planner','governance','rules','map','bunits','cost','pos','transfer'].includes(e.key))), ...tag('Performance & talent', MANAGE.filter(e=>['talent','kpi','pip','retention','succ'].includes(e.key))), ...tag('Development & engagement', MANAGE.filter(e=>['needs','paths','certs','surveysAdmin','wellAdmin'].includes(e.key))), ...tag('Probation & growth', [...CYCLE, { key: 'quarterly', label: 'Quarterly round' }])] : tag('Probation & growth', CYCLE)),
    ...everyone,
  ];
};
