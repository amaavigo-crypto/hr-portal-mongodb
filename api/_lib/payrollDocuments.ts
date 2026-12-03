import { calculateSha256 } from '../../shared/documentContentHash.js';
import { hasPerm } from '../../shared/permissions.js';
import { isIsoDate, istToday } from '../../shared/leaveEngine.js';
import { hasFeature } from './access.js';
import { db, nowIso } from './leaveCore.js';
import { actorName, fail, needManage, needView, ok, runPayrollTransaction, type Result, type Who } from './payrollKit.js';

const templates = [
  ['Payroll Policy & Procedure', 'Policy', 'Legal entity; approved work calendar; pay dates; approved compensation and statutory sources; exception and revision controls.'],
  ['Salary Structure & Compensation Component Master', 'Template', 'Component code; earning or deduction; effective period; taxable, PF and ESI wage treatment; authorization reference.'],
  ['Employee Payroll Information Form', 'Form', 'Employee reference; verified joining date; salary and bank verification status; registration evidence; reviewer.'],
  ['Salary Revision & Approval Form', 'Form', 'Employee reference; current and proposed salary structure references; effective date; original-rule replay where applicable; independent reviewer.'],
  ['Monthly Payroll Input Register', 'Template', 'Payroll period; source systems; attendance, leave, variable earnings and recoveries; reconciliation and freeze evidence.'],
  ['Attendance & LOP Reconciliation Register', 'Template', 'Employee reference; scheduled and payable days; dated leave and attendance exceptions; correction evidence; HR reviewer.'],
  ['Variable Earnings & Deduction Approval Register', 'Template', 'Source transaction reference; employee reference; classification; period; calculation and legal basis; approvals.'],
  ['Payroll Calculation & Validation Checklist', 'Checklist', 'Effective policy hash; calculation version; headcount, gross, statutory liabilities, deductions and net reconciliation; blocker disposition.'],
  ['Payroll Approval Register', 'Template', 'Legal employer; period; frozen input and run fingerprints; HR, Finance and signatory approval timestamps.'],
  ['Bank Payment & Reconciliation Register', 'Template', 'Masked account reference; payment batch ID; bank status; paid totals; discrepancies, reversals and reviewer.'],
  ['Payslip Template', 'Template', 'Legal employer and wage period; employee reference; earnings, deductions, employer contributions where needed, net pay, secure delivery.'],
  ['Statutory Compliance Register', 'Template', 'Authority, wage period and return period; liability, deposit and return references; reconciliation; relevant filing and reviewer.'],
  ['Full-and-Final Settlement Statement', 'Template', 'Employee reference and last working day; unpaid salary, encashment, approved recoveries, statutory treatment and reconciliation.'],
  ['Payroll Exception & Correction Register', 'Template', 'Exception type, owner and severity; source version and period; effects, evidence and closure review.'],
  ['Payroll SOP & Access Control Matrix', 'SOP', 'Role, permitted action and approvals; least-privilege access; segregation of duties; access review, retention and incident escalation.'],
].map(([title, category, fields], index) => ({ code: `HR-PAY-DOC-${String(index + 1).padStart(3, '0')}`, title, category, fields }));

export async function routePayrollDocuments(action: string, method: string, who: Who, body: any): Promise<Result | undefined> {
  if (action !== 'payroll-documents') return;
  needView(who);
  if (!(await hasFeature(who.cid, 'documents'))) return fail(403, 'Document Governance is required for payroll templates.');
  const canCreate = who.canManage && (who.ctx.isCompanyAdmin || hasPerm(who.ctx.perms, 'doc.create'));
  const documents = db().collection('documents');
  const versions = db().collection('versions');
  if (method === 'GET') {
    const list = await documents.where('companyId', '==', who.cid).get();
    const byCode = new Map(list.docs.map((doc) => [doc.get('documentId'), doc]));
    return ok({ canCreate, templates: templates.map(({ code, title, category }) => {
      const doc = byCode.get(code);
      return { code, title, category, status: doc?.get('currentStatus') || '', version: doc?.get('currentPublishedVersionNumber') || '' };
    }) });
  }
  if (method !== 'POST') return fail(405, 'Method not allowed.');
  needManage(who);
  if (!canCreate) return fail(403, 'Document creation permission is required.');
  const effective = body?.effective;
  const reviewDue = body?.reviewDue;
  if (!isIsoDate(effective) || !isIsoDate(reviewDue) || effective < istToday() || reviewDue < effective) {
    return fail(400, 'Set a current or future effective date and a review date on or after it.');
  }
  const owner = await actorName(who);
  const company = (await db().collection('companies').doc(who.cid).get()).get('name') || '';
  // Preserve any existing native document with the specified payroll code.
  const list = await documents.where('companyId', '==', who.cid).get();
  const existing = new Set(list.docs.map((doc) => doc.get('documentId')));
  const now = nowIso();
  return runPayrollTransaction(async (tx) => {
    const toCreate = templates.filter((template) => !existing.has(template.code));
    const candidates = await Promise.all(toCreate.map(async (template) => {
      const id = `${who.cid}__${template.code}`;
      const master = documents.doc(id);
      const version = versions.doc(`${id}__1_0`);
      const [current, initial] = await Promise.all([tx.get(master), tx.get(version)]);
      return { template, master, version, exists: current.exists || initial.exists };
    }));
    let created = 0;
    for (const { template, master, version, exists } of candidates) {
      if (exists) continue;
      const metadata = { companyId: who.cid, documentId: template.code, createdAt: now, createdById: who.ctx.uid, createdByName: owner };
      const rawContent = [
        `# ${template.title}`, '',
        '## Information to record', template.fields, '',
        '## Review and records', 'Complete this template using approved company procedures. Keep completed payroll records in restricted payroll storage and retain references in the monthly approval evidence.',
      ].join('\n');
      const fileName = `${template.code}.md`;
      const storagePath = `/HR Documents/${template.category}/${template.code}/v1.0/`;
      tx.set(master, {
        ...metadata, id: master.id, companyName: company, title: template.title, category: template.category,
        processOwnerId: who.ctx.uid, processOwnerName: owner, documentOwnerId: who.ctx.uid, documentOwnerName: owner,
        confidentiality: 'Internal Company', acknowledgementRequired: false, currentStatus: 'IN_REVIEW', active: true,
        description: 'Blank payroll governance template', updatedAt: now, departmentId: '', departmentName: 'Payroll',
      });
      tx.set(version, {
        ...metadata, id: version.id, documentMasterId: master.id, documentTitle: template.title, versionNumber: '1.0',
        versionType: 'INITIAL', status: 'IN_REVIEW', effectiveFrom: effective, reviewDueDate: reviewDue,
        fileName, mimeType: 'text/markdown', rawContent, fileSize: Buffer.byteLength(rawContent),
        storagePath, storageKey: storagePath + fileName, fileUrl: `data:text/markdown;base64,${Buffer.from(rawContent).toString('base64')}`,
        contentHash: calculateSha256(rawContent),
        changeSummary: 'Initial payroll governance template', locked: false,
      });
      tx.set(db().collection('auditLogs').doc(`${master.id}__initial-review`), {
        companyId: who.cid, performedById: who.ctx.uid, performedByName: owner, performedAt: now,
        action: 'SUBMITTED_FOR_REVIEW', documentMasterId: master.id, documentId: template.code,
        documentVersionId: version.id, versionNumber: '1.0', reason: 'Payroll governance template submitted for review',
      });
      created++;
    }
    return ok({ created });
  });
}
