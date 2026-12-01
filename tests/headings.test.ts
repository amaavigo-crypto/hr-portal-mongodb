import assert from 'node:assert/strict';
import { titleHeading, titleHeadings } from '../shared/headings.ts';
import { esiFile, lwfSummary } from '../shared/statutoryFiles.ts';
import { auditCsv } from '../shared/auditTrail.ts';
import { normalizeApplicationInput } from '../api/_lib/recruitmentData.ts';

assert.deepEqual(titleHeadings(['Gross salary paid', 'Last working day', 'Tax for the year', 'Employee ID', 'annual CTC']),
  ['Gross Salary Paid', 'Last Working Day', 'Tax for the Year', 'Employee ID', 'Annual CTC']);
assert.equal(titleHeading('Loss of pay days'), 'Loss of Pay Days');
assert.equal(titleHeading('In / Out'), 'In / Out');
assert.equal(titleHeading('Check-in'), 'Check-In');
assert.equal(titleHeading('Income tax (TDS)'), 'Income Tax (TDS)');
assert.equal(titleHeading('Late by (min)'), 'Late by (Min)');
assert.equal(titleHeading('pf wage'), 'PF Wage');

assert.deepEqual(lwfSummary([]).header, ['State', 'Employees', 'Employee Share', 'Employer Share', 'Total']);
assert.ok(auditCsv([]).startsWith('"Time (IST)","Module","Action","Done By","Record","Details","IP Address","Browser"'));
// The ESI upload file keeps the portal's own headings.
assert.equal(esiFile([]).header[2], 'No of Days for which wages paid/payable during the month');
assert.equal(esiFile([]).header[5], 'Last Working Day(dd/mm/yyyy)');
// Application imports accept the new headings as well as the old ones.
const v = normalizeApplicationInput({ Name: 'asha rao', Email: 'a@x.com', Mobile: '9876543210', Designation: 'Analyst', 'Resume URL': 'https://x.com/cv.pdf' }).value!;
assert.equal(v.resumeUrl, 'https://x.com/cv.pdf');
assert.equal(v.email, 'a@x.com');

console.log('headings: all checks passed');
process.exit(0);
