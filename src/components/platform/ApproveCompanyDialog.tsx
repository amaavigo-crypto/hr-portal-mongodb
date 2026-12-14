/** Reviewing a new company: its registration details, and approving it with or without a plan. */
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { Company } from '../../types';
import { platformApi } from '../../services/adminService';
import type { BillingAccount } from '../../services/billingService';
import { cycleLabel, type Plan } from '../../../shared/billing';
import { AssignPlanForm, assignBody, startDraft, type AssignDraft } from './AssignPlanForm';
import { Alert, Check, Modal, ghost, primary } from './ui';

export const ApproveCompanyDialog: React.FC<{
  company: Company; account?: BillingAccount; plans: Plan[]; modules: string[]; onClose: () => void; onDone: () => void;
}> = ({ company, account, plans, modules, onClose, onDone }) => {
  const wanted = account?.requestedAtSignup;
  const [withPlan, setWithPlan] = useState(true);
  const [draft, setDraft] = useState<AssignDraft>(() => startDraft(plans, wanted));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const approve = async () => {
    setBusy(true); setError('');
    try {
      await platformApi.approve(company.id, modules, undefined, withPlan ? assignBody(draft) : undefined);
      onDone();
    } catch (e: any) {
      setError(e?.message || 'Approval failed.');
      setBusy(false);
    }
  };
  return (
    <Modal title={`Approve ${company.name}`} onClose={onClose}>
      {wanted && <Alert tone="ok">Asked for at registration: {wanted.planName}, {cycleLabel(wanted.cycle).toLowerCase()}, {wanted.seats} users. You can change it here.</Alert>}
      <Check checked={withPlan} onChange={setWithPlan} label="Put the company on a plan" hint="Without a plan it has no expiry or limits, and uses the modules ticked on its card." />
      {withPlan && <AssignPlanForm plans={plans} value={draft} onChange={setDraft} />}
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghost} onClick={onClose}>Cancel</button>
        <button type="button" className={primary} disabled={busy || (withPlan && (!draft.planId || !draft.seats)) || (!withPlan && !modules.length)} onClick={approve}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Approve
        </button>
      </div>
    </Modal>
  );
};
