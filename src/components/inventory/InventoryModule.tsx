import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boxes, Plus, Download, Upload, Search, X, RefreshCw, Pencil, IndianRupee, ClipboardList, Laptop, Tags, FileSpreadsheet, Check } from 'lucide-react';
import { PageHeader, Chip, tbl, Pagination } from '../common/pageChrome';
import { inventoryNav, inventoryNavItems, inventorySections } from './inventoryNav';
import { inventoryService, type InventoryData } from '../../services/inventoryService';
import type { Command, Row } from '../../../shared/inventoryEngine';
import type { User } from '../../types';
import { readTable, toIsoDate, downloadXlsx } from '../../utils/xlsxLite';

/* ───────── look ───────── */
const primary = 'inline-flex items-center gap-2 rounded-xl bg-[#6A3DE8] text-white px-4 py-2.5 font-semibold text-sm hover:bg-[#5931c8] disabled:opacity-50';
const ghost = 'inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-violet-50 disabled:opacity-50';
const input = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-violet-200';
const cellInput = 'w-full rounded-lg border border-violet-300 bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-violet-200';
const cellSelect = 'w-full max-w-[220px] rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-sm hover:border-slate-200 focus:border-violet-300 focus:bg-white outline-none disabled:hover:border-transparent disabled:cursor-default';
const panel = 'rounded-2xl border border-[#EBE8F3] bg-white p-5';
const linkBtn = 'rounded-lg px-2 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 border border-violet-100 disabled:opacity-50';

/* ───────── the five statuses people see ───────── */
type Simple = 'available' | 'assigned' | 'repair' | 'lost' | 'retired';
const SIMPLE: { key: Simple; label: string; tone: 'green' | 'violet' | 'amber' | 'rose' | 'slate' }[] = [
  { key: 'available', label: 'Available', tone: 'green' },
  { key: 'assigned', label: 'Assigned', tone: 'violet' },
  { key: 'repair', label: 'In repair', tone: 'amber' },
  { key: 'lost', label: 'Lost', tone: 'rose' },
  { key: 'retired', label: 'Retired', tone: 'slate' },
];
const simple = (s: string): Simple => (s === 'return_requested' ? 'assigned' : s === 'inspection' ? 'repair' : (s as Simple));
const simpleLabel = (s: string) => SIMPLE.find((x) => x.key === simple(s))?.label || s;
const simpleTone = (s: string) => SIMPLE.find((x) => x.key === simple(s))?.tone || 'slate';
const CONDITIONS = ['New', 'Good', 'Fair', 'Damaged', 'Unusable'];
const reqLabels: Record<string, string> = { pending: 'Waiting', approved: 'Approved', fulfilled: 'Done', rejected: 'Rejected', cancelled: 'Cancelled', submitted: 'Submitted', collected: 'Collected' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format((n || 0) / 100);
const toMinor = (v: string): number | null => {
  const s = v.replace(/[₹,\s]/g, '');
  if (!s) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, d = ''] = s.split('.');
  return Number(w) * 100 + Number(d.padEnd(2, '0'));
};

/* ───────── small generic form dialog ───────── */
type Field = { key: string; label: string; type?: 'text' | 'date' | 'money' | 'textarea' | 'select'; options?: { value: string; label: string }[]; optional?: boolean; hint?: string };
type Dialog = { title: string; subtitle?: string; fields: Field[]; values: Record<string, string>; submitLabel?: string; onSubmit: (v: Record<string, string>) => Promise<void>; body?: React.ReactNode };

/* ───────── Excel import columns (first matching header wins) ───────── */
const COLUMNS: { key: string; label: string; aliases: string[] }[] = [
  { key: 'code', label: 'Asset code', aliases: ['asset code', 'code', 'asset id', 'asset tag', 'tag'] },
  { key: 'name', label: 'Asset name', aliases: ['asset name', 'name', 'asset', 'item', 'description'] },
  { key: 'category', label: 'Category', aliases: ['category', 'type', 'asset type'] },
  { key: 'assignee', label: 'Assigned to', aliases: ['assigned to', 'employee', 'employee name', 'user', 'holder', 'assignee'] },
  { key: 'condition', label: 'Condition', aliases: ['condition'] },
  { key: 'serial', label: 'Serial number', aliases: ['serial number', 'serial', 'serial no', 's/n'] },
  { key: 'purchaseDate', label: 'Purchase date', aliases: ['purchase date', 'purchased', 'purchased on', 'bought on'] },
  { key: 'warrantyExpiry', label: 'Warranty expiry', aliases: ['warranty expiry', 'warranty', 'warranty till', 'warranty end'] },
  { key: 'cost', label: 'Cost (₹)', aliases: ['cost (₹)', 'cost', 'purchase cost', 'price', 'amount'] },
  { key: 'note', label: 'Notes', aliases: ['notes', 'note', 'remarks'] },
];
type ImportPlan = { rows: Record<string, unknown>[]; problems: string[]; skipped: number; assigned: number; preview: Record<string, string>[] };

