import React from 'react';
import {
  ShieldCheck,
  Users,
  MessageSquare,
  History,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Library,
} from 'lucide-react';
import { User } from '../types';
import { AmaavigoLogo } from './AmaavigoLogo';

interface ApproverHeaderProps {
  currentUser: User;
  onLogout: () => void;
  activeTab: 'reviewer' | 'library' | 'compliance' | 'suggestions' | 'audit';
  setActiveTab: (tab: 'reviewer' | 'library' | 'compliance' | 'suggestions' | 'audit') => void;
  notificationCount?: number;
  pendingComplianceCount?: number;
  suggestionsCount?: number;
  onOpenNotifications?: () => void;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

export const ApproverHeader: React.FC<ApproverHeaderProps> = ({
  currentUser,
  onLogout,
  activeTab,
  setActiveTab,
  pendingComplianceCount = 0,
  suggestionsCount = 0,
  isSidebarOpen,
  onToggleSidebar,
}) => {
  const displayId = currentUser.empId || currentUser.loginId || currentUser.id || '';

  return (
    <header
      id="approver-header"
      className="bg-white/95 backdrop-blur-md border-b border-slate-200 text-slate-900 sticky top-0 z-40 shadow-xs"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Approver Governance Branding */}
          <div className="flex items-center space-x-3 shrink-0">
            {onToggleSidebar && (
              <button
                id="btn-approver-toggle-sidebar"
                type="button"
                onClick={onToggleSidebar}
                className="hidden lg:flex p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer mr-1"
                title={isSidebarOpen ? "Close side panel" : "Open HR AI Agent side panel"}
                aria-label={isSidebarOpen ? "Close side panel" : "Open HR AI Agent side panel"}
              >
                {isSidebarOpen ? (
                  <PanelLeftClose className="w-5 h-5" />
                ) : (
                  <PanelLeftOpen className="w-5 h-5 text-emerald-600" />
                )}
              </button>
            )}
            <div className="flex items-center shrink-0">
              <AmaavigoLogo size="md" variant="full" theme="light" height={48} className="shrink-0" />
            </div>
          </div>

          {/* Approver-Specific Navigation Links */}
          <nav
            id="approver-navigation-bar"
            className="hidden md:flex items-center space-x-1 bg-slate-100/90 p-1 rounded-xl border border-slate-200"
          >
            {/* Review Queue Tab */}
            <button
              id="approver-nav-review"
              type="button"
              onClick={() => setActiveTab('reviewer')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${
                activeTab === 'reviewer'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Review Queue</span>
            </button>

            {/* File Library Tab */}
            <button
              id="approver-nav-library"
              type="button"
              onClick={() => setActiveTab('library')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${
                activeTab === 'library' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Library className="w-3.5 h-3.5" />
              <span>Library</span>
            </button>

            {/* Compliance Tracker Tab */}
            <button
              id="approver-nav-compliance"
              type="button"
              onClick={() => setActiveTab('compliance')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${
                activeTab === 'compliance'
                  ? 'bg-emerald-700 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Compliance Tracker</span>
            </button>

            {/* Policy Suggestions Tab (Beside Compliance Tracker) */}
            <button
              id="approver-nav-suggestions"
              type="button"
              onClick={() => setActiveTab('suggestions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${
                activeTab === 'suggestions'
                  ? 'bg-emerald-700 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Policy Suggestions</span>
              {suggestionsCount > 0 && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold transition-colors ${
                    activeTab === 'suggestions'
                      ? 'bg-white/25 text-white'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {suggestionsCount}
                </span>
              )}
            </button>

            {/* Audit Trail Tab */}
            <button
              id="approver-nav-audit"
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 ${
                activeTab === 'audit'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Audit Trail</span>
            </button>
          </nav>

          {/* Right actions: Approver Profile & Logout */}
          <div className="flex items-center space-x-2.5">
            {/* Approver Profile Details */}
            <div className="flex items-center space-x-2">
              <div className="hidden sm:block text-left">
                <div className="flex items-center space-x-1.5">
                  <div className="text-xs font-bold text-slate-900 leading-tight">
                    {currentUser.name || 'Approver Executive'}
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold border border-emerald-300">
                    {displayId}
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 flex items-center space-x-1.5 mt-0.5">
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="truncate max-w-[150px] font-medium" title={currentUser.title || 'Approver'}>
                    {currentUser.title || 'VP of Human Resources & Governance'}
                  </span>
                </div>
              </div>

              {/* Logout Button */}
              <button
                id="btn-approver-logout"
                type="button"
                onClick={onLogout}
                className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-slate-100 rounded-lg transition-colors"
                title="Logout from Approver Portal"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
