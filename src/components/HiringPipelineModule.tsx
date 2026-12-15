import React, { useEffect, useState } from 'react';
import { User } from '../types';
import { Plus, RefreshCw, Settings } from 'lucide-react';
import { CandidateDrawer } from './hiring/CandidatesTab';
import { CandidateList } from './hiring/CandidateList';
import { PERIODS, PipelineBoard, usePipelineData } from './hiring/PipelineBoard';
import { InterviewsTab } from './hiring/InterviewsTab';
import { ReferralsTab } from './hiring/ReferralsTab';
import { ScoringTab } from './hiring/ScoringTab';
import { OffersTab } from './hiring/OffersTab';
import { AiTab } from './hiring/AiTab';
import { Segmented } from './hiring/shell/Segmented';
import { TAB_KEY } from './hiring/shell/HiringHome';
import { hasAnyPerm } from '../../shared/permissions';

type Tab = 'candidates' | 'interviews' | 'offers' | 'referrals' | 'ai' | 'scoring';
type CandView = 'board' | 'list';
const CAND_VIEW_KEY = 'amaavigo_hiring_candidates_view';

interface Props {
  currentUser: User; users: User[];
  /** The applications screen is its own address, so links to it keep working. */
  showApplications?: boolean; onShowApplications?: (on: boolean) => void;
}

/** Everything about candidates: the Candidates page (board or list of the same people), offers, referrals, AI checks and scoring. */
export const HiringPipelineModule: React.FC<Props> = ({ currentUser, users, showApplications = false, onShowApplications }) => {
  const [refreshKey, setRefreshKey] = useState(0);
  const founder = !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['req.founder_decide']);
  // A hiring task can open a specific view here (candidates, interviews, offers). Read once, then forget it.
  const [boot] = useState(() => {
    let t = '';
    try { t = sessionStorage.getItem(TAB_KEY) || ''; sessionStorage.removeItem(TAB_KEY); } catch { /* first view */ }
    return ['candidates', 'interviews', 'offers'].includes(t) ? t : '';
  });
  const [tab, setTab] = useState<Tab>(() => (boot || 'candidates') as Tab);
  // Board or list: remembered in this browser. A task that asks for "candidates", or the old applications address, wants the list.
  const [candView, setCandView] = useState<CandView>(() => {
    if (boot === 'candidates' || showApplications) return 'list';
    try { return localStorage.getItem(CAND_VIEW_KEY) === 'list' ? 'list' : 'board'; } catch { return 'board'; }
  });
  const pickCandView = (v: CandView) => { setCandView(v); try { localStorage.setItem(CAND_VIEW_KEY, v); } catch { /* not remembered */ } };
  // "Add candidate" (here, or from Overview through the old applications address) opens the add dialog on the list.
  const [addOpen, setAddOpenRaw] = useState(showApplications);
  useEffect(() => { if (showApplications) { setTab('candidates'); setCandView('list'); setAddOpenRaw(true); } }, [showApplications]);
  const setAddOpen = (on: boolean) => { setAddOpenRaw(on); if (!on && showApplications) onShowApplications?.(false); };
  const go = (t: Tab) => { setTab(t); if (showApplications) onShowApplications?.(false); };
  const [days, setDays] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const data = usePipelineData(candView === 'board' ? days : 0, refreshKey);
  const views: { value: Tab; label: string }[] = [
    { value: 'candidates', label: 'Candidates' }, { value: 'offers', label: 'Offers' },
    { value: 'referrals', label: 'Referrals' }, { value: 'ai', label: 'AI & duplicates' }, ...(boot === 'interviews' || tab === 'interviews' ? [{ value: 'interviews' as const, label: 'Interviews' }] : []),
  ];
  const canAdd = hasAnyPerm(currentUser.perms, ['app.manage']) || !!currentUser.isCompanyAdmin;
  const iconButton = 'inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#dfe1e5] bg-white text-[#3d434d] hover:border-[#4C3EB0]';
  return (
    <div className="min-w-0 flex-1 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-8">
        <Segmented label="Candidate views" value={tab} onChange={go} options={views} />
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'candidates' && <Segmented label="Candidates layout" value={candView} onChange={pickCandView} options={[{ value: 'board' as CandView, label: 'Board' }, { value: 'list' as CandView, label: 'List' }]} />}
          {tab === 'candidates' && candView === 'board' && <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period" className="h-9 rounded-lg border border-[#dfe1e5] bg-white px-3 text-[13px] text-[#16181d] outline-none focus:border-[#4C3EB0]">{PERIODS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}</select>}
          <button type="button" onClick={() => setRefreshKey((n) => n + 1)} aria-label="Refresh" title="Refresh" className={iconButton}><RefreshCw className="h-4 w-4" /></button>
          <button type="button" onClick={() => go('scoring')} aria-label="Scoring settings" title="Scoring settings" aria-pressed={tab === 'scoring'} className={`${iconButton} ${tab === 'scoring' ? '!border-[#4C3EB0]' : ''}`}><Settings className="h-4 w-4" /></button>
          {canAdd && <button type="button" onClick={() => { setTab('candidates'); pickCandView('list'); setAddOpenRaw(true); }} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-[#4C3EB0] px-4 text-[13px] font-semibold text-white hover:bg-[#3F3393]"><Plus className="h-4 w-4" />Add candidate</button>}
        </div>
      </div>
      <div key={refreshKey} className="space-y-4 px-4 py-4 sm:px-8">
        {tab === 'candidates' && (candView === 'board'
          ? <PipelineBoard d={data} onOpenCandidate={setOpenId} />
          : <CandidateList currentUser={currentUser} d={data} onOpen={setOpenId} addOpen={addOpen} setAddOpen={setAddOpen} />)}
        {tab === 'interviews' && <InterviewsTab />}
        {tab === 'referrals' && <ReferralsTab />}
        {tab === 'scoring' && <ScoringTab />}
        {tab === 'offers' && <OffersTab canApprove={founder} />}
        {tab === 'ai' && <AiTab />}
      </div>
      {openId && <CandidateDrawer id={openId} users={users} canApproveOffers={founder} onClose={() => setOpenId(null)} onChanged={data.reload} />}
    </div>
  );
};
