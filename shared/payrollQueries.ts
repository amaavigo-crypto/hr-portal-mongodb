export interface PayrollQueryMessage {
  author: 'EMPLOYEE' | 'PAYROLL';
  text: string;
  at: string;
}

export interface PayrollQuery {
  id: string;
  employeeName: string;
  month: string;
  subject: string;
  status: 'OPEN' | 'RESOLVED';
  messages: PayrollQueryMessage[];
  updatedAt: string;
}
