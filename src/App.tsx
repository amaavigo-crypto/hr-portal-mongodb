import React, { useState, useEffect, useMemo } from 'react';
import {
  AcknowledgementRecord,
  ConfidentialityLevel,
  DocumentMaster,
  DocumentVersion,
  User,
  UserRole,
  VersionStatus,
} from './types';
import { governanceEngine, isEmployeeInDepartment } from './services/governance';
import { auditService } from './services/audit';
import { firestoreService } from './services/firestoreService';
import { HomePage } from './components/home/HomePage';
import { leaveNav } from './components/leave/leaveNav';
import { payrollNav } from './components/payroll/payrollNav';
import { QuickClaimLauncher } from './components/payroll/QuickClaimLauncher';
import { ClaimApp, claimAppMode } from './components/claimapp/ClaimApp';
import { peopleNav } from './components/lifecycle/peopleNav';
import { EmployeeModule } from './components/employee/EmployeeModule';
import type { WidgetTarget } from '../shared/dashboard';
import { hasAnyPerm } from '../shared/permissions';
import { AuthScreen } from './components/AuthScreen';
import { PendingApprovalView } from './components/PendingApprovalView';
import { ServiceEndedView } from './components/billing/ServiceEndedView';
import { onSession, reloadSession, signOutUser, type SessionState } from './services/authService';
import { CreatorDashboard } from './components/CreatorDashboard';
import { ReviewerDashboard } from './components/ReviewerDashboard';
import { EmployeePortalView } from './components/EmployeePortalView';
import { EmployeeComplianceModule } from './components/EmployeeComplianceModule';
import { CreateDocumentModal } from './components/CreateDocumentModal';
import { CreateVersionModal } from './components/CreateVersionModal';
import { ReviewDocumentModal } from './components/ReviewDocumentModal';
import { DocumentDetailModal } from './components/DocumentDetailModal';
import { NotificationCenter } from './components/NotificationCenter';
import { useAttention } from './components/useAttention';
import { DocumentViewer } from './components/DocumentViewer';
import { formatDDMMYYYY } from './utils/documentHeaderFooter';
import { downloadDocumentWithIntactFormat } from './utils/documentStamper';
import { FileText, X, Download, ExternalLink, Users, FileSpreadsheet, UserCheck } from 'lucide-react';
import { StatusBadge } from './components/StatusBadge';
import { HRAgentShell, HRAgentModule } from './components/HRAgentShell';
import { pipelineService } from './services/pipelineService';
import { HiringShell } from './components/hiring/shell/HiringShell';
import { HiringHome } from './components/hiring/shell/HiringHome';
import { HiringOnboarding } from './components/hiring/shell/HiringOnboarding';
import { FLOW_MANAGE_PERMS, isHiringModule, type HiringAccess } from './components/hiring/shell/hiringNav';
import { lazyPage } from './utils/lazyPage';
import { hasModulePermission, normalizeAuthorizedModules } from './utils/authorization';
import { planAllows } from './utils/planAccess';
import { DocumentSuggestion } from './types';
import { LandingPage } from './components/LandingPage';
import { FileLibrary } from './components/library/FileLibrary';
import { LibraryActions } from './components/library/LibraryActions';
import type { LibraryEntry } from './services/libraryService';
import { isMarketingPath } from './landing/routes';

// Big screens load when first opened, so the first page load stays small.
const InventoryModule = lazyPage(() => import('./components/inventory/InventoryModule').then(m => m.InventoryModule));
const PlatformAdminView = lazyPage(() => import('./components/PlatformAdminView').then((m) => m.PlatformAdminView));
const AdminModule = lazyPage(() => import('./components/AdminModule').then((m) => m.AdminModule));
const PolicySuggestionsDashboard = lazyPage(() => import('./components/PolicySuggestionsDashboard').then((m) => m.PolicySuggestionsDashboard));
const AuditLogView = lazyPage(() => import('./components/AuditLogView').then((m) => m.AuditLogView));
const AuditTrailModule = lazyPage(() => import('./components/AuditTrailModule').then((m) => m.AuditTrailModule));
const TalentAcquisitionOverview = lazyPage(() => import('./components/TalentAcquisitionOverview').then((m) => m.TalentAcquisitionOverview));
const RequisitionsModule = lazyPage(() => import('./components/RequisitionsModule').then((m) => m.RequisitionsModule));
const OnboardingModule = lazyPage(() => import('./components/OnboardingModule').then((m) => m.OnboardingModule));
const HiringInterviewsWorkspace = lazyPage(() => import('./components/hiring/shell/HiringInterviewsWorkspace').then(m => m.HiringInterviewsWorkspace));
const HiringPipelineModule = lazyPage(() => import('./components/HiringPipelineModule').then((m) => m.HiringPipelineModule));
const CareersAdmin = lazyPage(() => import('./components/hiring/CareersAdmin').then((m) => m.CareersAdmin));
const MyHiringModule = lazyPage(() => import('./components/MyHiringModule').then((m) => m.MyHiringModule));
const HiringAutomationModule = lazyPage(() => import('./components/HiringAutomationModule').then((m) => m.HiringAutomationModule));
const PerformanceModule = lazyPage(() => import('./components/PerformanceModule').then((m) => m.PerformanceModule));
const TasksModule = lazyPage(() => import('./components/TasksModule').then((m) => m.TasksModule));
const WellbeingModule = lazyPage(() => import('./components/WellbeingModule').then((m) => m.WellbeingModule));
const HrbpModule = lazyPage(() => import('./components/HrbpModule').then((m) => m.HrbpModule));
const ApplicationsModule = lazyPage(() => import('./components/ApplicationsModule').then((m) => m.ApplicationsModule));
const LeaveModule = lazyPage(() => import('./components/LeaveModule').then((m) => m.LeaveModule));
const PayrollModule = lazyPage(() => import('./components/PayrollModule').then((m) => m.PayrollModule));
const PeopleModule = lazyPage(() => import('./components/PeopleModule').then((m) => m.PeopleModule));

