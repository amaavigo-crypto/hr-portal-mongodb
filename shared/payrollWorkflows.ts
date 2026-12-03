/** Native payroll automations run through the same authorized actions as the portal. */
export const PAYROLL_WORKFLOWS = [
  { id: 'PAY-WF-001', name: 'Company and payroll policy sync', action: 'governance', method: 'GET' },
  { id: 'PAY-WF-002', name: 'Employee payroll activation', action: 'governance', method: 'GET' },
  { id: 'PAY-WF-003', name: 'Salary structure assignment', action: 'apply-revisions', method: 'POST' },
  { id: 'PAY-WF-004', name: 'Payroll calendar controller', action: 'calendar', method: 'GET' },
  { id: 'PAY-WF-005', name: 'Attendance and leave input sync', action: 'inputs', method: 'GET' },
  { id: 'PAY-WF-006', name: 'Variable earning collection', action: 'adjustments', method: 'GET' },
  { id: 'PAY-WF-007', name: 'Deduction and recovery sync', action: 'loans', method: 'GET' },
  { id: 'PAY-WF-008', name: 'Statutory profile validation', action: 'governance', method: 'GET' },
  { id: 'PAY-WF-009', name: 'Payroll calculation orchestrator', action: 'calculate', method: 'POST' },
  { id: 'PAY-WF-010', name: 'Payroll exception validation', action: 'governance', method: 'GET' },
  { id: 'PAY-WF-011', name: 'Payroll approval engine', action: 'approval-state', method: 'GET' },
  { id: 'PAY-WF-012', name: 'Bank payment preparation', action: 'payment-create', method: 'POST' },
  { id: 'PAY-WF-013', name: 'Payment reconciliation', action: 'payment-import', method: 'POST' },
  { id: 'PAY-WF-014', name: 'Payslip release check', action: 'my-payslips', method: 'GET' },
  { id: 'PAY-WF-015', name: 'Accounting journal sync', action: 'accounting-prepare', method: 'POST' },
  { id: 'PAY-WF-016', name: 'Salary revision and arrears', action: 'historical-propose', method: 'POST' },
  { id: 'PAY-WF-017', name: 'Full-and-final settlement', action: 'save-settlement', method: 'POST' },
  { id: 'PAY-WF-018', name: 'Statutory register and remittance work', action: 'statutory-dues', method: 'GET' },
  { id: 'PAY-WF-019', name: 'Payroll management summary', action: 'analytics', method: 'GET' },
  { id: 'PAY-WF-020', name: 'Payroll exception handler', action: 'governance-exception', method: 'POST' },
] as const;

export type PayrollWorkflow = (typeof PAYROLL_WORKFLOWS)[number];
