import { jsPDF } from 'jspdf';

/** The goal (KPI) sheet as a PDF: document number, template version, targets, approval and acknowledgement. */
export function downloadGoalSheet(plan: any, name: string) {
  const pdf = new jsPDF();
  // The built-in PDF fonts only know Latin characters.
  const safe = (t: unknown) => String(t ?? '').replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
  let y = 18;
  const line = (text: string, size = 10, bold = false, gap = 5.5) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size);
    for (const row of pdf.splitTextToSize(safe(text), 180)) {
      if (y > 280) { pdf.addPage(); y = 18; }
      pdf.text(row, 15, y); y += gap;
    }
  };
  const date = (iso?: string) => (iso ? iso.slice(0, 10) : '-');
  line('Goal sheet (KRA / KPI)', 16, true, 8);
  line(`Document ${plan.docNo || plan.id} · template version ${plan.templateVersion || '-'}`);
  line(`${name} · ${plan.designation || '-'} · ${plan.department || '-'}`);
  line(`Manager: ${plan.managerName || '-'} · Effective from ${date(plan.effectiveFrom)}`);
  y += 3;
  for (const k of plan.kpis || []) {
    line(`${k.kpi}  (${k.weight}%)`, 11, true);
    line(`Area: ${k.kra || '-'} · Target: ${k.target || 'not set'} · Measured by: ${k.measure || '-'} · Checked ${String(k.frequency || 'MONTHLY').toLowerCase()}`);
    y += 1.5;
  }
  y += 3;
  line(`SOPs: ${(plan.sops || []).map((s: any) => `${s.title} v${s.versionNumber || '-'}`).join('; ') || 'none'}`);
  line(`Approved by: ${plan.approvedBy || '-'} ${date(plan.approvedAt)}`);
  line(`Acknowledged by employee: ${plan.ackAt ? date(plan.ackAt) : 'not yet'}`);
  pdf.save(`Goal sheet ${safe(name).replace(/[^A-Za-z0-9 ._-]/g, '')}.pdf`);
}
