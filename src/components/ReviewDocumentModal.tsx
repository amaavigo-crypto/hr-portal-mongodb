import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
  GitBranch,
  Layers,
  Clock,
  Sparkles,
  Download,
  Lock,
  ArrowRight,
  Split,
  Check,
  Building,
  UserCheck,
  Info,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  RotateCcw,
  Ban,
} from 'lucide-react';
import {
  DocumentComparisonResult,
  DocumentMaster,
  DocumentVersion,
  InlineRevisionComment,
  ConfidentialityLevel,
  User,
  UserRole,
  VersionStatus,
  VersionType,
  AuditAction,
} from '../types';
import { governanceEngine, canDecideDocuments } from '../services/governance';
import { auditService } from '../services/audit';
import { DocumentViewer } from './DocumentViewer';
import { formatIST, formatISTDate } from '../utils/dateFormat';
import { formatDDMMYYYY, calculateDynamicReReviewDate } from '../utils/documentHeaderFooter';
import { downloadDocumentWithIntactFormat } from '../utils/documentStamper';
import { extractPointByPointDiffs, PointDiffItem } from '../services/comparison';

interface ReviewDocumentModalProps {
  version: DocumentVersion;
  currentUser: User;
  users?: User[];
  onClose: () => void;
  onApproveSuccess: () => void;
  onRejectSuccess: () => void;
}

const POINT_TAGS: Record<PointDiffItem['type'], [string, string]> = {
  added: ['Added', 'bg-emerald-50 text-emerald-700'],
  modified: ['Modified', 'bg-amber-50 text-amber-700'],
  removed: ['Removed', 'bg-rose-50 text-rose-700'],
  unchanged: ['Unchanged', 'bg-slate-100 text-slate-500'],
};