const ACTIVE_TAB_STORAGE_KEY = 'amaavigo_active_tab';
const HR_AGENT_MODULE_STORAGE_KEY = 'amaavigo_hr_agent_module';
/** Remembered per person, so two people sharing a browser never land on each other's page. */
const moduleKeyFor = (uid?: string | null) => `${HR_AGENT_MODULE_STORAGE_KEY}:${uid || ''}`;

export default function App() {
  // Who is signed in comes from Firebase Authentication (see authService.ts). Nothing about the user is
  // read back from localStorage, so editing browser storage cannot change someone's role.
  const [session, setSession] = useState<SessionState>({ kind: 'loading' });
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const [activeTab, setActiveTab] = useState<'creator' | 'reviewer' | 'employee' | 'library' | 'compliance' | 'suggestions' | 'audit' | 'notifications'>('creator');

  // Company admins author documents AND oversee approvals, so inside Document Version Control they can switch between the
  // HR author screen and the approver's screen. (Deciding on a version stays with the Approver role; admins see it read-only.)
  const [docView, setDocView] = useState<'creator' | 'approver'>(() => {
    try { return localStorage.getItem('amaavigo_doc_view') === 'approver' ? 'approver' : 'creator'; } catch { return 'creator'; }
  });

  // Everyone lands on Home, their own dashboard; the sidebar then shows only the modules they may open.
  const [hrAgentModule, setHrAgentModule] = useState<HRAgentModule>('home');

  // Desktop sidebar collapse/open state with persistent storage
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('amaavigo_hr_agent_sidebar_open');
      if (saved !== null) {
        return saved === 'true';
      }
    } catch (e) {}
    return true;
  });

  const handleToggleSidebar = () => {
    setIsSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('amaavigo_hr_agent_sidebar_open', String(next));
      } catch (e) {}
      return next;
    });
  };

  const handleSelectHRAgentModule = (module: HRAgentModule) => {
    const isTalentModule =
      module === 'talent-acquisition' ||
      module === 'talent-acquisition-overview' ||
      module === 'talent-acquisition-requisitions' ||
      module === 'talent-acquisition-applications' ||
      module === 'talent-acquisition-pipeline' ||
      module === 'talent-acquisition-interviews' ||
      module === 'talent-acquisition-onboarding' ||
      module === 'talent-acquisition-careers';
    const hasTalent = hasModulePermission(currentUser, 'talent-acquisition');
    const hasDocGov = hasModulePermission(currentUser, 'document-version-control');
    // A department head (an employee who may raise hiring requests) gets only the requisitions screen of Talent Acquisition.
    const requestOnlyHiring = module === 'talent-acquisition-requisitions' && hasAnyPerm(currentUser?.perms, ['req.create']);

    // If user is not authorized for Talent Acquisition
    if (isTalentModule && !hasTalent && !requestOnlyHiring) {
      if (hasDocGov) {
        setHrAgentModule('document-version-control');
        try {
          localStorage.setItem(moduleKeyFor(currentUser?.id), 'document-version-control');
        } catch (e) {}
      }
      return;
    }

    // If user is not authorized for Document Version Control
    if (module === 'document-version-control' && !hasDocGov) {
      if (hasTalent) {
        setHrAgentModule('talent-acquisition-overview');
        try {
          localStorage.setItem(moduleKeyFor(currentUser?.id), 'talent-acquisition-overview');
        } catch (e) {}
      }
      return;
    }

    if (!planAllows(currentUser?.planFeatures, module)) return;

    setHrAgentModule(module);
    try {
      localStorage.setItem(moduleKeyFor(currentUser?.id), module);
    } catch (e) {}
  };

  // Google sends the browser back to /?google=connected (or =error&reason=...) after the Calendar connect screen: remember the
  // result for the Administration > Integrations tab, tidy the address and open Administration.
  useEffect(() => {
    if (!currentUser) return;
    try {
      const q = new URLSearchParams(window.location.search);
      const mail = q.get('mail');
      if (mail) {
        // Back from connecting a Gmail / Microsoft mailbox (api/_lib/companyMailer.ts).
        sessionStorage.setItem('mailFlash', JSON.stringify({ result: mail, reason: q.get('reason') || '', provider: q.get('provider') || '' }));
        window.history.replaceState({}, '', window.location.pathname);
        setHrAgentModule('administration');
        return;
      }
      const result = q.get('google');
      if (!result) return;
      sessionStorage.setItem('googleFlash', JSON.stringify({ result, reason: q.get('reason') || '' }));
      window.history.replaceState({}, '', window.location.pathname);
      setHrAgentModule('administration');
    } catch { /* nothing to remember */ }
  }, [currentUser]);

  // Arriving from the "Give feedback" link in an email (main.tsx remembered which interview): open My interviews.
  useEffect(() => {
    if (!currentUser) return;
    try { if (sessionStorage.getItem('amaavigo_open_interview')) setHrAgentModule('my-hiring'); } catch { /* nothing to open */ }
  }, [currentUser]);

  // URL Routing synchronization to maintain clean URLs across roles
  useEffect(() => {
    try {
      const currentPath = window.location.pathname;
      let targetPath = currentPath;

      if (!currentUser) {
        if (currentPath !== '/login' && !isMarketingPath(currentPath)) {
          targetPath = '/login';
        }
      } else if (currentUser.role === UserRole.EMPLOYEE) {
        targetPath = '/employee';
      } else if (currentUser.role === UserRole.CREATOR) {
        targetPath = `/hr/${hrAgentModule === 'talent-acquisition' || hrAgentModule.startsWith('talent-acquisition') ? 'talent-acquisition' : hrAgentModule}`;
      } else if (currentUser.role === UserRole.REVIEWER) {
        targetPath = `/approver/${hrAgentModule.startsWith('talent-acquisition') ? 'talent-acquisition' : hrAgentModule}`;
      }

      if (targetPath && targetPath !== currentPath) {
        window.history.replaceState({}, '', targetPath);
      }
    } catch (e) {
      console.warn('URL routing sync note:', e);
    }
  }, [currentUser, hrAgentModule]);

  // Browser navigation popstate listener
  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path.includes('/talent-acquisition')) {
        if (currentUser?.role === UserRole.CREATOR) {
          setHrAgentModule('talent-acquisition');
        } else {
          setHrAgentModule('document-version-control');
        }
      } else if (path.includes('/document-version-control')) {
        setHrAgentModule('document-version-control');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentUser]);

  // Governance Data State
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [documents, setDocuments] = useState<DocumentMaster[]>([]);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [acknowledgements, setAcknowledgements] = useState<AcknowledgementRecord[]>(() =>
    governanceEngine.getAcknowledgements()
  );
  const [suggestions, setSuggestions] = useState<DocumentSuggestion[]>(() =>
    governanceEngine.getDocumentSuggestions()
  );
  const [hiringUnread, setHiringUnread] = useState(0);
  const [hiringOpenKey, setHiringOpenKey] = useState(0);
  const [pendingComplianceCount, setPendingComplianceCount] = useState(0);

  // Modals
  const [showCreateDocModal, setShowCreateDocModal] = useState(false);
  const [showCreateVerModal, setShowCreateVerModal] = useState(false);
  const [targetDocForVersion, setTargetDocForVersion] = useState<DocumentMaster | undefined>(undefined);
  const [reviewVersion, setReviewVersion] = useState<DocumentVersion | null>(null);
  const [detailDocument, setDetailDocument] = useState<DocumentMaster | null>(null);
  const [isNotifDrawerOpen, setIsNotifDrawerOpen] = useState(false);
  const attention = useAttention(session.kind === 'ready' && !!currentUser);
  const notificationCount = attention.badge;
  const [readerVersion, setReaderVersion] = useState<DocumentVersion | null>(null);
  const [employeeTab, setEmployeeTab] = useState<'acknowledgements' | 'all-documents' | 'library'>('acknowledgements');
  const [libraryFile, setLibraryFile] = useState<LibraryEntry | undefined>(undefined);

  // Pending compliance documents count for logged in Employee
  const employeePendingCount = useMemo(() => {
    if (!currentUser || !hasAnyPerm(currentUser.perms, ['doc.acknowledge'])) return 0;
    const userIdentifiers = [currentUser.id, currentUser.empId, currentUser.loginId, currentUser.email]
      .filter(Boolean)
      .map((s) => s!.toLowerCase());

    const matchedUser =
      governanceEngine.findUserByIdentifiers(currentUser.id) ||
      governanceEngine.findUserByIdentifiers(currentUser.empId) ||
      governanceEngine.findUserByIdentifiers(currentUser.email);
    if (matchedUser) {
      [matchedUser.id, matchedUser.empId, matchedUser.loginId, matchedUser.email].forEach((id) => {
        if (id && !userIdentifiers.includes(id.toLowerCase())) {
          userIdentifiers.push(id.toLowerCase());
        }
      });
    }

    const effectiveAcks = acknowledgements.length > 0 ? acknowledgements : governanceEngine.getAcknowledgements();
    const userAcks = effectiveAcks.filter(
      (a) =>
        (a.employeeId && userIdentifiers.includes(a.employeeId.toLowerCase())) ||
        (a.employeeEmail && userIdentifiers.includes(a.employeeEmail.toLowerCase()))
    );

    const publishedDocs = documents.filter((d) => {
      if (!d.active || d.currentStatus !== VersionStatus.PUBLISHED || !d.acknowledgementRequired) return false;
      if (d.confidentiality === ConfidentialityLevel.PUBLIC) return true;
      if (d.confidentiality === ConfidentialityLevel.SPECIFIC_DEPARTMENT) {
        return isEmployeeInDepartment(currentUser, d.departmentName, d.departmentId);
      }
      return false;
    });

    return publishedDocs.filter((doc) => {
      const verNumber = doc.currentPublishedVersionNumber || '1.0';
      const ack = userAcks.find(
        (a) =>
          a.documentId.toLowerCase() === doc.documentId.toLowerCase() &&
          a.versionNumber === verNumber &&
          a.status === 'ACKNOWLEDGED'
      );
      return !ack;
    }).length;
  }, [currentUser, documents, acknowledgements]);

  // Published document identifiers (strictly for published policies authorized and published by Approver)
  const publishedDocIdentifiers = useMemo(() => {
    const ids = new Set<string>();
    documents.forEach((d) => {
      const hasPublishedVer =
        Boolean(d.currentPublishedVersionId) ||
        versions.some(
          (v) =>
            (v.documentMasterId === d.id || v.documentId === d.documentId) &&
            v.status === VersionStatus.PUBLISHED
        );
      if (d.active && d.currentStatus === VersionStatus.PUBLISHED && hasPublishedVer) {
        if (d.id) ids.add(d.id.toLowerCase().trim());
        if (d.documentId) ids.add(d.documentId.toLowerCase().trim());
      }
    });
    return ids;
  }, [documents, versions]);

  const activeSuggestions = useMemo(() => {
    return suggestions.filter((s) => {
      const docLogicalId = (s.documentId || '').toLowerCase().trim();
      const docMasterId = (s.documentMasterId || '').toLowerCase().trim();
      return (
        (docLogicalId && publishedDocIdentifiers.has(docLogicalId)) ||
        (docMasterId && publishedDocIdentifiers.has(docMasterId))
      );
    });
  }, [suggestions, publishedDocIdentifiers]);

  // Sync data from governance engine
  const refreshData = () => {
    const users = [...governanceEngine.getUsers()];
    setAllUsers(users);
    // Keep the signed-in user's profile fresh, but never change who they are or what they may do:
    // role, permissions and admin flag come from the verified sign-in token, not from the profile list.
    setCurrentUser((prev) => {
      if (!prev) return prev;
      const match = users.find((u) => u.id === prev.id);
      if (!match) return prev;
      return {
        ...match,
        role: prev.role,
        perms: prev.perms,
        isCompanyAdmin: prev.isCompanyAdmin,
        isGroupAdmin: prev.isGroupAdmin,
        homeCompanyId: prev.homeCompanyId,
        planFeatures: prev.planFeatures,
        authUid: prev.authUid,
        companyId: prev.companyId,
        companyName: prev.companyName,
        authorizedModules: prev.authorizedModules,
      };
    });
    const docs = [...governanceEngine.getDocumentMasters()];
    setDocuments(docs);
    const allVers: DocumentVersion[] = [];
    docs.forEach((doc) => {
      allVers.push(...governanceEngine.getDocumentVersions(doc.id));
    });
    const existingIds = new Set(allVers.map((v) => v.id));
    for (const v of (governanceEngine as any).documentVersions || []) {
      if (!existingIds.has(v.id)) {
        allVers.push(v);
      }
    }
    allVers.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    setVersions([...allVers]);
    const acks = governanceEngine.getAcknowledgements();
    setAcknowledgements([...acks]);
    setPendingComplianceCount(acks.filter((a) => a.status === 'PENDING').length);
    const sugs = governanceEngine.getDocumentSuggestions();
    setSuggestions([...sugs]);
  };

  // Company data is only loaded once the person is signed in AND their company is approved.
  const sessionReady = session.kind === 'ready';

  // The dot on the bell also counts unread interview updates. Checked on sign-in, when the panel closes, and every 2 minutes.
  useEffect(() => {
    if (!sessionReady || isNotifDrawerOpen) return;
    let live = true;
    const check = () => pipelineService.updates().then((r: any) => { if (live) setHiringUnread(Number(r.unread) || 0); }).catch(() => undefined);
    check();
    const t = setInterval(check, 120_000);
    return () => { live = false; clearInterval(t); };
  }, [sessionReady, isNotifDrawerOpen]);
  useEffect(() => {
    if (!sessionReady) return;
    refreshData();
    // Dynamically hydrate from Firestore database
    const hydrateFromFirestore = async () => {
      try {
        const [cloudEmps, cloudDocs, cloudVers, cloudAcks, cloudLogs, cloudSugs] = await Promise.all([
          firestoreService.getEmployees(),
          firestoreService.getDocuments(),
          firestoreService.getVersions(),
          firestoreService.getAcknowledgements(),
          firestoreService.getAuditLogs(),
          firestoreService.getSuggestions(),
        ]);

        if (cloudEmps && cloudEmps.length > 0) {
          governanceEngine.setEmployees(cloudEmps);
        }
        if (Array.isArray(cloudDocs)) {
          (governanceEngine as any).documentMasters = cloudDocs;
        }
        if (Array.isArray(cloudVers)) {
          (governanceEngine as any).documentVersions = cloudVers;
          governanceEngine.syncVersionsToStorage(cloudVers);
        }
        if (Array.isArray(cloudAcks)) {
          governanceEngine.setAcknowledgements(cloudAcks);
        }
        if (cloudLogs && cloudLogs.length > 0) {
          auditService.syncCloudLogs(cloudLogs);
        }
        if (Array.isArray(cloudSugs)) {
          governanceEngine.setDocumentSuggestions(cloudSugs);
        }
        refreshData();

        // Automatically verify and dispatch 2-day re-review reminders to HR Creators
        try {
          await governanceEngine.checkAndDispatchReReviewReminders();
        } catch (e) {
          console.warn('Auto re-review reminder note:', e);
        }
      } catch (e) {
        console.warn('Firestore hydration note:', e);
      }
    };

    hydrateFromFirestore();

    // Periodic check for upcoming 2-day re-review dates
    const reminderTimer = setInterval(() => {
      governanceEngine.checkAndDispatchReReviewReminders().catch(() => {});
    }, 15 * 60 * 1000);

    // Real-time synchronization listeners
    const unsubEmployees = firestoreService.subscribeToEmployees((cloudEmployees) => {
      if (cloudEmployees && cloudEmployees.length > 0) {
        governanceEngine.setEmployees(cloudEmployees);
        refreshData();
      }
    });

    const unsubDocs = firestoreService.subscribeToDocuments((cloudDocs) => {
      if (Array.isArray(cloudDocs)) {
        (governanceEngine as any).documentMasters = cloudDocs;
        refreshData();
      }
    });

    const unsubVers = firestoreService.subscribeToVersions((cloudVers) => {
      if (Array.isArray(cloudVers)) {
        (governanceEngine as any).documentVersions = cloudVers;
        governanceEngine.syncVersionsToStorage(cloudVers);
        refreshData();
      }
    });

    const unsubAcks = firestoreService.subscribeToAcknowledgements((cloudAcks) => {
      if (Array.isArray(cloudAcks)) {
        governanceEngine.setAcknowledgements(cloudAcks);
        refreshData();
      }
    });

    const unsubAudit = firestoreService.subscribeToAuditLogs((cloudLogs) => {
      if (cloudLogs && cloudLogs.length > 0) {
        auditService.syncCloudLogs(cloudLogs);
        refreshData();
      }
    });

    const unsubAuditLocal = auditService.subscribe(() => {
      refreshData();
    });

    const unsubSuggestions = firestoreService.subscribeToSuggestions((cloudSugs) => {
      if (Array.isArray(cloudSugs)) {
        governanceEngine.setDocumentSuggestions(cloudSugs);
        refreshData();
      }
    });

    return () => {
      clearInterval(reminderTimer);
      unsubEmployees();
      unsubDocs();
      unsubVers();
      unsubAcks();
      unsubAudit();
      unsubAuditLocal();
      unsubSuggestions();
    };
  }, [sessionReady]);

  useEffect(() => {
    try {
      if (activeTab) {
        localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
      }
    } catch (e) {
      console.warn('Error saving active tab to localStorage:', e);
    }
  }, [activeTab]);

  // Land the person on the right screen the first time their session becomes ready.
  const applySessionUser = (user: User) => {
    setCurrentUser(user);
    const targetTab = user.role === UserRole.REVIEWER ? 'reviewer' : user.role === UserRole.EMPLOYEE ? 'employee' : 'creator';
    setActiveTab(targetTab);
    // After a reload, come back to the page the person was on, if they may still open it; otherwise Home.
    let back: HRAgentModule = 'home';
    try {
      const saved = localStorage.getItem(moduleKeyFor(user.id)) as HRAgentModule | null;
      if (saved && saved !== 'home' && planAllows(user.planFeatures, saved)) {
        const talent = saved === 'talent-acquisition' || saved === 'talent-hiring' || saved.startsWith('talent-acquisition-');
        const requestOnly = saved === 'talent-acquisition-requisitions' && hasAnyPerm(user.perms, ['req.create']);
        const okTalent = !talent || hasModulePermission(user, 'talent-acquisition') || requestOnly;
        const okDocs = saved !== 'document-version-control' || hasModulePermission(user, 'document-version-control');
        if (okTalent && okDocs) back = saved;
      }
    } catch { /* storage blocked: Home */ }
    setHrAgentModule(back);
  };

  useEffect(() => {
    return onSession((state) => {
      setSession(state);
      if (state.kind === 'ready') {
        setCurrentUser((prev) => {
          if (prev && prev.id === state.user.id) return { ...prev, perms: state.user.perms, isCompanyAdmin: state.user.isCompanyAdmin, isGroupAdmin: state.user.isGroupAdmin, homeCompanyId: state.user.homeCompanyId, planFeatures: state.user.planFeatures };
          applySessionUser(state.user);
          return state.user;
        });
      } else {
        setCurrentUser(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogout = async () => {
    await signOutUser();
    // A full reload drops every in-memory cache (the governance engine is a singleton) so the next
    // person to sign in on this browser can never see the previous company's data.
    window.location.assign('/login');
  };

  const handleResetSeed = async () => {
    if (window.confirm('Reset all HR document masters, versions, and audit logs to clean seed state?')) {
      await governanceEngine.restoreDefaultSeed();
      refreshData();
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    await governanceEngine.deleteDocument(docId, currentUser || undefined);
    refreshData();
  };

  const handleClearAllDocuments = async () => {
    await governanceEngine.clearAllDocuments(currentUser || undefined);
    refreshData();
  };

  const handleRestoreSeedDocuments = async () => {
    await governanceEngine.restoreDefaultSeed();
    refreshData();
  };

  const handleOpenCreateVersion = (doc?: DocumentMaster) => {
    setTargetDocForVersion(doc);
    setShowCreateVerModal(true);
  };

  const handleOpenComparison = (versionId: string) => {
    const ver = versions.find((v) => v.id === versionId);
    if (ver) {
      setReviewVersion(ver);
    }
  };

  const fileLibrary = (
    <FileLibrary key={currentUser?.companyId} fileActions={(file, close) => (
      <LibraryActions file={file}
        canAuthor={currentUser?.role === UserRole.CREATOR && (!!currentUser.isCompanyAdmin || !!currentUser.perms?.includes('doc.create'))}
        documents={documents}
        onCreateDocument={() => { close(); setLibraryFile(file); setShowCreateDocModal(true); }}
        onNewVersion={(doc) => { close(); setLibraryFile(file); handleOpenCreateVersion(doc); }}
      />
    )} />
  );

  // Document Version Control sections, shown as a dropdown under the module in the sidebar.
  const canSwitchDocView = !!currentUser?.isCompanyAdmin && currentUser.role === UserRole.CREATOR;
  const approverScreen = currentUser?.role !== UserRole.CREATOR || (canSwitchDocView && docView === 'approver');
  const docSections = [
    approverScreen ? { key: 'reviewer', label: 'Review Queue' } : { key: 'creator', label: 'Creator Studio' },
    { key: 'library', label: 'Library' },
    { key: 'compliance', label: 'Compliance Tracker' },
    { key: 'suggestions', label: approverScreen ? 'Policy Suggestions' : 'Policy Requests', badge: activeSuggestions.length },
    { key: 'audit', label: 'Audit Trail' },
  ];
  const docSection = docSections.some((i) => i.key === activeTab) ? activeTab : docSections[0].key;

  // "Open" on a Home card: go to the module, and to the section or tab inside it.
  const openDashboardTarget = (t: WidgetTarget) => {
    if (t.module === 'document-version-control') {
      if (t.docTab === 'employee') {
        setEmployeeTab('acknowledgements');
        handleSelectHRAgentModule('policies');
        return;
      }
      if (t.docTab === 'compliance') setActiveTab('compliance');
      else if (t.docTab) setActiveTab(currentUser?.role === UserRole.REVIEWER ? 'reviewer' : 'creator');
    } else if (t.section) {
      if (t.module === 'leave-management') leaveNav.setSection(t.section as Parameters<typeof leaveNav.setSection>[0]);
      else if (t.module === 'payroll') payrollNav.setSection(t.section);
      else if (t.module === 'people') peopleNav.setSection(t.section);
    }
    handleSelectHRAgentModule(t.module);
  };

  return (
    <>
      {session.kind === 'loading' ? (
        <div className="h-screen flex items-center justify-center bg-[#F8FAFC] text-sm font-bold text-slate-400">Loading…</div>
      ) : session.kind === 'platformAdmin' ? (
        <PlatformAdminView email={session.email} onLogout={handleLogout} />
      ) : session.kind === 'pending' || session.kind === 'suspended' ? (
        <PendingApprovalView
          company={session.company}
          email={session.email}
          suspended={session.kind === 'suspended'}
          onLogout={handleLogout}
          onCheckAgain={async () => {
            const next = await reloadSession();
            setSession(next);
            // The listener only fires on sign-in changes, so promote the user here once approved.
            if (next.kind === 'ready') applySessionUser(next.user);
          }}
        />
      ) : session.kind === 'ended' ? (
        <ServiceEndedView
          company={session.company}
          email={session.email}
          isCompanyAdmin={session.isCompanyAdmin}
          ended={session.ended}
          onLogout={handleLogout}
          onCheckAgain={async () => {
            const next = await reloadSession();
            setSession(next);
            if (next.kind === 'ready') applySessionUser(next.user);
          }}
        />
      ) : session.kind === 'error' ? (
        <div className="h-screen flex flex-col items-center justify-center gap-4 bg-[#F8FAFC] px-6 text-center">
          <p className="max-w-md text-sm font-bold text-slate-700">{session.message}</p>
          <button onClick={handleLogout} className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-black text-white">Sign out</button>
        </div>
      ) : (!currentUser || session.kind === 'signedOut') && isMarketingPath(window.location.pathname) && !claimAppMode() ? (
        <LandingPage />
      ) : !currentUser || session.kind === 'signedOut' ? (
        <AuthScreen />
      ) : session.kind === 'ready' && claimAppMode() ? (
        /* The installed phone app: claims, plus hiring for those who have hiring work. */
        <ClaimApp onLogout={handleLogout} currentUser={currentUser!} users={allUsers} />
      ) : (
        /* Every signed-in person uses the same shell; what it shows follows their permissions. */
        <HRAgentShell
          currentUser={currentUser}
          activeModule={hrAgentModule}
          onSelectModule={handleSelectHRAgentModule}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={handleToggleSidebar}
          onLogout={handleLogout}
          onRefreshData={refreshData}
          pendingPolicyCount={employeePendingCount}
          onOpenNotifications={() => setIsNotifDrawerOpen(true)}
          notificationCount={notificationCount + hiringUnread}
          docSections={docSections}
          docSection={docSection}
          onSelectDocSection={(key) => { setActiveTab(key as typeof activeTab); handleSelectHRAgentModule('document-version-control'); }}
        >
          {hrAgentModule === 'home' && (
            <div className="flex-1 min-w-0 overflow-y-auto">
              <HomePage fallbackName={currentUser.name} onOpen={openDashboardTarget} isAdmin={!!currentUser.isCompanyAdmin} features={currentUser.planFeatures} />
            </div>
          )}

          {hrAgentModule === 'audit-trail' && currentUser.isCompanyAdmin && (
            <div className="flex-1 min-w-0 overflow-y-auto">
              <div className="w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
                <AuditTrailModule onBack={() => handleSelectHRAgentModule('home')} />
              </div>
            </div>
          )}

          {hrAgentModule === 'policies' && planAllows(currentUser?.planFeatures, hrAgentModule) && (
            <div className="flex-1 min-w-0 overflow-y-auto">
              <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
                <div className="mb-5 inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-bold">
                  {([['acknowledgements', `To acknowledge${employeePendingCount > 0 ? ` (${employeePendingCount})` : ''}`], ['all-documents', 'All documents'], ['library', 'File Library']] as const).map(([k, label]) => (
                    <button key={k} type="button" onClick={() => setEmployeeTab(k)} className={`px-4 py-2 rounded-lg transition-colors ${employeeTab === k ? 'bg-[#6A3DE8] text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>
                  ))}
                </div>
                {employeeTab === 'library' ? fileLibrary : <EmployeePortalView
                  currentUser={currentUser}
                  documents={documents}
                  versions={versions}
                  acknowledgements={acknowledgements}
                  onOpenDocumentView={(ver) => setReaderVersion(ver)}
                  activeTab={employeeTab}
                  onTabChange={setEmployeeTab}
                />}
              </div>
            </div>
          )}

          {hrAgentModule === 'leave-management' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <LeaveModule currentUser={currentUser} />
            </div>
          )}

          {hrAgentModule === 'payroll' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <PayrollModule currentUser={currentUser} />
            </div>
          )}

          {hrAgentModule === 'people' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <PeopleModule currentUser={currentUser} />
            </div>
          )}

          {hrAgentModule === 'employee' && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <EmployeeModule currentUser={currentUser} canPick={!!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, ['lifecycle.manage', 'leave.manage'])} onOpenModule={handleSelectHRAgentModule} />
            </div>
          )}

          {hrAgentModule === 'inventory' && currentUser && <InventoryModule key={currentUser.companyId + ':' + currentUser.id} currentUser={currentUser} />}

          {hrAgentModule === 'administration' && (
            <AdminModule currentUser={currentUser} company={session.kind === 'ready' ? session.company : (null as any)} />
          )}

          {/* Selected Module: Document Version Control (Default) */}
          {hrAgentModule === 'document-version-control' && planAllows(currentUser?.planFeatures, hrAgentModule) && (() => {
            const chooseDocView = (v: 'creator' | 'approver') => {
              setDocView(v);
              try { localStorage.setItem('amaavigo_doc_view', v); } catch { /* ignore */ }
              setActiveTab(v === 'approver' ? 'reviewer' : 'creator');
            };
            return (
            <div className="flex-1 flex flex-col min-w-0">
              <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
                {canSwitchDocView && (
                  <div className="mb-4 flex flex-wrap items-center gap-3">
                    <div role="tablist" aria-label="Document screen" className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
                      {([['creator', 'HR author screen'], ['approver', "Approver's screen"]] as const).map(([key, label]) => (
                        <button
                          key={key}
                          id={`doc-view-${key}`}
                          type="button"
                          role="tab"
                          aria-selected={(approverScreen ? 'approver' : 'creator') === key}
                          onClick={() => chooseDocView(key)}
                          className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${(approverScreen ? 'approver' : 'creator') === key ? 'bg-violet-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {approverScreen && <span className="text-xs text-slate-500">As company admin you can approve, return or reject any submission here.</span>}
                  </div>
                )}
                {!approverScreen ? (
                  <>
                    {/* Policy Suggestions Dashboard (Beside Compliance Tracker) */}
                    {activeTab === 'suggestions' && (
                      <PolicySuggestionsDashboard
                        currentUser={currentUser}
                        documents={documents}
                        versions={versions}
                        suggestions={activeSuggestions}
                        onOpenCreateVersion={handleOpenCreateVersion}
                        onOpenDocumentDetail={(doc) => setDetailDocument(doc)}
                        onRefreshData={refreshData}
                      />
                    )}

                    {activeTab === 'compliance' && (
                      <EmployeeComplianceModule
                        currentUser={currentUser}
                        users={allUsers}
                        documents={documents}
                        versions={versions}
                        onOpenDocumentView={(ver) => setReaderVersion(ver)}
                        onRefreshData={refreshData}
                      />
                    )}

                    {activeTab === 'audit' && <AuditLogView users={allUsers} />}
                    {activeTab === 'library' && fileLibrary}

                    {(activeTab === 'creator' ||
                      (activeTab !== 'library' && activeTab !== 'compliance' && activeTab !== 'audit' && activeTab !== 'suggestions')) && (
                      <CreatorDashboard
                        currentUser={currentUser}
                        documents={documents}
                        versions={versions}
                        onOpenCreateDocument={() => setShowCreateDocModal(true)}
                        onOpenCreateVersion={handleOpenCreateVersion}
                        onOpenDocumentDetail={(doc) => setDetailDocument(doc)}
                        onOpenComparison={handleOpenComparison}
                        onOpenComplianceTracker={() => setActiveTab('compliance')}
                        onDeleteDocument={handleDeleteDocument}
                        onClearAllDocuments={handleClearAllDocuments}
                        onRestoreSeedDocuments={handleRestoreSeedDocuments}
                      />
                    )}
                  </>
                ) : (
                  <>
                    {/* Policy Suggestions Dashboard (For Founder / Approver panel) */}
                    {activeTab === 'suggestions' && (
                      <PolicySuggestionsDashboard
                        currentUser={currentUser}
                        documents={documents}
                        versions={versions}
                        suggestions={activeSuggestions}
                        onOpenCreateVersion={handleOpenCreateVersion}
                        onOpenDocumentDetail={(doc) => setDetailDocument(doc)}
                        onRefreshData={refreshData}
                      />
                    )}

                    {activeTab === 'compliance' && (
                      <EmployeeComplianceModule
                        currentUser={currentUser}
                        users={allUsers}
                        documents={documents}
                        versions={versions}
                        onOpenDocumentView={(ver) => setReaderVersion(ver)}
                        onRefreshData={refreshData}
                      />
                    )}

                    {activeTab === 'audit' && <AuditLogView users={allUsers} />}
                    {activeTab === 'library' && fileLibrary}

                    {(activeTab === 'reviewer' ||
                      (activeTab !== 'library' && activeTab !== 'compliance' && activeTab !== 'audit' && activeTab !== 'suggestions')) && (
                      <ReviewerDashboard
                        currentUser={currentUser}
                        documents={documents}
                        versions={versions}
                        users={allUsers}
                        onOpenReviewModal={(ver) => setReviewVersion(ver)}
                        onOpenDocumentDetail={(doc) => setDetailDocument(doc)}
                        onOpenComplianceTracker={() => setActiveTab('compliance')}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
            );
          })()}

          {/* Hiring: one section for jobs, candidates, onboarding and automation */}
          {isHiringModule(hrAgentModule) && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (() => {
            const access: HiringAccess = {
              talent: hasModulePermission(currentUser, 'talent-acquisition'),
              canRequest: hasAnyPerm(currentUser.perms, ['req.create']),
              manageFlows: !!currentUser.isCompanyAdmin || hasAnyPerm(currentUser.perms, FLOW_MANAGE_PERMS),
            };
            const home = <HiringHome currentUser={currentUser} access={access} onNavigate={handleSelectHRAgentModule} />;
            const m = hrAgentModule;
            return (
              <HiringShell active={m} access={access} onNavigate={handleSelectHRAgentModule}>
                {m === 'talent-hiring' && home}
                {(m === 'talent-acquisition' || m === 'talent-acquisition-overview') && (access.talent ? (
                  <TalentAcquisitionOverview
                    currentUser={currentUser}
                    onLogout={handleLogout}
                    onOpenRequisitions={() => handleSelectHRAgentModule('talent-acquisition-requisitions')}
                    onOpenOnboarding={() => handleSelectHRAgentModule('talent-acquisition-onboarding')}
                  />
                ) : home)}
                {m === 'talent-acquisition-requisitions' && (
                  access.talent
                    ? <RequisitionsModule currentUser={currentUser} users={allUsers} />
                    : <div className="flex-1 overflow-y-auto"><RequisitionsModule currentUser={currentUser} users={allUsers} embedded /></div>
                )}
                {(m === 'talent-acquisition-pipeline' || m === 'talent-acquisition-applications') && (access.talent ? (
                  <HiringPipelineModule currentUser={currentUser} users={allUsers} showApplications={m === 'talent-acquisition-applications'} onShowApplications={(on) => handleSelectHRAgentModule(on ? 'talent-acquisition-applications' : 'talent-acquisition-pipeline')} />
                ) : home)}
                {m === 'talent-acquisition-interviews' && (access.talent ? <HiringInterviewsWorkspace onCandidates={() => handleSelectHRAgentModule('talent-acquisition-pipeline')} /> : home)}
                {m === 'talent-acquisition-onboarding' && (access.talent ? <HiringOnboarding currentUser={currentUser} /> : home)}
                {m === 'talent-acquisition-careers' && (access.talent && access.manageFlows ? <CareersAdmin /> : home)}
                {m === 'my-hiring' && <MyHiringModule key={hiringOpenKey} currentUser={currentUser} />}
                {m === 'hiring-automation' && (access.manageFlows ? <HiringAutomationModule currentUser={currentUser} users={allUsers} /> : home)}
              </HiringShell>
            );
          })()}

          {hrAgentModule === 'performance' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <PerformanceModule currentUser={currentUser} users={allUsers} />
            </div>
          )}

          {hrAgentModule === 'tasks' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <TasksModule currentUser={currentUser} users={allUsers} />
            </div>
          )}

          {hrAgentModule === 'wellbeing' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <WellbeingModule currentUser={currentUser} />
            </div>
          )}

          {hrAgentModule === 'hrbp' && planAllows(currentUser?.planFeatures, hrAgentModule) && currentUser && (
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
              <HrbpModule currentUser={currentUser} users={allUsers} />
            </div>
          )}
        </HRAgentShell>
      )}

      {/* MODAL: CREATE DOCUMENT MASTER */}
      {showCreateDocModal && currentUser && (
        <CreateDocumentModal
          currentUser={currentUser}
          initialFile={libraryFile}
          onClose={() => { setShowCreateDocModal(false); setLibraryFile(undefined); }}
          onSuccess={() => {
            setShowCreateDocModal(false);
            setLibraryFile(undefined);
            refreshData();
          }}
        />
      )}

      {/* MODAL: DOCUMENT DETAIL & VERSION TIMELINE */}
      {detailDocument && currentUser && (
        <DocumentDetailModal
          document={documents.find((d) => d.id === detailDocument.id || d.documentId === detailDocument.documentId) || detailDocument}
          currentUser={currentUser}
          onClose={() => setDetailDocument(null)}
          onOpenCreateVersion={handleOpenCreateVersion}
          onOpenComparison={handleOpenComparison}
          onDeleteDocument={handleDeleteDocument}
        />
      )}

      {/* MODAL: CREATE NEW VERSION */}
      {showCreateVerModal && currentUser && (
        <CreateVersionModal
          currentUser={currentUser}
          initialDocument={targetDocForVersion}
          documents={documents}
          versions={versions}
          initialFile={libraryFile}
          onClose={() => { setShowCreateVerModal(false); setLibraryFile(undefined); }}
          onSuccess={() => {
            setShowCreateVerModal(false);
            setLibraryFile(undefined);
            refreshData();
          }}
        />
      )}

      {/* MODAL: REVIEWER DECISION & SIDE-BY-SIDE DIFF / BASELINE COMPARISON */}
      {reviewVersion && currentUser && (
        <ReviewDocumentModal
          version={reviewVersion}
          currentUser={currentUser}
          users={allUsers}
          onClose={() => setReviewVersion(null)}
          onApproveSuccess={() => {
            setReviewVersion(null);
            refreshData();
          }}
          onRejectSuccess={() => {
            setReviewVersion(null);
            refreshData();
          }}
        />
      )}

      {/* MODAL: SIMPLE EMPLOYEE DOCUMENT READER */}
      {readerVersion && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-6">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-slate-900/90 text-white px-6 py-4 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <FileText className="w-6 h-6 text-blue-400" />
                <div>
                  <div className="flex items-center space-x-2">
                    <span className="font-mono text-xs font-bold text-blue-300 bg-blue-900/60 px-2 py-0.5 rounded border border-blue-700">
                      {readerVersion.documentId}
                    </span>
                    <h2 className="text-base font-bold text-white">{readerVersion.documentTitle}</h2>
                    <span className="bg-emerald-500/20 text-emerald-300 text-xs px-2 py-0.5 rounded font-bold border border-emerald-500/30">
                      v{readerVersion.versionNumber}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Effective: {readerVersion.effectiveFrom} • SHA-256: {readerVersion.contentHash.substring(0, 16)}...
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadDocumentWithIntactFormat({
                      fileName: readerVersion.fileName,
                      documentTitle: readerVersion.documentTitle,
                      versionNumber: readerVersion.versionNumber,
                      effectiveDate: formatDDMMYYYY(readerVersion.effectiveFrom || readerVersion.createdAt),
                      reReviewDate: formatDDMMYYYY(readerVersion.reviewDueDate, ''),
                      creationDate: formatDDMMYYYY(readerVersion.createdAt),
                      createdByName: readerVersion.createdByName || 'Amee Shah',
                      approvedByName:
                        readerVersion.status === VersionStatus.PUBLISHED
                          ? (readerVersion.reviewedByName || readerVersion.publishedByName || 'Vishal Shah')
                          : 'Not yet approved',
                      approvedDate:
                        readerVersion.status === VersionStatus.PUBLISHED && (readerVersion.reviewedAt || readerVersion.publishedAt)
                          ? formatDDMMYYYY(readerVersion.reviewedAt || readerVersion.publishedAt!)
                          : 'Not yet approved',
                      companyName: 'Amaavigo',
                      rawContent: readerVersion.rawContent,
                      fileUrl: readerVersion.fileUrl || readerVersion.originalFileUrl,
                      versionId: readerVersion.id,
                      documentId: readerVersion.documentId,
                    })
                  }
                  className="inline-flex items-center space-x-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors border border-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  onClick={() => setReaderVersion(null)}
                  className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-slate-950">
              <DocumentViewer
                fileName={readerVersion.fileName}
                rawContent={readerVersion.rawContent}
                fileUrl={readerVersion.fileUrl || readerVersion.originalFileUrl}
                mimeType={readerVersion.mimeType}
                versionId={readerVersion.id}
                documentId={readerVersion.documentId}
                headerFooterData={{
                  companyName: 'Amaavigo',
                  documentTitle: readerVersion.documentTitle,
                  versionNumber: readerVersion.versionNumber,
                  effectiveDate: formatDDMMYYYY(readerVersion.effectiveFrom || readerVersion.createdAt),
                  reReviewDate: formatDDMMYYYY(readerVersion.reviewDueDate, ''),
                  creationDate: formatDDMMYYYY(readerVersion.createdAt),
                  createdByName: readerVersion.createdByName || 'Amee Shah',
                  approvedByName:
                    readerVersion.status === VersionStatus.PUBLISHED
                      ? (readerVersion.reviewedByName || readerVersion.publishedByName || 'Authorized Approver')
                      : 'Not yet approved',
                  approvedDate:
                    readerVersion.status === VersionStatus.PUBLISHED && (readerVersion.reviewedAt || readerVersion.publishedAt)
                      ? formatDDMMYYYY(readerVersion.reviewedAt || readerVersion.publishedAt!)
                      : 'Not yet approved',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* NOTIFICATION CENTER: what needs attention, and updates */}
      <NotificationCenter
        isOpen={isNotifDrawerOpen}
        onOpenUpdate={(link) => {
          const interview = link.startsWith('hiring-interview:') ? link.slice('hiring-interview:'.length) : '';
          if (interview) {
            try { sessionStorage.setItem('amaavigo_open_interview', interview); } catch { /* opens the list */ }
            setHiringOpenKey((k) => k + 1);
            handleSelectHRAgentModule('my-hiring');
          } else if (link === 'hiring-candidates') handleSelectHRAgentModule('talent-acquisition-pipeline');
        }}
        onClose={() => setIsNotifDrawerOpen(false)}
        state={attention}
        hiringUnread={hiringUnread}
        onHiringRead={setHiringUnread}
        onOpen={openDashboardTarget}
      />
      {session.kind === 'ready' && currentUser && !claimAppMode() && <QuickClaimLauncher />}
    </>
  );
}