export const InventoryModule: React.FC<{ currentUser: User }> = ({ currentUser }) => {
  const uid = currentUser.authUid || currentUser.id;
  const [data, setData] = useState<InventoryData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [q, setQ] = useState('');
  const [statusF, setStatusF] = useState<Simple | ''>('');
  const [catF, setCatF] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ id: string; key: 'name' | 'code' } | null>(null);
  const [draft, setDraft] = useState('');
  const [openPanel, setOpenPanel] = useState<'requests' | 'charges' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const nav = inventoryNav.useNav();
  const wide = !!data && (data.access.manage || data.access.approve || data.access.view || data.access.recover);
  const items = useMemo(() => inventoryNavItems(wide), [wide]);
  const section = inventoryNav.resolve(nav.section, data ? items : nav.items);
  const info = inventorySections.find((s) => s[0] === section) || inventorySections[0];

  const refresh = useCallback(async () => {
    setLoading(true);
    try { setData(await inventoryService.list()); setError(''); } catch (e: any) { setError(e.message); setData(null); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, currentUser.companyId]);
  useEffect(() => { if (data) inventoryNav.publish(items); }, [data, items]);
  useEffect(() => { setQ(''); setStatusF(''); setCatF(''); setPage(1); setEditing(null); }, [section]);

  const rows = data?.rows || [];
  const access = data?.access || { manage: false, view: false, approve: false, recover: false };
  const of = (k: string) => rows.filter((r) => r.kind === k);
  const assets = of('asset');
  const categories = of('category');
  const catName = (id: string) => categories.find((c) => c.id === id)?.name || '';
  const people = (data?.people || []).filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name));
  const requests = of('request');
  const charges = of('recovery');
  const openRequests = requests.filter((r) => r.status === 'pending' || r.status === 'approved');
  const openCharges = charges.filter((r) => ['pending', 'approved', 'submitted'].includes(r.status));
  const availableAssets = assets.filter((a) => a.status === 'available' && !['Damaged', 'Unusable'].includes(a.condition));

  /* ───────── commands ───────── */
  const run = async (commands: Command[], done?: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      for (const c of commands) await inventoryService.command(c);
      if (done) setNotice(done);
    } catch (e: any) { setError(e.message); await refresh(); setBusy(false); throw e; }
    await refresh();
    setBusy(false);
  };
  const runQuiet = (commands: Command[], done?: string) => { run(commands, done).catch(() => {}); };

  const ask = (d: Omit<Dialog, 'values'> & { values?: Record<string, string> }) => {
    const values: Record<string, string> = { ...(d.values || {}) };
    for (const f of d.fields) if (values[f.key] === undefined) values[f.key] = f.type === 'select' && !f.optional ? f.options?.[0]?.value || '' : '';
    setDialogError('');
    setDialog({ ...d, values });
  };
  const submitDialog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dialog || busy) return;
    setDialogError('');
    try { await dialog.onSubmit(dialog.values); setDialog(null); } catch (err: any) { setDialogError(err?.message || 'Something went wrong.'); }
  };
  const runInDialog = async (commands: Command[], done?: string) => {
    setBusy(true);
    try { for (const c of commands) await inventoryService.command(c); }
    catch (e: any) { setBusy(false); await refresh(); throw e; }
    if (done) setNotice(done);
    await refresh();
    setBusy(false);
  };

  /** Full asset-edit command built from the row, so changing one cell keeps every other field. */
  const editCommand = (r: Row, patch: Record<string, unknown>): Command => ({
    action: 'asset-edit', id: r.id, code: r.code, name: r.name, categoryId: r.categoryId || '', locationId: r.locationId || '', vendorId: r.vendorId || '',
    serial: r.serial || '', purchaseDate: r.purchaseDate || '', warrantyExpiry: r.warrantyExpiry || '', costMinor: r.costMinor || 0, condition: r.condition || 'Good',
    fileId: r.fileId || '', note: r.notes || '', ...patch,
  });

  const nextCode = (taken = new Set(assets.map((a) => String(a.code).toLowerCase()))) => {
    let n = Math.max(0, ...assets.map((a) => Number(/^AST-(\d+)$/i.exec(a.code || '')?.[1] || 0))) + 1;
    while (taken.has(`ast-${String(n).padStart(4, '0')}`)) n++;
    return `AST-${String(n).padStart(4, '0')}`;
  };

  const categoryOptions = [{ value: '', label: 'None' }, ...categories.map((c) => ({ value: c.id, label: c.name }))];
  const assetFormFields = (): Field[] => [
    { key: 'name', label: 'Asset name', hint: 'e.g. Dell Latitude 5440' },
    { key: 'code', label: 'Asset code', optional: true, hint: 'Leave empty to number it automatically' },
    { key: 'categoryId', label: 'Category', type: 'select', options: categoryOptions, optional: true },
    { key: 'condition', label: 'Condition', type: 'select', options: CONDITIONS.map((c) => ({ value: c, label: c })) },
    { key: 'serial', label: 'Serial number', optional: true },
    { key: 'costMinor', label: 'Cost (₹)', type: 'money', optional: true },
    { key: 'purchaseDate', label: 'Purchase date', type: 'date', optional: true },
    { key: 'warrantyExpiry', label: 'Warranty expiry', type: 'date', optional: true },
    { key: 'note', label: 'Notes', type: 'textarea', optional: true },
  ];
  const addAsset = () => ask({
    title: 'Add asset', fields: [...assetFormFields(), { key: 'employeeId', label: 'Give to (optional)', type: 'select', optional: true, options: people.map((p) => ({ value: p.uid, label: p.name })) }],
    values: { condition: 'Good' }, submitLabel: 'Add asset',
    onSubmit: async (v) => {
      const cost = toMinor(v.costMinor || '');
      if (cost === null) throw new Error('Enter the cost as a number, e.g. 65000 or 65000.50.');
      const code = v.code.trim() || nextCode();
      const { employeeId, ...rest } = v;
      const cmds: Command[] = [];
      // Import path adds and assigns in one atomic step.
      cmds.push({ action: 'asset-import', rows: [{ ...rest, code, costMinor: cost, category: catName(v.categoryId), employeeId: employeeId || '' }] });
      await runInDialog(cmds, `${v.name} added${employeeId ? ' and assigned' : ''}.`);
    },
  });
  const editAsset = (r: Row) => ask({
    title: 'Edit asset', subtitle: `${r.name} · ${r.code}`, fields: assetFormFields(),
    values: { name: r.name, code: r.code, categoryId: r.categoryId || '', condition: r.condition || 'Good', serial: r.serial || '', costMinor: r.costMinor ? String(r.costMinor / 100) : '', purchaseDate: r.purchaseDate || '', warrantyExpiry: r.warrantyExpiry || '', note: r.notes || '' },
    submitLabel: 'Save',
    onSubmit: async (v) => {
      const cost = toMinor(v.costMinor || '');
      if (cost === null) throw new Error('Enter the cost as a number, e.g. 65000 or 65000.50.');
      await runInDialog([editCommand(r, { ...v, code: v.code.trim() || r.code, costMinor: cost })], 'Saved.');
    },
  });

  /* ───────── inline cell changes ───────── */
  const saveText = (r: Row, key: 'name' | 'code') => {
    const value = draft.trim();
    setEditing(null);
    if (!value || value === r[key]) return;
    runQuiet([editCommand(r, { [key]: value })]);
  };
  const changeCategory = (r: Row, categoryId: string) => runQuiet([editCommand(r, { categoryId })]);
  const changeAssignee = (r: Row, employeeId: string) => {
    if (employeeId === (r.employeeId || '')) return;
    const who = people.find((p) => p.uid === employeeId)?.name;
    if (!employeeId) return returnAsset(r);
    if (r.employeeId) return runQuiet([{ action: 'reassign', id: r.id, employeeId }], `${r.name} moved to ${who}.`);
    runQuiet([{ action: 'assign', id: r.id, employeeId }], `${r.name} given to ${who}.`);
  };
  const returnAsset = (r: Row) => ask({
    title: 'Take back asset', subtitle: `${r.name} from ${r.employeeName}`,
    fields: [
      { key: 'condition', label: 'Condition now', type: 'select', options: CONDITIONS.map((c) => ({ value: c, label: c })), hint: 'Damaged or Unusable puts it In repair' },
      { key: 'note', label: 'Note', type: 'textarea', optional: true },
    ],
    values: { condition: r.condition || 'Good', note: r.returnReason || '' }, submitLabel: 'Take back',
    onSubmit: (v) => runInDialog([{ action: 'return', id: r.id, condition: v.condition, note: v.note.trim() || 'Returned' }], `${r.name} is back.`),
  });
  const statusChoices = (r: Row): { value: string; label: string }[] => {
    const s = r.status;
    const cur = { value: '', label: simpleLabel(s) };
    if (s === 'available') return [cur, { value: 'repair', label: 'In repair' }, { value: 'lost', label: 'Lost' }, { value: 'retired', label: 'Retired' }];
    if (s === 'assigned' || s === 'return_requested') return [cur, { value: 'lost', label: 'Lost' }];
    if (s === 'repair') return [cur, { value: 'fixed', label: 'Available (fixed)' }];
    if (s === 'inspection') return [cur, { value: 'fixed', label: 'Available (fixed)' }, { value: 'retired', label: 'Retired' }];
    if (s === 'lost') return [cur, { value: 'found', label: 'Found' }, { value: 'retired', label: 'Retired' }];
    return [cur];
  };
  const changeStatus = (r: Row, to: string) => {
    if (!to) return;
    const reason = (title: string, action: string, label: string, done: string) => ask({
      title, subtitle: `${r.name} · ${r.code}`, fields: [{ key: 'note', label, type: 'textarea' }], submitLabel: 'Confirm',
      onSubmit: (v) => runInDialog([{ action, id: r.id, note: v.note }], done),
    });
    if (to === 'repair') return reason('Send to repair', 'repair-open', "What's wrong?", `${r.name} is in repair.`);
    if (to === 'lost') return reason('Mark as lost', 'mark-lost', 'What happened?', `${r.name} marked lost.`);
    if (to === 'retired') return reason('Retire asset', 'retire', 'Why retire it?', `${r.name} retired.`);
    if (to === 'found') return ask({
      title: 'Asset found', subtitle: `${r.name} · ${r.code}`, fields: [{ key: 'note', label: 'Note', type: 'textarea', optional: true }], submitLabel: 'Mark found',
      onSubmit: (v) => runInDialog([{ action: 'found', id: r.id, note: v.note.trim() || 'Found' }], `${r.name} found.`),
    });
    if (to === 'fixed') return ask({
      title: 'Back in service', subtitle: `${r.name} · ${r.code}`,
      fields: [
        { key: 'condition', label: 'Condition now', type: 'select', options: ['New', 'Good', 'Fair'].map((c) => ({ value: c, label: c })) },
        ...(r.status === 'repair' ? [{ key: 'costMinor', label: 'Repair cost (₹)', type: 'money', optional: true } as Field] : []),
        { key: 'note', label: 'Note', type: 'textarea', optional: true },
      ],
      values: { condition: 'Good' }, submitLabel: 'Mark available',
      onSubmit: async (v) => {
        const note = v.note.trim() || 'Back in service';
        if (r.status === 'inspection') return runInDialog([{ action: 'inspect', id: r.id, condition: v.condition, note }], `${r.name} is available.`);
        const cost = toMinor(v.costMinor || '');
        if (cost === null) throw new Error('Enter the cost as a number.');
        const repairId = r.repairId || of('repair').find((x) => x.assetId === r.id && x.status === 'open')?.id;
        if (!repairId) throw new Error('Open repair not found for this asset.');
        await runInDialog([{ action: 'repair-close', id: repairId, condition: v.condition, costMinor: cost, note }], `${r.name} is available.`);
      },
    });
  };

  /* ───────── requests & charges ───────── */
  const approveRequest = (q: Row) => ask({
    title: 'Approve request', subtitle: `${q.employeeName} needs: ${q.name}`,
    fields: [
      ...(access.manage ? [{ key: 'assetId', label: 'Give this asset now (optional)', type: 'select', optional: true, options: availableAssets.map((a) => ({ value: a.id, label: `${a.name} · ${a.code}` })) } as Field] : []),
      { key: 'note', label: 'Note', type: 'textarea', optional: true },
    ],
    submitLabel: 'Approve',
    body: q.mode === 'replacement' && q.assetId ? <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-2 mb-3">Replacement for {assets.find((a) => a.id === q.assetId)?.name || 'their current asset'}: take the old one back before giving the new one.</p> : null,
    onSubmit: async (v) => {
      const cmds: Command[] = [{ action: 'request-approve', id: q.id, note: v.note.trim() || 'Approved' }];
      if (v.assetId) cmds.push({ action: 'assign', id: v.assetId, employeeId: q.employeeId, requestId: q.id });
      await runInDialog(cmds, v.assetId ? 'Approved and assigned.' : 'Approved.');
    },
  });
  const fulfilRequest = (q: Row) => ask({
    title: 'Give asset', subtitle: `${q.employeeName} · ${q.name}`,
    fields: [{ key: 'assetId', label: 'Asset', type: 'select', options: availableAssets.map((a) => ({ value: a.id, label: `${a.name} · ${a.code}` })) }],
    submitLabel: 'Assign',
    onSubmit: (v) => { if (!v.assetId) throw new Error('No available asset. Add one first.'); return runInDialog([{ action: 'assign', id: v.assetId, employeeId: q.employeeId, requestId: q.id }], 'Assigned.'); },
  });
  const rejectRequest = (q: Row) => ask({
    title: 'Reject request', subtitle: `${q.employeeName} · ${q.name}`, fields: [{ key: 'note', label: 'Reason', type: 'textarea' }], submitLabel: 'Reject',
    onSubmit: (v) => runInDialog([{ action: 'request-reject', id: q.id, note: v.note }], 'Rejected.'),
  });
  const proposeCharge = (r: Row) => ask({
    title: 'Charge employee', subtitle: `${r.name} · ${r.employeeName || r.lastEmployeeName || ''}`,
    fields: [
      { key: 'amount', label: 'Amount (₹)', type: 'money' },
      { key: 'mode', label: 'Collect through', type: 'select', options: [{ value: 'payroll', label: 'Salary deduction' }, { value: 'settlement', label: 'Final settlement' }, { value: 'external', label: 'Direct payment' }] },
      { key: 'note', label: 'Reason', type: 'textarea' },
    ],
    submitLabel: 'Send for approval',
    onSubmit: (v) => {
      const amountMinor = toMinor(v.amount || '');
      if (!amountMinor) throw new Error('Enter an amount above zero.');
      return runInDialog([{ action: 'recovery-add', assetId: r.id, amountMinor, mode: v.mode, note: v.note }], 'Charge sent for approval.');
    },
  });
  const chargeAction = (c: Row, action: string) => {
    if (action === 'recovery-approve' || action === 'recovery-reject') return ask({
      title: action === 'recovery-approve' ? 'Approve charge' : 'Reject charge', subtitle: `${c.employeeName} · ${money(c.amountMinor)} · ${c.name}`,
      fields: [{ key: 'note', label: 'Note', type: 'textarea', optional: action === 'recovery-approve' }], submitLabel: 'Confirm',
      onSubmit: (v) => runInDialog([{ action, id: c.id, note: v.note.trim() || 'Approved' }], 'Done.'),
    });
    return ask({
      title: action === 'recovery-record' ? 'Record collection' : 'Confirm collected', subtitle: `${c.employeeName} · ${money(c.amountMinor)}`,
      fields: [{ key: 'reference', label: action === 'recovery-record' ? 'Payment / payroll reference' : 'Reconciliation reference' }, { key: 'note', label: 'Note', type: 'textarea', optional: true }],
      submitLabel: 'Save',
      onSubmit: (v) => runInDialog([{ action, id: c.id, reference: v.reference, note: v.note.trim() || 'Recorded' }], 'Saved.'),
    });
  };
  const chargeButtons = (c: Row): [string, string][] => {
    if (!access.recover) return [];
    if (c.status === 'pending' && c.requestedBy !== uid && c.employeeId !== uid) return [['recovery-approve', 'Approve'], ['recovery-reject', 'Reject']];
    if (c.status === 'approved' && c.employeeId !== uid) return [['recovery-record', 'Record collection']];
    if (c.status === 'submitted' && c.employeeId !== uid) return [['recovery-confirm', 'Confirm collected']];
    return [];
  };
  const chargeStage = (c: Row) => (c.status === 'pending' ? 'Waiting approval' : c.status === 'approved' ? 'Approved · to collect' : c.status === 'submitted' ? 'Collected · to confirm' : reqLabels[c.status] || c.status);

  /* ───────── employee side ───────── */
  const newRequest = () => {
    const mine = assets.filter((a) => a.employeeId === uid && a.status === 'assigned');
    ask({
      title: 'Request an asset',
      fields: [
        { key: 'name', label: 'What do you need?', hint: 'e.g. Laptop, mouse, SIM card' },
        ...(mine.length ? [{ key: 'assetId', label: 'Replacing one you have? (optional)', type: 'select', optional: true, options: mine.map((a) => ({ value: a.id, label: `${a.name} · ${a.code}` })) } as Field] : []),
        { key: 'note', label: 'Why?', type: 'textarea' },
      ],
      submitLabel: 'Send request',
      onSubmit: (v) => runInDialog([{ action: 'request-add', name: v.name, mode: v.assetId ? 'replacement' : 'new', assetId: v.assetId || '', note: v.note }], 'Request sent.'),
    });
  };

  /* ───────── Excel ───────── */
  const exportRows = (list: Row[]) => [
    COLUMNS.map((c) => c.label).concat('Status', 'Receipt confirmed'),
    ...list.map((a) => [a.code, a.name, catName(a.categoryId), a.employeeName || '', a.condition || '', a.serial || '', a.purchaseDate || '', a.warrantyExpiry || '', a.costMinor ? a.costMinor / 100 : '', a.notes || '', simpleLabel(a.status), a.employeeId ? (a.acknowledgedAt ? 'Yes' : 'No') : '']),
  ];
  const downloadTemplate = () => downloadXlsx([COLUMNS.map((c) => c.label), ['LAP-001', 'Dell Latitude 5440', 'Laptop', people[0]?.name || '', 'Good', 'SN12345', '2025-04-01', '2028-03-31', 65000, '']], 'asset-import-template', 'Assets');

  const planImport = (table: string[][]): ImportPlan => {
    const [head, ...body] = table;
    if (!head) throw new Error('The file is empty.');
    const norm = (h: string) => h.toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    const at: Record<string, number> = {};
    for (const col of COLUMNS) { const i = head.findIndex((h) => col.aliases.includes(norm(h))); if (i >= 0) at[col.key] = i; }
    if (at.name === undefined) throw new Error('Could not find an "Asset name" column. Download the template to see the expected columns.');
    const problems: string[] = [];
    const taken = new Set(assets.map((a) => String(a.code).toLowerCase()));
    const takenSerial = new Set(assets.map((a) => String(a.serial || '').toLowerCase()).filter(Boolean));
    const byName = new Map<string, string[]>();
    for (const p of people) byName.set(p.name.toLowerCase(), [...(byName.get(p.name.toLowerCase()) || []), p.uid]);
    const out: Record<string, unknown>[] = [];
    const preview: Record<string, string>[] = [];
    let skipped = 0, assigned = 0;
    body.forEach((cells, i) => {
      const line = i + 2;
      const get = (k: string) => (at[k] === undefined ? '' : String(cells[at[k]] ?? '').trim());
      const name = get('name');
      if (!name) { skipped++; problems.push(`Row ${line}: no asset name, skipped.`); return; }
      let code = get('code');
      if (code && taken.has(code.toLowerCase())) { skipped++; problems.push(`Row ${line}: code ${code} already exists, skipped.`); return; }
      if (!code) code = nextCode(taken);
      taken.add(code.toLowerCase());
      const serial = get('serial');
      if (serial && takenSerial.has(serial.toLowerCase())) { skipped++; problems.push(`Row ${line}: serial ${serial} already exists, skipped.`); return; }
      if (serial) takenSerial.add(serial.toLowerCase());
      let condition = get('condition');
      condition = CONDITIONS.find((c) => c.toLowerCase() === condition.toLowerCase()) || (condition ? (problems.push(`Row ${line}: condition "${condition}" not recognised, set to Good.`), 'Good') : 'Good');
      const cost = toMinor(get('cost'));
      if (cost === null) problems.push(`Row ${line}: cost "${get('cost')}" not a number, left empty.`);
      const dates: Record<string, string> = {};
      for (const k of ['purchaseDate', 'warrantyExpiry']) {
        const d = toIsoDate(get(k));
        if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) { problems.push(`Row ${line}: date "${get(k)}" not understood, left empty.`); dates[k] = ''; } else dates[k] = d;
      }
      let employeeId = '';
      const who = get('assignee');
      if (who) {
        const hits = byName.get(who.toLowerCase()) || [];
        if (hits.length === 1 && !['Damaged', 'Unusable'].includes(condition)) { employeeId = hits[0]; assigned++; }
        else if (hits.length > 1) problems.push(`Row ${line}: more than one employee named "${who}", left unassigned.`);
        else if (hits.length === 1) problems.push(`Row ${line}: damaged asset can't be assigned, left unassigned.`);
        else problems.push(`Row ${line}: no active employee named "${who}", left unassigned.`);
      }
      out.push({ code, name, category: get('category'), serial, condition, costMinor: cost ?? 0, ...dates, note: get('note'), employeeId });
      if (preview.length < 8) preview.push({ code, name, category: get('category'), who: employeeId ? who : '' });
    });
    return { rows: out, problems, skipped, assigned, preview };
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    let plan: ImportPlan;
    try { plan = planImport(await readTable(file)); } catch (err: any) { setError(err.message || 'Could not read the file.'); return; }
    if (!plan.rows.length) { setError('No assets to import. ' + plan.problems.slice(0, 3).join(' ')); return; }
    ask({
      title: 'Import assets', subtitle: file.name, fields: [], submitLabel: `Import ${plan.rows.length} asset${plan.rows.length === 1 ? '' : 's'}`,
      body: (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2">
            <Chip tone="green">{plan.rows.length} to add</Chip>
            {plan.assigned > 0 && <Chip tone="violet">{plan.assigned} assigned to people</Chip>}
            {plan.skipped > 0 && <Chip tone="rose">{plan.skipped} skipped</Chip>}
          </div>
          <div className="rounded-xl border border-slate-100 divide-y divide-slate-100">
            {plan.preview.map((p) => <div key={p.code} className="flex justify-between gap-2 px-3 py-2"><span><b>{p.name}</b> <span className="text-slate-500">· {p.code}{p.category ? ' · ' + p.category : ''}</span></span><span className="text-slate-500">{p.who || 'Available'}</span></div>)}
            {plan.rows.length > plan.preview.length && <div className="px-3 py-2 text-slate-500">…and {plan.rows.length - plan.preview.length} more</div>}
          </div>
          {plan.problems.length > 0 && <div className="rounded-xl bg-amber-50 p-3 text-amber-800 max-h-40 overflow-auto"><b className="block mb-1">Check these</b>{plan.problems.slice(0, 50).map((p, i) => <div key={i} className="text-xs">{p}</div>)}{plan.problems.length > 50 && <div className="text-xs">…{plan.problems.length - 50} more</div>}</div>}
          <p className="text-xs text-slate-500">New categories in the file are created automatically.</p>
        </div>
      ),
      onSubmit: async () => {
        for (let i = 0; i < plan.rows.length; i += 500) await runInDialog([{ action: 'asset-import', rows: plan.rows.slice(i, i + 500) }]);
        setNotice(`Imported ${plan.rows.length} asset${plan.rows.length === 1 ? '' : 's'}.`);
      },
    });
  };

  /* ───────── table filtering ───────── */
  const counts = useMemo(() => Object.fromEntries(SIMPLE.map((s) => [s.key, assets.filter((a) => simple(a.status) === s.key).length])), [assets]);
  const filtered = assets
    .filter((a) => (!statusF || simple(a.status) === statusF) && (!catF || a.categoryId === catF))
    .filter((a) => !q || [a.name, a.code, a.serial, a.employeeName, catName(a.categoryId)].join(' ').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  const PAGE = 50;
  const p = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE)));

  /* ───────── render pieces ───────── */
  const requestsPanel = (
    <div className={panel + ' mb-4'}>
      <div className="flex items-center justify-between mb-3"><h2 className="font-bold text-lg">Requests</h2><button aria-label="Close requests" onClick={() => setOpenPanel(null)}><X size={18} /></button></div>
      {!openRequests.length && <p className="text-sm text-slate-500">No open requests.</p>}
      <div className="divide-y divide-slate-100">
        {openRequests.map((r) => (
          <div key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <b className="text-[#1C1733]">{r.employeeName}</b> <span className="text-slate-600">needs {r.name}</span>
              {r.mode === 'replacement' && <span className="ml-2 text-xs text-amber-700">replacement</span>}
              <div className="text-xs text-slate-500 break-words">{r.reason}</div>
            </div>
            <div className="flex items-center gap-2">
              <Chip tone={r.status === 'pending' ? 'amber' : 'green'}>{reqLabels[r.status]}</Chip>
              {r.status === 'pending' && access.approve && r.employeeId !== uid && <><button className={linkBtn} disabled={busy} onClick={() => approveRequest(r)}>Approve</button><button className={linkBtn} disabled={busy} onClick={() => rejectRequest(r)}>Reject</button></>}
              {r.status === 'approved' && access.manage && <button className={linkBtn} disabled={busy} onClick={() => fulfilRequest(r)}>Give asset</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
  const chargesPanel = (
    <div className={panel + ' mb-4'}>
      <div className="flex items-center justify-between mb-3"><h2 className="font-bold text-lg">Charges to employees</h2><button aria-label="Close charges" onClick={() => setOpenPanel(null)}><X size={18} /></button></div>
      {!openCharges.length && <p className="text-sm text-slate-500">No open charges. Use the ₹ button on an asset to charge for damage or loss.</p>}
      <div className="divide-y divide-slate-100">
        {openCharges.map((c) => (
          <div key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <b className="text-[#1C1733]">{c.employeeName}</b> <span className="text-slate-600">· {money(c.amountMinor)} · {c.name}</span>
              <div className="text-xs text-slate-500 break-words">{c.mode === 'payroll' ? 'Salary deduction' : c.mode === 'settlement' ? 'Final settlement' : 'Direct payment'} · {c.reason}</div>
            </div>
            <div className="flex items-center gap-2">
              <Chip tone={c.status === 'pending' ? 'amber' : 'violet'}>{chargeStage(c)}</Chip>
              {chargeButtons(c).map(([a, l]) => <button key={a} className={linkBtn} disabled={busy} onClick={() => chargeAction(c, a)}>{l}</button>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const assetsView = (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button className={`rounded-full px-3 py-1.5 text-sm font-semibold border ${!statusF ? 'bg-[#6A3DE8] text-white border-[#6A3DE8]' : 'bg-white border-slate-200 text-slate-700 hover:bg-violet-50'}`} onClick={() => { setStatusF(''); setPage(1); }}>All <span className="opacity-80">{assets.length}</span></button>
        {SIMPLE.map((s) => <button key={s.key} className={`rounded-full px-3 py-1.5 text-sm font-semibold border ${statusF === s.key ? 'bg-[#6A3DE8] text-white border-[#6A3DE8]' : 'bg-white border-slate-200 text-slate-700 hover:bg-violet-50'}`} onClick={() => { setStatusF(statusF === s.key ? '' : s.key); setPage(1); }}>{s.label} <span className="opacity-80">{counts[s.key] || 0}</span></button>)}
        <div className="flex-1" />
        {(access.approve || access.manage) && <button className={`${ghost} ${openRequests.some((r) => r.status === 'pending') ? 'border-amber-300 bg-amber-50' : ''}`} onClick={() => setOpenPanel(openPanel === 'requests' ? null : 'requests')}><ClipboardList size={16} /> Requests{openRequests.length ? <span className="rounded-full bg-amber-500 text-white text-xs px-2">{openRequests.length}</span> : null}</button>}
        {(access.recover || access.manage) && <button className={ghost} onClick={() => setOpenPanel(openPanel === 'charges' ? null : 'charges')}><IndianRupee size={16} /> Charges{openCharges.length ? <span className="rounded-full bg-violet-600 text-white text-xs px-2">{openCharges.length}</span> : null}</button>}
      </div>
      {openPanel === 'requests' && requestsPanel}
      {openPanel === 'charges' && chargesPanel}
      <div className={tbl.wrap}>
        <div className="flex flex-wrap gap-2 p-4 border-b border-slate-100">
          <label className="relative flex-1 min-w-48"><Search size={16} className="absolute left-3 top-3 text-slate-400" /><input className={input + ' pl-9'} placeholder="Search name, code, serial or person" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
          {categories.length > 0 && <select aria-label="Category" className="rounded-xl border border-slate-200 px-3 text-sm" value={catF} onChange={(e) => { setCatF(e.target.value); setPage(1); }}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        </div>
        <div className="overflow-x-auto">
          <table className={tbl.table}>
            <thead><tr className={tbl.headRow}>{['Code', 'Asset', 'Category', 'Assigned to', 'Status', ''].map((h) => <th key={h} className={tbl.th}>{h}</th>)}</tr></thead>
            <tbody className={tbl.body}>
              {filtered.slice((p - 1) * PAGE, p * PAGE).map((r) => {
                const retired = r.status === 'retired';
                const canEdit = access.manage && !retired;
                const canAssign = access.manage && ['available', 'assigned', 'return_requested'].includes(r.status);
                const textCell = (key: 'name' | 'code', cls: string) => editing?.id === r.id && editing.key === key
                  ? <input autoFocus className={cellInput} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => saveText(r, key)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }} />
                  : <button type="button" disabled={!canEdit || busy} title={canEdit ? 'Click to edit' : undefined} className={`text-left w-full rounded-lg px-1.5 py-1 ${canEdit ? 'hover:bg-violet-50 cursor-text' : 'cursor-default'} ${cls}`} onClick={() => { setEditing({ id: r.id, key }); setDraft(r[key]); }}>{r[key]}</button>;
                return (
                  <tr key={r.id} className={tbl.row + (retired ? ' opacity-60' : '')}>
                    <td className={tbl.td + ' whitespace-nowrap'}>{textCell('code', 'font-mono text-xs text-slate-600')}</td>
                    <td className={tbl.td}>{textCell('name', 'font-semibold text-[#1C1733]')}{(r.serial || r.condition !== 'Good') && <div className="px-1.5 text-xs text-slate-500">{[r.serial && 'SN ' + r.serial, r.condition !== 'Good' && r.condition].filter(Boolean).join(' · ')}</div>}</td>
                    <td className={tbl.td}><select aria-label="Category" className={cellSelect} disabled={!canEdit || busy} value={r.categoryId || ''} onChange={(e) => changeCategory(r, e.target.value)}><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
                    <td className={tbl.td}>
                      <select aria-label="Assigned to" className={cellSelect} disabled={!canAssign || busy} value={r.employeeId || ''} onChange={(e) => changeAssignee(r, e.target.value)}>
                        <option value="">{r.employeeId ? '— Take back —' : '—'}</option>
                        {r.employeeId && !people.some((x) => x.uid === r.employeeId) && <option value={r.employeeId}>{r.employeeName}</option>}
                        {people.map((x) => <option key={x.uid} value={x.uid}>{x.name}</option>)}
                      </select>
                      {r.employeeId && <div className="px-1.5 text-xs">{r.status === 'return_requested' ? <span className="text-amber-700">Wants to return{r.returnReason ? `: ${r.returnReason}` : ''}</span> : r.acknowledgedAt ? <span className="text-emerald-700 inline-flex items-center gap-1"><Check size={12} /> Receipt confirmed</span> : <span className="text-slate-400">Not confirmed yet</span>}</div>}
                    </td>
                    <td className={tbl.td}>
                      {access.manage && statusChoices(r).length > 1
                        ? <select aria-label="Status" className={cellSelect + ' font-semibold'} disabled={busy} value="" onChange={(e) => changeStatus(r, e.target.value)}>{statusChoices(r).map((o) => <option key={o.value || 'cur'} value={o.value}>{o.label}</option>)}</select>
                        : <Chip tone={simpleTone(r.status)}>{simpleLabel(r.status)}</Chip>}
                    </td>
                    <td className={tbl.td + ' whitespace-nowrap text-right'}>
                      {canEdit && <button aria-label={`Edit ${r.name}`} title="Edit details" className="p-1.5 rounded-lg text-slate-500 hover:bg-violet-50 hover:text-violet-700" onClick={() => editAsset(r)}><Pencil size={15} /></button>}
                      {access.manage && (r.employeeId || r.lastEmployeeId) && <button aria-label={`Charge for ${r.name}`} title="Charge employee for damage or loss" className="p-1.5 rounded-lg text-slate-500 hover:bg-violet-50 hover:text-violet-700" onClick={() => proposeCharge(r)}><IndianRupee size={15} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!filtered.length && (
            <div className="py-16 text-center text-slate-500">
              <Boxes className="mx-auto mb-3 text-violet-300" size={36} />
              <b className="text-slate-700">{assets.length ? 'No assets match' : 'No assets yet'}</b>
              {!assets.length && access.manage && <><p className="text-sm mt-1">Upload your existing asset Excel, or add one by one.</p><div className="flex justify-center gap-2 mt-4"><button className={primary} onClick={() => fileRef.current?.click()}><Upload size={16} /> Import Excel</button><button className={ghost} onClick={downloadTemplate}><FileSpreadsheet size={16} /> Get template</button></div></>}
            </div>
          )}
        </div>
        {filtered.length > PAGE && <Pagination page={p} pageSize={PAGE} total={filtered.length} onPage={setPage} noun="assets" />}
      </div>
    </>
  );

  const categoriesView = (
    <div className={panel}>
      <div className="flex items-center justify-between mb-4">
        <div><h2 className="font-bold text-lg">Categories</h2><p className="text-sm text-slate-500">Laptop, Phone, SIM card… Also created automatically when you import.</p></div>
        {access.manage && <button className={primary} onClick={() => ask({ title: 'New category', fields: [{ key: 'name', label: 'Name' }], submitLabel: 'Add', onSubmit: (v) => runInDialog([{ action: 'category-add', name: v.name }], 'Category added.') })}><Plus size={16} /> Category</button>}
      </div>
      {!categories.length && <p className="text-sm text-slate-500">No categories yet.</p>}
      <div className="divide-y divide-slate-100">
        {categories.map((c) => <div key={c.id} className="flex justify-between py-2.5 text-sm"><span className="font-semibold">{c.name}</span><button className="text-violet-700 text-xs font-semibold" onClick={() => { inventoryNav.setSection('assets'); setTimeout(() => setCatF(c.id), 0); }}>{assets.filter((a) => a.categoryId === c.id).length} assets</button></div>)}
      </div>
    </div>
  );

  const myAssets = assets.filter((a) => a.employeeId === uid);
  const myRequests = requests.filter((r) => r.employeeId === uid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
  const myCharges = charges.filter((c) => c.employeeId === uid && c.status !== 'rejected');
  const mineView = (
    <div className="space-y-4">
      <div className={panel}>
        <h2 className="font-bold text-lg mb-3">With me</h2>
        {!myAssets.length && <p className="text-sm text-slate-500">No company assets assigned to you.</p>}
        <div className="divide-y divide-slate-100">
          {myAssets.map((a) => (
            <div key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div><b className="text-[#1C1733]">{a.name}</b> <span className="text-xs text-slate-500">· {a.code}{a.condition ? ' · ' + a.condition : ''}</span>
                <div className="text-xs">{a.status === 'return_requested' ? <span className="text-amber-700">Return requested</span> : a.acknowledgedAt ? <span className="text-emerald-700">You confirmed receipt</span> : <span className="text-amber-700">Please confirm you received this</span>}</div></div>
              <div className="flex gap-2">
                {!a.acknowledgedAt && ['assigned', 'return_requested'].includes(a.status) && <button className={primary + ' !py-1.5'} disabled={busy} onClick={() => runQuiet([{ action: 'acknowledge', id: a.id }], 'Thanks, receipt confirmed.')}><Check size={15} /> I received it</button>}
                {a.status === 'assigned' && <button className={linkBtn} disabled={busy} onClick={() => ask({ title: 'Return asset', subtitle: a.name, fields: [{ key: 'note', label: 'Why are you returning it?', type: 'textarea' }], submitLabel: 'Ask to return', onSubmit: (v) => runInDialog([{ action: 'return-request', id: a.id, note: v.note }], 'HR has been asked to take it back.') })}>Return</button>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className={panel}>
        <div className="flex items-center justify-between mb-3"><h2 className="font-bold text-lg">My requests</h2><button className={ghost} onClick={newRequest}><Plus size={16} /> Request asset</button></div>
        {!myRequests.length && <p className="text-sm text-slate-500">Nothing requested yet.</p>}
        <div className="divide-y divide-slate-100">
          {myRequests.map((r) => <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-sm"><span><b>{r.name}</b> <span className="text-xs text-slate-500">· {new Date(r.createdAt).toLocaleDateString()}{r.decisionNote && r.status === 'rejected' ? ' · ' + r.decisionNote : ''}</span></span><span className="flex items-center gap-2"><Chip tone={r.status === 'pending' ? 'amber' : r.status === 'rejected' ? 'rose' : r.status === 'cancelled' ? 'slate' : 'green'}>{reqLabels[r.status] || r.status}</Chip>{['pending', 'approved'].includes(r.status) && <button className="text-xs text-slate-500 hover:text-rose-600" disabled={busy} onClick={() => runQuiet([{ action: 'request-cancel', id: r.id }], 'Request cancelled.')}>Cancel</button>}</span></div>)}
        </div>
      </div>
      {myCharges.length > 0 && <div className={panel}><h2 className="font-bold text-lg mb-3">Charges</h2>{myCharges.map((c) => <div key={c.id} className="py-2 flex justify-between text-sm border-b border-slate-100 last:border-0"><span>{c.name} · {money(c.amountMinor)}</span><Chip tone="amber">{chargeStage(c)}</Chip></div>)}</div>}
    </div>
  );

  const headerActions = section === 'assets' && access.manage ? (
    <>
      <button className={ghost} onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={16} /> Import</button>
      <button className={ghost} disabled={!filtered.length} onClick={() => downloadXlsx(exportRows(filtered), 'assets', 'Assets')}><Download size={16} /> Export</button>
      <button className={primary} onClick={addAsset} disabled={busy}><Plus size={16} /> Add asset</button>
    </>
  ) : section === 'assets' && access.view ? (
    <button className={ghost} disabled={!filtered.length} onClick={() => downloadXlsx(exportRows(filtered), 'assets', 'Assets')}><Download size={16} /> Export</button>
  ) : section === 'mine' ? <button className={primary} onClick={newRequest} disabled={busy}><Plus size={16} /> Request asset</button> : null;

  return (
    <div className="flex-1 min-w-0 overflow-y-auto bg-[#F8F7FC] px-4 sm:px-6 lg:px-8 py-6">
      <PageHeader icon={section === 'mine' ? Laptop : section === 'settings' ? Tags : info[2]} title={info[1]} subtitle={section === 'mine' ? 'Company assets with you' : 'Who has which company asset'} actions={<>{headerActions}<button className={ghost} aria-label="Refresh" title="Refresh" disabled={loading || busy} onClick={refresh}><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button></>} />
      <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={onFile} />
      {error && !dialog && <div role="alert" className="mb-4 rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700 flex justify-between gap-2"><span>{error}</span><button aria-label="Dismiss" onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && !error && !dialog && <div role="status" className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-800 flex justify-between gap-2"><span>{notice}</span><button aria-label="Dismiss" onClick={() => setNotice('')}><X size={16} /></button></div>}
      {!data && loading ? <div className={panel}>Loading assets…</div> : !data ? null : section === 'mine' ? mineView : section === 'settings' ? categoriesView : assetsView}
      {section === 'assets' && access.manage && assets.length > 0 && <p className="mt-3 text-xs text-slate-500">Tip: click a name or code to edit it, pick a person to hand over, pick "Take back" to return. <button className="text-violet-700 font-semibold" onClick={downloadTemplate}>Excel template</button></p>}

      {dialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 p-4" onClick={() => { if (!busy) setDialog(null); }}>
          <form role="dialog" aria-modal="true" aria-label={dialog.title} onSubmit={submitDialog} onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl w-full max-w-xl max-h-[90vh] overflow-auto shadow-2xl p-6">
            <div className="flex justify-between items-start mb-5">
              <div><h2 className="text-xl font-bold text-[#1C1733]">{dialog.title}</h2>{dialog.subtitle && <p className="text-sm text-slate-500">{dialog.subtitle}</p>}</div>
              <button type="button" aria-label="Close" disabled={busy} onClick={() => setDialog(null)}><X size={20} /></button>
            </div>
            {dialog.body}
            {dialog.fields.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-3">
                {dialog.fields.map((field) => {
                  const set = (v: string) => setDialog((d) => (d ? { ...d, values: { ...d.values, [field.key]: v } } : d));
                  const value = dialog.values[field.key] || '';
                  return (
                    <label key={field.key} className={field.type === 'textarea' || dialog.fields.length === 1 ? 'sm:col-span-2' : ''}>
                      <span className="block text-sm font-semibold text-slate-700 mb-1">{field.label}{!field.optional ? ' *' : ''}</span>
                      {field.type === 'select'
                        ? <select className={input} required={!field.optional} value={value} onChange={(e) => set(e.target.value)}>{field.optional && !field.options?.some((o) => o.value === '') && <option value="">None</option>}{field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                        : field.type === 'textarea'
                          ? <textarea className={input} rows={3} required={!field.optional} value={value} onChange={(e) => set(e.target.value)} />
                          : <input className={input} required={!field.optional} type={field.type === 'date' ? 'date' : 'text'} inputMode={field.type === 'money' ? 'decimal' : undefined} value={value} onChange={(e) => set(e.target.value)} />}
                      {field.hint && <span className="block text-xs text-slate-500 mt-1">{field.hint}</span>}
                    </label>
                  );
                })}
              </div>
            )}
            {dialogError && <div role="alert" className="text-sm text-rose-700 bg-rose-50 rounded-lg p-3 mt-3">{dialogError}</div>}
            <div className="flex justify-end gap-2 mt-6">
              <button type="button" className={ghost} disabled={busy} onClick={() => setDialog(null)}>Cancel</button>
              <button className={primary} disabled={busy} type="submit">{busy ? 'Saving…' : dialog.submitLabel || 'Confirm'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
