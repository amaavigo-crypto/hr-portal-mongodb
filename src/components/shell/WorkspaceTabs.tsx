import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';

/**
 * Browser-style tabs under the top bar. Every page the person opens gets a tab (one per module page, e.g.
 * "Leave & Attendance › Attendance"), so they can keep several pages open and hop between them.
 * The tab list and the open order are kept per person in this browser.
 */
export interface WsTab {
  /** module, or module:section for modules with their own section menu */
  key: string;
  module: string;
  section?: string;
  label: string;
  title: string;
}

const MAX_TABS = 12;
const load = (k: string): WsTab[] => {
  try {
    const v = JSON.parse(localStorage.getItem(k) || '[]');
    return Array.isArray(v) ? v.filter((t) => t && typeof t.key === 'string' && typeof t.module === 'string').slice(0, MAX_TABS) : [];
  } catch { return []; }
};
const save = (k: string, tabs: WsTab[]) => { try { localStorage.setItem(k, JSON.stringify(tabs)); } catch { /* storage blocked: tabs last until reload */ } };

export const WorkspaceTabs: React.FC<{
  storageKey: string;
  current: WsTab | null;
  onOpen: (t: WsTab) => void;
  iconFor: (module: string) => React.FC<{ className?: string }>;
  onNewTab: () => void;
  /** Modules this person can no longer open (plan or permission changed): their saved tabs are dropped. */
  isAllowed: (module: string) => boolean;
}> = ({ storageKey, current, onOpen, iconFor, onNewTab, isAllowed }) => {
  const [tabs, setTabs] = useState<WsTab[]>(() => load(storageKey).filter((t) => isAllowed(t.module)));
  const [menuOpen, setMenuOpen] = useState(false);
  // Visit history for the back and forward arrows.
  const hist = useRef<{ keys: string[]; at: number; jumping: boolean }>({ keys: [], at: -1, jumping: false });
  const strip = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);

  useEffect(() => { save(storageKey, tabs); }, [storageKey, tabs]);

  // The page that is open always has a tab; its label follows the page.
  useEffect(() => {
    if (!current) return;
    setTabs((list) => {
      const i = list.findIndex((t) => t.key === current.key);
      if (i >= 0) {
        if (list[i].label === current.label && list[i].title === current.title) return list;
        const next = list.slice(); next[i] = current; return next;
      }
      const next = [...list, current];
      // Over the limit: drop the oldest tab that is not the open one.
      while (next.length > MAX_TABS) next.splice(next.findIndex((t) => t.key !== current.key), 1);
      return next;
    });
    const h = hist.current;
    if (h.jumping) { h.jumping = false; }
    else if (h.keys[h.at] !== current.key) { h.keys = [...h.keys.slice(0, h.at + 1), current.key].slice(-50); h.at = h.keys.length - 1; }
    force((n) => n + 1);
    // Keep the open tab in view.
    requestAnimationFrame(() => document.getElementById(`ws-tab-${current.key}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
  }, [current?.key, current?.label, current?.title]);

  const open = (t: WsTab) => { setMenuOpen(false); if (t.key !== current?.key) onOpen(t); };
  const close = (key: string) => {
    setTabs((list) => {
      const i = list.findIndex((t) => t.key === key);
      if (i < 0) return list;
      const next = list.filter((t) => t.key !== key);
      if (key === current?.key) {
        const to = next[Math.min(i, next.length - 1)];
        if (to) setTimeout(() => onOpen(to), 0);
        else setTimeout(() => onOpen({ key: 'home', module: 'home', label: 'Home', title: 'Home' }), 0);
      }
      return next;
    });
  };
  const step = (dir: -1 | 1) => {
    const h = hist.current;
    let at = h.at + dir;
    while (at >= 0 && at < h.keys.length && !tabs.some((t) => t.key === h.keys[at])) at += dir;
    if (at < 0 || at >= h.keys.length) return;
    const t = tabs.find((x) => x.key === h.keys[at]);
    if (!t) return;
    h.at = at; h.jumping = true;
    onOpen(t);
  };
  const h = hist.current;
  const canBack = h.keys.slice(0, Math.max(0, h.at)).some((k) => tabs.some((t) => t.key === k));
  const canFwd = h.keys.slice(h.at + 1).some((k) => tabs.some((t) => t.key === k));
  const arrow = 'w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer disabled:cursor-default';

  return (
    <div className="hidden lg:flex shrink-0 items-center gap-1.5 h-[60px] pl-11 pr-3 bg-white border-b border-[#ECE9F4]">
      <button type="button" className={arrow} onClick={() => step(-1)} disabled={!canBack} aria-label="Back" title="Back"><ChevronLeft className="w-4 h-4" /></button>
      <button type="button" className={arrow} onClick={() => step(1)} disabled={!canFwd} aria-label="Forward" title="Forward"><ChevronRight className="w-4 h-4" /></button>
      <div ref={strip} role="tablist" aria-label="Open pages" className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => {
          const on = t.key === current?.key;
          const I = iconFor(t.module);
          return (
            <div key={t.key} id={`ws-tab-${t.key}`} role="tab" aria-selected={on} title={t.title}
              className={`ws-tab group shrink-0 flex items-center gap-2 h-11 w-[13rem] pl-3.5 pr-2 rounded-xl border ${on ? 'ws-tab-active border-transparent' : 'bg-[#F6F5FA] border-[#ECEAF3] text-slate-800 hover:bg-[#EFEDF7]'}`}>
              <button type="button" onClick={() => open(t)} className="flex-1 min-w-0 flex items-center gap-2.5 h-full text-left cursor-pointer">
                <I className={`w-[18px] h-[18px] shrink-0 ${on ? 'text-white' : 'text-slate-600'}`} />
                <span className="truncate text-[14.5px] font-semibold">{t.label}</span>
              </button>
              <button type="button" onClick={() => close(t.key)} aria-label={`Close ${t.label}`} title="Close tab"
                className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center cursor-pointer ${on ? 'text-white/85 hover:bg-white/20' : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800'}`}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className={arrow} onClick={() => strip.current?.scrollBy({ left: 240, behavior: 'smooth' })} aria-label="Scroll tabs" title="More tabs"><ChevronRight className="w-4 h-4" /></button>
      <div className="relative">
        <button type="button" className={arrow} onClick={() => setMenuOpen((v) => !v)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label="All open tabs" title="All open tabs"><ChevronDown className="w-4 h-4" /></button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden />
            <div role="menu" className="absolute right-0 top-10 z-50 w-72 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
              {tabs.map((t) => {
                const I = iconFor(t.module);
                return (
                  <div key={t.key} className={`flex items-center gap-1 rounded-lg ${t.key === current?.key ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
                    <button type="button" role="menuitem" onClick={() => open(t)} className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left text-sm text-slate-800 cursor-pointer">
                      <I className="w-4 h-4 shrink-0 text-slate-500" /><span className="truncate">{t.title}</span>
                    </button>
                    <button type="button" onClick={() => close(t.key)} aria-label={`Close ${t.label}`} className="w-7 h-7 shrink-0 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
                  </div>
                );
              })}
              {tabs.length > 1 && (
                <button type="button" onClick={() => { const keep = tabs.filter((t) => t.key === current?.key); setTabs(keep); setMenuOpen(false); }} className="mt-1 w-full border-t border-slate-100 px-2.5 pt-2 pb-1 text-left text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer">Close other tabs</button>
              )}
            </div>
          </>
        )}
      </div>
      <button type="button" onClick={onNewTab} aria-label="Open another page" title="Open another page"
        className="w-10 h-10 shrink-0 rounded-xl border border-[#E6DEFC] bg-[#F5F1FE] text-[#6A3DE8] flex items-center justify-center hover:bg-[#ECE5FD] cursor-pointer"><Plus className="w-5 h-5" /></button>
    </div>
  );
};