const PointTag = ({ type }: { type: PointDiffItem['type'] }) => (
  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${POINT_TAGS[type][1]}`}>
    {POINT_TAGS[type][0]}
  </span>
);

export const ReviewDocumentModal: React.FC<ReviewDocumentModalProps> = ({
  version,
  currentUser,
  users,
  onClose,
  onApproveSuccess,
  onRejectSuccess,
}) => {
  // Approvers and the company admin can approve, return or reject.
  const isApprover = canDecideDocuments(currentUser);
  const [activeTab, setActiveTab] = useState<'sideBySide' | 'summary' | 'fullText'>('sideBySide');
  const [comparison, setComparison] = useState<DocumentComparisonResult | null>(null);
  const [loading, setLoading] = useState(true);

  // Approval Modal State
  const [showApproveConfirm, setShowApproveConfirm] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('Reviewed and verified compliance with corporate governance standards.');
  const [isApproving, setIsApproving] = useState(false);

  // Revision Request Modal State (formerly Reject Modal)
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectionComments, setRejectionComments] = useState('');
  const [rejectionError, setRejectionError] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  // Permanent Rejection Modal State
  const [showPermanentRejectModal, setShowPermanentRejectModal] = useState(false);
  const [permanentRejectReason, setPermanentRejectReason] = useState('');
  const [isPermanentRejecting, setIsPermanentRejecting] = useState(false);

  // Inline Revision Comments State
  const [inlineComments, setInlineComments] = useState<InlineRevisionComment[]>(version.inlineComments || []);

  const master = governanceEngine.getDocumentMasterById(version.documentMasterId);

  const creator = useMemo(() => {
    const userList = users && users.length > 0 ? users : governanceEngine.getUsers();
    const matched = userList.find((u) => {
      if (
        version.createdById &&
        (u.id === version.createdById ||
          u.loginId?.toUpperCase() === version.createdById.toUpperCase() ||
          u.empId?.toUpperCase() === version.createdById.toUpperCase())
      ) {
        return true;
      }
      if (version.createdByName && u.name.trim().toLowerCase() === version.createdByName.trim().toLowerCase()) {
        return true;
      }
      if (
        master?.createdById &&
        (u.id === master.createdById ||
          u.loginId?.toUpperCase() === master.createdById.toUpperCase() ||
          u.empId?.toUpperCase() === master.createdById.toUpperCase())
      ) {
        return true;
      }
      if (master?.createdByName && u.name.trim().toLowerCase() === master.createdByName.trim().toLowerCase()) {
        return true;
      }
      return false;
    });
    return {
      name: matched?.name || version.createdByName || master?.createdByName || 'HR Author',
      title:
        matched?.title ||
        version.createdByTitle ||
        master?.createdByTitle ||
        (matched?.departmentName ? `${matched.departmentName} Author` : (master?.departmentName ? `${master.departmentName} Author` : 'Lead HR Operations & Document Specialist')),
    };
  }, [version, master, users]);

  const handleDownloadVersion = async () => {
    try {
      setIsDownloading(true);
      const versionReviewDue = calculateDynamicReReviewDate(
        version.reviewDueDate,
        version.effectiveFrom || version.createdAt
      );
      await downloadDocumentWithIntactFormat({
        fileName: version.fileName || `${version.documentId}_v${version.versionNumber}.pdf`,
        documentTitle: version.documentTitle || master?.title,
        versionNumber: version.versionNumber,
        effectiveDate: formatDDMMYYYY(version.effectiveFrom || version.createdAt),
        reReviewDate: versionReviewDue,
        creationDate: formatDDMMYYYY(master?.createdAt || version.createdAt),
        createdByName: creator.name || version.createdByName || 'Amee Shah',
        approvedByName:
          version.status === VersionStatus.PUBLISHED
            ? (version.reviewedByName || version.publishedByName || 'Authorized Approver')
            : 'Not yet approved',
        approvedDate:
          version.status === VersionStatus.PUBLISHED && (version.reviewedAt || version.publishedAt)
            ? formatDDMMYYYY(version.reviewedAt || version.publishedAt!)
            : 'Not yet approved',
        companyName: master?.companyName || 'Amaavigo',
        rawContent: version.rawContent,
        fileUrl: version.fileUrl || version.originalFileUrl,
        originalFileUrl: version.originalFileUrl || version.fileUrl,
        versionId: version.id,
        documentId: version.documentId || master?.documentId || master?.id,
      });
    } catch (err) {
      console.error('Failed to download version in review modal:', err);
    } finally {
      setIsDownloading(false);
    }
  };
  const docVersions = useMemo(() => {
    return governanceEngine.getDocumentVersions(version.documentMasterId || master?.id || '');
  }, [version.documentMasterId, master?.id]);

  // Candidates for baseline comparison: all versions other than the current version being reviewed
  const candidateBaselines = useMemo(() => {
    return docVersions.filter((v) => v.id !== version.id);
  }, [docVersions, version.id]);

  // Default baseline to compare against:
  // 1. Explicit previousVersionId if found in candidateBaselines
  // 2. Or the rejected / superseded predecessor draft that was addressed by this version
  // 3. Or master.currentPublishedVersionId
  // 4. Or the latest available candidate
  const defaultBaselineId = useMemo(() => {
    if (version.previousVersionId && candidateBaselines.some((b) => b.id === version.previousVersionId)) {
      return version.previousVersionId;
    }
    const preDraft = candidateBaselines.find(
      (b) => b.status === VersionStatus.REVISION_REQUIRED || b.status === VersionStatus.SUPERSEDED
    );
    if (preDraft) return preDraft.id;
    if (master?.currentPublishedVersionId && candidateBaselines.some((b) => b.id === master.currentPublishedVersionId)) {
      return master.currentPublishedVersionId;
    }
    return candidateBaselines[0]?.id || '';
  }, [version.previousVersionId, candidateBaselines, master?.currentPublishedVersionId]);

  const [selectedBaselineId, setSelectedBaselineId] = useState<string>(defaultBaselineId);

  useEffect(() => {
    setSelectedBaselineId(defaultBaselineId);
  }, [defaultBaselineId]);

  const activeBaseline =
    candidateBaselines.find((b) => b.id === selectedBaselineId) ||
    candidateBaselines.find((b) => b.id === version.previousVersionId) ||
    (master?.currentPublishedVersionId ? governanceEngine.getVersionById(master.currentPublishedVersionId) : null) ||
    candidateBaselines[0];

  const [summaryFilter, setSummaryFilter] = useState<'all' | 'modified' | 'added' | 'removed'>('all');
  const [sideBySideMode, setSideBySideMode] = useState<'cards' | 'changed' | 'lines'>('cards');

  const pointDiffs = useMemo(() => {
    return extractPointByPointDiffs(activeBaseline?.rawContent || '', version.rawContent || '');
  }, [activeBaseline?.rawContent, version.rawContent]);

  const filteredPointDiffs = useMemo(() => {
    if (summaryFilter === 'modified') return pointDiffs.filter((p) => p.type === 'modified');
    if (summaryFilter === 'added') return pointDiffs.filter((p) => p.type === 'added');
    if (summaryFilter === 'removed') return pointDiffs.filter((p) => p.type === 'removed');
    return pointDiffs.filter((p) => p.type !== 'unchanged');
  }, [pointDiffs, summaryFilter]);

  useEffect(() => {
    if (!version.id) return;
    // Log immutable review inspection event
    auditService.logEvent(AuditAction.REVIEW_STARTED, currentUser, {
      documentMasterId: version.documentMasterId,
      documentId: version.documentId,
      documentVersionId: version.id,
      versionNumber: version.versionNumber,
      reason: isApprover
        ? `Approver ${currentUser.name} (${currentUser.role}) initiated governance inspection on v${version.versionNumber}.`
        : `HR Author ${currentUser.name} (${currentUser.role}) inspected baseline comparison on v${version.versionNumber}.`,
    });
  }, [version.id, isApprover]);

  useEffect(() => {
    if (!version.id) return;
    setLoading(true);
    try {
      const comp = governanceEngine.getComparison(version.id, selectedBaselineId || undefined);
      setComparison(comp);
    } catch (e) {
      console.error('Error generating comparison:', e);
    } finally {
      setLoading(false);
    }
  }, [version.id, selectedBaselineId]);

  const handleApprove = async () => {
    if (!isApprover) {
      alert('Forbidden: HR Authors cannot approve documents. Only authorized Approvers can render decisions.');
      return;
    }

    setIsApproving(true);
    try {
      await governanceEngine.approveVersion(currentUser, version.id, approvalNotes);
      setShowApproveConfirm(false);
      onApproveSuccess();
    } catch (err: any) {
      alert(`Approval error: ${err.message}`);
    } finally {
      setIsApproving(false);
    }
  };

  const handleReject = async () => {
    if (!isApprover) {
      setRejectionError('Forbidden: HR Authors cannot reject documents. Only authorized Approvers can render decisions.');
      return;
    }

    if (!rejectionComments.trim() && inlineComments.length === 0) {
      setRejectionError('Rejection comments or inline text comments are mandatory. Please detail the required revisions.');
      return;
    }

    setIsRejecting(true);
    try {
      const finalComments =
        rejectionComments.trim() ||
        `Please address the ${inlineComments.length} specific inline revision comment(s) highlighted in the document.`;
      await governanceEngine.rejectVersion(currentUser, version.id, finalComments, inlineComments);
      setShowRejectModal(false);
      onRejectSuccess();
    } catch (err: any) {
      setRejectionError(err.message || 'Failed to reject document');
    } finally {
      setIsRejecting(false);
    }
  };

  const handlePermanentReject = async () => {
    if (!isApprover) {
      alert('Forbidden: HR Authors cannot reject documents. Only authorized Approvers can render decisions.');
      return;
    }

    setIsPermanentRejecting(true);
    try {
      await governanceEngine.permanentlyRejectDocument(
        currentUser,
        version.id,
        permanentRejectReason
      );
      setShowPermanentRejectModal(false);
      onRejectSuccess();
    } catch (err: any) {
      alert(err.message || 'Failed to permanently reject document');
    } finally {
      setIsPermanentRejecting(false);
    }
  };

  const isAlreadyDecided = version.status !== VersionStatus.IN_REVIEW || !!version.reviewedAt;

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* MODAL HEADER */}
        <div className="px-6 pt-5 pb-3 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-lg font-semibold text-slate-900">{version.documentTitle}</h2>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                  version.status === VersionStatus.PUBLISHED
                    ? 'bg-emerald-50 text-emerald-700'
                    : version.status === VersionStatus.REVISION_REQUIRED
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-[#6A3DE8]/10 text-[#6A3DE8]'
                }`}
              >
                v{version.versionNumber} ({version.status.replace('_', ' ')})
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              <span className="font-mono">{version.documentId}</span> • Submitted by{' '}
              <span className="text-slate-700 font-medium">{creator.name}</span>
              {creator.title && <span> ({creator.title})</span>} on {formatISTDate(version.createdAt)} • Comparison
              Baseline:{' '}
              <span className="text-slate-700 font-medium">
                {activeBaseline
                  ? `v${activeBaseline.versionNumber} (${activeBaseline.status.replace('_', ' ')})`
                  : 'Initial Baseline'}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              id="btn-download-review-version"
              onClick={handleDownloadVersion}
              disabled={isDownloading}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 px-3 py-2 rounded-lg cursor-pointer disabled:opacity-60"
              title={`Download Version v${version.versionNumber} (${version.fileName || 'PDF'})`}
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6A3DE8]" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download v{version.versionNumber}</span>
            </button>

            <button
              onClick={onClose}
              className="text-slate-400 hover:text-slate-900 p-2 rounded-lg hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* DECISION FINALIZED BANNER (If already decided) */}
        {isAlreadyDecided && (
          <div className="bg-slate-100 border-b border-slate-300 px-6 py-3 flex items-center justify-between gap-3 text-xs text-slate-800">
            <div className="flex items-center space-x-2.5">
              <Lock className="w-4 h-4 text-slate-600 shrink-0" />
              <div>
                <span className="font-bold text-slate-900">Decision Finalized:</span> This document version received a formal decision ({version.status}) on{' '}
                {version.reviewedAt ? formatIST(version.reviewedAt) : 'previously'} by{' '}
                <span className="font-semibold text-slate-900">{version.reviewedByName || 'Authorized Reviewer'}</span>. Further decisions cannot be submitted for this version.
                {version.reviewerComments && (
                  <span className="block mt-0.5 text-slate-600 italic">" {version.reviewerComments} "</span>
                )}
              </div>
            </div>
            <span className="shrink-0 bg-slate-200 text-slate-700 px-2.5 py-1 rounded-md font-semibold text-[11px] border border-slate-300">
              Read-Only Inspection
            </span>
          </div>
        )}

        {/* HR AUTHOR READ-ONLY COMPARISON BANNER (When HR or non-approver inspects a version in review) */}
        {!isApprover && !isAlreadyDecided && (
          <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-950">
            <div className="flex items-center space-x-2.5">
              <Info className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <span className="font-bold text-amber-950">Baseline Comparison (HR Author View):</span>{' '}
                This document is <span className="font-semibold text-amber-900">Pending Review</span> by the designated Approver. HR Authors have read-only access to baseline diffs and content for auditing. Approval and rejection decisions are strictly restricted to Approvers.
              </div>
            </div>
            <span className="shrink-0 bg-amber-100 text-amber-800 px-2.5 py-1 rounded-md font-semibold text-[11px] border border-amber-300">
              Read-Only Inspection
            </span>
          </div>
        )}

        {/* METADATA & HASH VERIFICATION BAR */}
        <dl className="px-6 pb-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 text-xs shrink-0">
          {[
            ['Category', master?.category],
            ['Department', master?.departmentName],
            ['Confidentiality', master?.confidentiality],
            ['Revised Effective Date', formatDDMMYYYY(version.effectiveFrom || version.createdAt)],
            ['Re-review Date', formatDDMMYYYY(version.reviewDueDate, '1 Year')],
            ['Acknowledgement', master?.acknowledgementRequired ? 'Mandatory' : 'Optional'],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] text-slate-400">{label}</dt>
              <dd className="font-medium text-slate-800">{value}</dd>
            </div>
          ))}
        </dl>

        {/* NAVIGATION TABS */}
        <div className="border-b border-slate-200 px-6 pt-1 flex items-center justify-between shrink-0 overflow-x-auto">
          <div className="flex space-x-6 whitespace-nowrap">
            <button
              id="tab-side-by-side"
              onClick={() => setActiveTab('sideBySide')}
              className={`pb-3 text-xs font-bold transition-all border-b-2 flex items-center space-x-1.5 ${
                activeTab === 'sideBySide'
                  ? 'border-[#6A3DE8] text-[#6A3DE8]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Split className="w-3.5 h-3.5" />
              <span>Side-by-Side Version Diff</span>
            </button>

            <button
              id="tab-summary"
              onClick={() => setActiveTab('summary')}
              className={`pb-3 text-xs font-bold transition-all border-b-2 flex items-center space-x-1.5 ${
                activeTab === 'summary'
                  ? 'border-[#6A3DE8] text-[#6A3DE8]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Change Summary & Highlights</span>
            </button>

            <button
              id="tab-full-text"
              onClick={() => setActiveTab('fullText')}
              className={`pb-3 text-xs font-bold transition-all border-b-2 flex items-center space-x-1.5 ${
                activeTab === 'fullText'
                  ? 'border-[#6A3DE8] text-[#6A3DE8]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Full Submitted Document</span>
              {inlineComments.length > 0 && (
                <span className="bg-[#6A3DE8] text-white text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ml-1">
                  {inlineComments.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* MAIN COMPARISON CONTENT CONTAINER */}
        <div className="flex-1 overflow-y-auto px-6 py-4 bg-slate-50">
          {loading ? (
            <div className="py-20 text-center text-slate-500">
              <Clock className="w-8 h-8 mx-auto mb-2 animate-spin text-[#6A3DE8]" />
              <span>Analyzing version differences and extracting diffs...</span>
            </div>
          ) : (
            <>
              {/* TAB 1: SIDE-BY-SIDE DIFF */}
              {activeTab === 'sideBySide' && (
                <div className="space-y-4">
                  {/* Baseline Header Notice & Comparison Target Selector */}
                  <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span>Comparing against:</span>
                      {candidateBaselines.length > 1 ? (
                        <select
                          id="select-comparison-baseline"
                          value={selectedBaselineId}
                          onChange={(e) => setSelectedBaselineId(e.target.value)}
                          className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#6A3DE8]/30 cursor-pointer"
                        >
                          {candidateBaselines.map((b) => {
                            const isPrevDraft = b.id === version.previousVersionId;
                            const isLive = b.id === master?.currentPublishedVersionId;
                            return (
                              <option key={b.id} value={b.id}>
                                v{b.versionNumber} ({b.status.replace('_', ' ')})
                                {isPrevDraft ? ' — [Previous Draft / Feedback Baseline]' : isLive ? ' — [Live Published Baseline]' : ''}
                              </option>
                            );
                          })}
                        </select>
                      ) : (
                        <strong className="text-slate-900">
                          v{activeBaseline?.versionNumber || '1.0'} ({activeBaseline?.status?.replace('_', ' ') || 'Initial'})
                        </strong>
                      )}
                      <span className="text-slate-300">|</span>
                      <span>
                        Similarity: <strong className="text-slate-900">{comparison?.statistics.similarityPercentage}%</strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {sideBySideMode !== 'lines' && (
                        <div className="flex items-center gap-1 bg-slate-200/60 p-1 rounded-lg">
                          <button
                            id="btn-sb-filter-all"
                            onClick={() => setSummaryFilter('all')}
                            className={`px-2.5 py-1 rounded-md cursor-pointer ${
                              summaryFilter === 'all' ? 'bg-white text-slate-900 font-semibold shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            All Document Points ({pointDiffs.length})
                          </button>
                          <button
                            id="btn-sb-filter-[#6A3DE8]"
                            onClick={() => setSummaryFilter('modified')}
                            className={`px-2.5 py-1 rounded-md cursor-pointer ${
                              summaryFilter === 'modified' ? 'bg-white text-slate-900 font-semibold shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Changed Points ({pointDiffs.filter((p) => p.type !== 'unchanged').length})
                          </button>
                        </div>
                      )}
                      <div className="flex items-center gap-1 bg-slate-200/60 p-1 rounded-lg">
                        {([['cards', 'btn-mode-cards', 'Point-by-Point View'], ['lines', 'btn-mode-lines', 'Line Code Table']] as const).map(
                          ([mode, id, label]) => (
                            <button
                              key={mode}
                              id={id}
                              onClick={() => setSideBySideMode(mode)}
                              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                                sideBySideMode === mode ? 'bg-white text-[#6A3DE8] font-semibold shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {label}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>

                  {/* POINT CARDS SIDE BY SIDE VIEW */}
                  {sideBySideMode !== 'lines' ? (
                    <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {pointDiffs
                        .filter((p) => (summaryFilter === 'modified' ? p.type !== 'unchanged' : true))
                        .map((pt, idx) => {
                          // A new or removed point has only one side, so it gets one column.
                          const oneSided = pt.type === 'added' || pt.type === 'removed';
                          const text = pt.type === 'removed' ? pt.oldText : pt.newText;
                          const titleOnly = oneSided && text?.trim() === pt.title?.trim();
                          return (
                            <div key={`sb-card-${pt.id || idx}`} className="px-4 py-3 text-xs">
                              <div className="flex items-center gap-3">
                                <span className="w-16 shrink-0 text-[11px] text-slate-400">{pt.pointNumber}</span>
                                <span className={`flex-1 min-w-0 font-semibold text-slate-900 ${pt.type === 'removed' ? 'line-through' : ''}`}>
                                  {pt.title}
                                </span>
                                <PointTag type={pt.type} />
                              </div>

                              {oneSided ? (
                                !titleOnly && (
                                  <p className="mt-1.5 ml-19 text-slate-600 leading-relaxed whitespace-pre-wrap">{text}</p>
                                )
                              ) : (
                                <div className="mt-2 ml-19 grid grid-cols-1 md:grid-cols-2 gap-2">
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <div className="text-[11px] text-slate-400 mb-1">
                                      Baseline (v{activeBaseline?.versionNumber || '1.0'})
                                    </div>
                                    <div className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                                      {pt.oldWords && pt.oldWords.length > 0 ? (
                                        pt.oldWords.map((w, wi) =>
                                          w.isRemoved ? (
                                            <span key={wi} className="bg-rose-100 text-rose-800 line-through rounded">
                                              {w.text}
                                            </span>
                                          ) : (
                                            <span key={wi}>{w.text}</span>
                                          )
                                        )
                                      ) : (
                                        <span className="text-slate-400 italic">{pt.oldText}</span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-slate-50 p-3">
                                    <div className="text-[11px] text-slate-400 mb-1">New revision (v{version.versionNumber})</div>
                                    <div className="text-slate-900 leading-relaxed whitespace-pre-wrap">
                                      {pt.newWords && pt.newWords.length > 0 ? (
                                        pt.newWords.map((w, wi) =>
                                          w.isAdded ? (
                                            <span key={wi} className="bg-emerald-100 text-emerald-900 rounded">
                                              {w.text}
                                            </span>
                                          ) : (
                                            <span key={wi}>{w.text}</span>
                                          )
                                        )
                                      ) : (
                                        <span className="text-slate-400 italic">{pt.newText}</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  ) : (
                    /* Line-by-line table view */
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden font-mono text-xs">
                      <div className="grid grid-cols-2 bg-slate-900 text-white font-sans text-xs font-bold py-2.5 px-4 border-b border-slate-800">
                        <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                          <span className="bg-slate-800 px-2 py-0.5 rounded text-[11px] border border-slate-700 text-slate-300">
                            {activeBaseline?.id === master?.currentPublishedVersionId ? 'LIVE BASELINE' : 'PREVIOUS VERSION'}
                          </span>
                          <span>{activeBaseline ? `v${activeBaseline.versionNumber} (${activeBaseline.status.replace('_', ' ')})` : 'Baseline Not Set'}</span>
                        </div>
                        <div className="flex items-center space-x-2 pl-4 border-l border-slate-800 flex-wrap gap-y-1">
                          <span className="bg-[#6A3DE8] px-2 py-0.5 rounded text-[11px] text-white font-bold">NEW VERSION</span>
                          <span>v{version.versionNumber} (In Review)</span>
                        </div>
                      </div>

                      <div className="divide-y divide-slate-200 overflow-x-auto max-h-[55vh]">
                        {comparison?.sideBySideLines.map((row, idx) => {
                          const left = row.left;
                          const right = row.right;

                          const leftBg =
                            left?.type === 'removed'
                              ? 'bg-slate-100 text-slate-500 line-through'
                              : left?.type === 'modified'
                              ? 'bg-brand-50/70 text-slate-800 font-medium'
                              : 'bg-white text-slate-700';

                          const rightBg =
                            right?.type === 'added'
                              ? 'bg-brand-50 text-slate-900 font-medium'
                              : right?.type === 'modified'
                              ? 'bg-brand-50/70 text-slate-900 font-medium'
                              : 'bg-white text-slate-700';

                          return (
                            <div key={idx} className="grid grid-cols-2 text-[12px] leading-relaxed">
                              {/* Left Line */}
                              <div className={`p-2 flex items-start space-x-3 border-r border-slate-200 ${leftBg}`}>
                                <span className="text-slate-400 select-none text-[10px] w-6 text-right shrink-0">
                                  {left?.lineNumber || ''}
                                </span>
                                <pre className="font-mono whitespace-pre-wrap break-words flex-1">
                                  {left?.content || (left?.type === 'empty' ? ' ' : '')}
                                </pre>
                              </div>

                              {/* Right Line */}
                              <div className={`p-2 flex items-start space-x-3 ${rightBg}`}>
                                <span className="text-slate-400 select-none text-[10px] w-6 text-right shrink-0">
                                  {right?.lineNumber || ''}
                                </span>
                                <pre className="font-mono whitespace-pre-wrap break-words flex-1">
                                  {right?.content || (right?.type === 'empty' ? ' ' : '')}
                                </pre>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: CHANGE SUMMARY & HIGHLIGHTS */}
              {activeTab === 'summary' && (
                <div className="space-y-4">
                  {/* CREATOR CHANGE SUMMARY CARD */}
                  <div className="bg-white p-4 rounded-xl border border-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <h3 className="text-sm font-semibold text-slate-900">Creator Change Summary & Justification</h3>
                      <span className="text-[11px] text-slate-400">Authored by: {creator.name}</span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed">
                      {version.changeSummary || 'No explicit change summary submitted.'}
                    </p>
                  </div>

                  {/* EXECUTIVE CONCISE 5-6 LINES CHANGE SUMMARY */}
                  <div className="bg-white border border-slate-200 rounded-xl">
                    <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Executive Version Transition Summary (v{activeBaseline?.versionNumber || '1.0'} → v{version.versionNumber})
                      </h4>
                      <span className="text-[11px] text-slate-500">
                        {pointDiffs.filter((p) => p.type !== 'unchanged').length} Point Change(s) Detected
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {pointDiffs.filter((p) => p.type !== 'unchanged').length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-500">
                          No text changes detected between version {activeBaseline?.versionNumber || '1.0'} and v{version.versionNumber}.
                        </div>
                      ) : (
                        pointDiffs
                          .filter((p) => p.type !== 'unchanged')
                          .map((pt, idx) => (
                            <div key={`exec-sum-${pt.id || idx}`} className="px-4 py-2.5 flex items-start gap-3 text-xs leading-relaxed">
                              <span className="w-16 shrink-0 text-[11px] text-slate-400">{pt.pointNumber}</span>
                              <div className="flex-1 min-w-0">
                                <div className="font-semibold text-slate-900">{pt.title}</div>
                                {/* For new or removed points the text only repeats the title and tag. */}
                                {pt.type === 'modified' && <div className="text-slate-600">{pt.summaryText}</div>}
                              </div>
                              <PointTag type={pt.type} />
                            </div>
                          ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: FULL DOCUMENT TEXT */}
              {activeTab === 'fullText' && (
                <div className="space-y-4">
                  {isApprover && !isAlreadyDecided && (
                    <div className="bg-brand-50/80 border border-brand-200 rounded-xl p-3 text-xs text-slate-800 flex flex-wrap items-center justify-between shadow-2xs gap-3">
                      <div className="flex items-center space-x-2">
                        <MessageSquare className="w-4 h-4 text-[#6A3DE8] shrink-0" />
                        <span>
                          <strong>Approver Inline Revision Mode:</strong> Select any text passage in the Word document with your mouse to attach specific revision comments and instructions for HR before requesting revisions.
                        </span>
                      </div>
                      {inlineComments.length > 0 && (
                        <span className="bg-[#6A3DE8] text-white text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0">
                          {inlineComments.length} Comment{inlineComments.length > 1 ? 's' : ''} Attached
                        </span>
                      )}
                    </div>
                  )}

                  {version.status === VersionStatus.REVISION_REQUIRED && inlineComments.length > 0 && !isApprover && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 flex items-center justify-between shadow-2xs gap-3">
                      <div className="flex items-center space-x-2">
                        <AlertTriangle className="w-4 h-4 text-[#6A3DE8] shrink-0" />
                        <span>
                          <strong>Approver Revision Comments:</strong> The approver highlighted {inlineComments.length} specific passage(s) requiring revision. Review the highlighted sections and notes in the right sidebar.
                        </span>
                      </div>
                    </div>
                  )}

                  <DocumentViewer
                    fileName={version.fileName}
                    rawContent={version.rawContent}
                    fileUrl={version.fileUrl}
                    originalFileUrl={version.originalFileUrl}
                    mimeType={version.mimeType}
                    versionId={version.id}
                    documentId={version.documentId}
                    enableInlineComments={isApprover && !isAlreadyDecided}
                    inlineComments={inlineComments}
                    currentUser={currentUser}
                    onAddInlineComment={(newC) => {
                      const commentObj: InlineRevisionComment = {
                        ...newC,
                        id: `comment-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                        createdAt: new Date().toISOString(),
                      };
                      setInlineComments((prev) => [...prev, commentObj]);
                    }}
                    onDeleteInlineComment={(id) => {
                      setInlineComments((prev) => prev.filter((c) => c.id !== id));
                    }}
                    headerFooterData={{
                      companyName: master?.companyName || 'Amaavigo',
                      documentTitle: version.documentTitle || master?.title || 'Document',
                      versionNumber: version.versionNumber,
                      effectiveDate: formatDDMMYYYY(version.effectiveFrom || new Date()),
                      reReviewDate: calculateDynamicReReviewDate(
                        version.reviewDueDate,
                        version.effectiveFrom || version.createdAt
                      ),
                      creationDate: formatDDMMYYYY(master?.createdAt || version.createdAt),
                      createdByName: version.createdByName || master?.createdByName || 'Amee Shah',
                      approvedByName:
                        version.status === VersionStatus.PUBLISHED
                          ? (version.reviewedByName || version.publishedByName || 'Authorized Approver')
                          : 'Not yet approved',
                      approvedDate:
                        version.status === VersionStatus.PUBLISHED && (version.reviewedAt || version.publishedAt)
                          ? formatDDMMYYYY(version.reviewedAt || version.publishedAt!)
                          : 'Not yet approved',
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* DECISION ACTION BAR (Sticky Bottom) */}
        <div className="bg-white px-6 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          {/* USER CONTEXT / ROLE BADGE */}
          {isApprover ? (
            <div className="text-xs text-slate-500">
              Approver: <span className="font-semibold text-slate-800">{currentUser.name}</span> ({currentUser.title || 'HR Policy & Governance Lead'})
            </div>
          ) : (
            <div className="flex items-center space-x-2 text-xs text-slate-500">
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-700">
                {currentUser.role === UserRole.CREATOR ? 'HR Author View' : 'Read-Only View'}
              </span>
              <span>
                Logged in as: <strong className="text-slate-800">{currentUser.name}</strong> ({currentUser.title || currentUser.role})
              </span>
            </div>
          )}

          {/* ACTION CONTROLS */}
          {isApprover ? (
            isAlreadyDecided ? (
              <div className="flex items-center space-x-3 w-full sm:w-auto justify-end">
                <span className="inline-flex items-center space-x-1.5 bg-slate-100 text-slate-600 font-semibold px-4 py-2 rounded-lg text-xs">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Decision Finalized ({version.status.replace('_', ' ')})</span>
                </span>
                <button
                  id="btn-close-decided-modal"
                  onClick={onClose}
                  className="inline-flex items-center space-x-1.5 bg-[#6A3DE8] hover:bg-[#5243BE] text-white font-bold px-5 py-2 rounded-xl text-xs transition-all shadow-md shadow-[#6A3DE8]/20 cursor-pointer"
                >
                  <span>Close Window</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center space-x-3 w-full sm:w-auto justify-end">
                <button
                  id="btn-open-permanent-reject-modal"
                  onClick={() => setShowPermanentRejectModal(true)}
                  className="inline-flex items-center space-x-1.5 text-rose-600 hover:bg-rose-50 font-semibold px-4 py-2 rounded-lg text-sm transition-colors cursor-pointer"
                >
                  <Ban className="w-4 h-4 text-rose-600" />
                  <span>Reject</span>
                </button>

                <button
                  id="btn-open-reject-modal"
                  onClick={() => setShowRejectModal(true)}
                  className="inline-flex items-center space-x-1.5 hover:bg-slate-50 text-slate-800 border border-slate-200 font-semibold px-4 py-2 rounded-lg text-sm transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 text-slate-500" />
                  <span>Request Revisions</span>
                </button>

                <button
                  id="btn-open-approve-confirm"
                  onClick={() => setShowApproveConfirm(true)}
                  className="inline-flex items-center space-x-2 bg-[#6A3DE8] hover:bg-[#5243BE] text-white font-semibold px-5 py-2 rounded-lg text-sm transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Approve & Auto-Publish</span>
                </button>
              </div>
            )
          ) : (
            /* NON-APPROVER (HR CREATOR) - NO REJECT / APPROVE BUTTONS CAN EVER BE SHOWN */
            <div className="flex items-center space-x-3 w-full sm:w-auto justify-end">
              <div className="flex items-center space-x-2 text-xs text-slate-500 bg-slate-50 px-3.5 py-1.5 rounded-lg">
                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  {version.status === VersionStatus.IN_REVIEW
                    ? 'Awaiting Approver Decision • Actions restricted to Approvers'
                    : `Status: ${version.status.replace('_', ' ')}`}
                </span>
              </div>
              <button
                id="btn-close-readonly-compare-modal"
                onClick={onClose}
                className="inline-flex items-center space-x-1.5 bg-[#6A3DE8] hover:bg-[#5243BE] text-white font-bold px-5 py-2.5 rounded-xl text-xs transition-all shadow-md shadow-[#6A3DE8]/20 cursor-pointer"
              >
                <span>Close Comparison</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* APPROVAL CONFIRMATION MODAL */}
      {showApproveConfirm && isApprover && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-xl bg-brand-50 border border-brand-200 text-[#6A3DE8] flex items-center justify-center mb-4">
              <CheckCircle2 className="w-7 h-7" />
            </div>

            <h3 className="text-lg font-bold text-slate-900">
              Confirm Publication of v{version.versionNumber}?
            </h3>

            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Approving version <strong className="text-slate-900">v{version.versionNumber}</strong> of{' '}
              <strong className="text-slate-900">"{version.documentTitle}"</strong> will execute the following automated governance actions:
            </p>

            <ul className="mt-3 space-y-2 text-xs text-slate-700 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <li className="flex items-start space-x-2">
                <Check className="w-3.5 h-3.5 text-[#6A3DE8] mt-0.5 shrink-0" />
                <span>
                  <strong>Append & Save Dynamic Header/Footer:</strong> Injects official corporate header (Amaavigo, Document Name, Version, Effective Date: {formatDDMMYYYY(version.effectiveFrom || new Date())}) and approval footer (Created by: {version.createdByName || master?.createdByName || 'Amee Shah'}, Approved by: {currentUser.name}, Approved Date: {formatDDMMYYYY(new Date())}) directly into the saved file.
                </span>
              </li>
              <li className="flex items-center space-x-2">
                <Check className="w-3.5 h-3.5 text-[#6A3DE8] shrink-0" />
                <span>Lock file and make version immutable with updated SHA-256 hash</span>
              </li>
              <li className="flex items-center space-x-2">
                <Check className="w-3.5 h-3.5 text-[#6A3DE8] shrink-0" />
                <span>
                  Supersede previous published version (
                  {master?.currentPublishedVersionNumber ? `v${master.currentPublishedVersionNumber}` : 'None'}
                  )
                </span>
              </li>
              <li className="flex items-start space-x-2">
                <Check className="w-3.5 h-3.5 text-[#6A3DE8] mt-0.5 shrink-0" />
                <span>
                  {master?.confidentiality === ConfidentialityLevel.INTERNAL
                    ? '🔒 Internal Company Document: Access restricted to HR & Approvers. No employee emails will be sent and document is hidden from Employee Portal.'
                    : master?.confidentiality === ConfidentialityLevel.SPECIFIC_DEPARTMENT
                    ? master?.acknowledgementRequired
                      ? `📢 Department Policy (${master?.departmentName}): Broadcast mandatory compliance email to active ${master?.departmentName} employees and require portal sign-off.`
                      : `📢 Department Policy (${master?.departmentName}): Broadcast informational notice email to active ${master?.departmentName} employees (view/read only).`
                    : master?.acknowledgementRequired
                    ? '📢 Public Policy: Broadcast mandatory compliance email to active employees and require portal sign-off.'
                    : '📢 Public Policy: Broadcast informational notice email to active employees (view/read only, no acknowledgement required).'}
                </span>
              </li>
              <li className="flex items-center space-x-2">
                <Check className="w-3.5 h-3.5 text-[#6A3DE8] shrink-0" />
                <span>Write immutable audit logs with SHA-256 hash</span>
              </li>
            </ul>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Optional Approval Governance Notes
              </label>
              <textarea
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                rows={2}
                className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 text-slate-900 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-[#6A3DE8] placeholder:text-slate-400"
                placeholder="Compliance review notes..."
              />
            </div>

            <div className="mt-6 flex items-center justify-end space-x-3">
              <button
                onClick={() => setShowApproveConfirm(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                id="btn-confirm-approve"
                disabled={isApproving}
                onClick={handleApprove}
                className="bg-[#6A3DE8] hover:bg-[#5243BE] text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-md shadow-[#6A3DE8]/20 flex items-center space-x-1.5 disabled:opacity-50"
              >
                {isApproving ? <Clock className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Authorize & Publish Now</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REJECTION / MANDATORY COMMENTS MODAL */}
      {showRejectModal && isApprover && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 flex items-center justify-center mb-4">
              <AlertTriangle className="w-7 h-7 text-[#6A3DE8]" />
            </div>

            <h3 className="text-lg font-bold text-slate-900">
              Request Revisions for v{version.versionNumber}
            </h3>

            <p className="text-xs text-slate-600 mt-1">
              Per governance requirements, rejection requires specific comments detailing the required changes.
            </p>

            {/* Attached inline comments preview if any */}
            {inlineComments.length > 0 && (
              <div className="mt-3 bg-brand-50/70 border border-brand-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                  <span className="flex items-center space-x-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-[#6A3DE8]" />
                    <span>Attached Text Comments ({inlineComments.length}):</span>
                  </span>
                  <span className="text-[10px] text-[#6A3DE8] bg-white px-2 py-0.5 rounded-full border border-brand-200 font-bold">
                    Sent to HR
                  </span>
                </div>
                <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {inlineComments.map((c, idx) => (
                    <div key={c.id || idx} className="bg-white p-2 rounded-lg border border-brand-100 text-[11px]">
                      <div className="text-slate-500 font-serif italic line-clamp-1 mb-0.5">
                        "{c.selectedText}"
                      </div>
                      <div className="font-semibold text-slate-900">{c.comment}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4">
              <label className="block text-xs font-bold text-slate-800 mb-1" htmlFor="input-rejection-comments">
                Rejection Notes & Guidance {inlineComments.length > 0 ? '(Optional summary)' : <span className="text-[#6A3DE8]">*</span>}
              </label>
              <textarea
                id="input-rejection-comments"
                value={rejectionComments}
                onChange={(e) => {
                  setRejectionComments(e.target.value);
                  setRejectionError('');
                }}
                rows={3}
                className="w-full text-xs p-3 bg-slate-50 border border-slate-200 text-slate-900 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-[#6A3DE8] placeholder:text-slate-400"
                placeholder={
                  inlineComments.length > 0
                    ? `Optional summary: The ${inlineComments.length} inline revision comment(s) above will automatically be returned to HR...`
                    : 'Example: Please clarify the manager approval requirements in Section 2 and update the daily overlap schedule...'
                }
              />
              {rejectionError && (
                <p className="text-xs text-brand-600 font-medium mt-1">{rejectionError}</p>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end space-x-3">
              <button
                onClick={() => setShowRejectModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                id="btn-confirm-reject"
                disabled={isRejecting}
                onClick={handleReject}
                className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-md flex items-center space-x-1.5 disabled:opacity-50 cursor-pointer"
              >
                {isRejecting ? <Clock className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 text-[#6A3DE8]" />}
                <span>Send Revision Request to HR</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DEFINITIVE / PERMANENT REJECTION MODAL */}
      {showPermanentRejectModal && isApprover && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mb-4">
              <Ban className="w-7 h-7 text-rose-600" />
            </div>

            <h3 className="text-lg font-bold text-slate-900">
              Are you sure you want to reject this document?
            </h3>

            <p className="text-xs text-rose-600 font-semibold mt-1">
              This action is permanent and irreversible.
            </p>

            <div className="mt-3 bg-rose-50/80 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-950 space-y-2">
              <div className="font-bold flex items-center space-x-1.5 text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>No further revision would be done for this rejected document</span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                Rejecting document <strong>"{version.documentTitle}"</strong> ({version.documentId}) version <strong>v{version.versionNumber}</strong> permanently terminates its governance lifecycle. No further revisions can be authored or submitted for this document.
              </p>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-bold text-slate-800 mb-1" htmlFor="input-permanent-rejection-notes">
                Rejection Reason / Notes (Optional)
              </label>
              <textarea
                id="input-permanent-rejection-notes"
                value={permanentRejectReason}
                onChange={(e) => setPermanentRejectReason(e.target.value)}
                rows={3}
                className="w-full text-xs p-3 bg-slate-50 border border-slate-200 text-slate-900 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-rose-500 placeholder:text-slate-400"
                placeholder="Explain why this document has been permanently rejected..."
              />
            </div>

            <div className="mt-6 flex items-center justify-end space-x-3">
              <button
                type="button"
                onClick={() => setShowPermanentRejectModal(false)}
                disabled={isPermanentRejecting}
                className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                id="btn-confirm-permanent-reject"
                type="button"
                disabled={isPermanentRejecting}
                onClick={handlePermanentReject}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-md shadow-rose-600/20 flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
              >
                {isPermanentRejecting ? (
                  <Clock className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Ban className="w-3.5 h-3.5 text-white" />
                )}
                <span>Yes, Reject Document</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
