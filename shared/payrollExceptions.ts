export type PayrollExceptionOwner = 'HR' | 'FINANCE';
export type PayrollExceptionStatus = 'OPEN' | 'INVESTIGATING' | 'RESOLVED';

export interface PayrollException {
  id: string;
  month: string;
  summary: string;
  source?: string;
  owner: PayrollExceptionOwner;
  status: PayrollExceptionStatus;
  updatedAt: string;
  events: { at: string; status: PayrollExceptionStatus; note: string; actorUid: string }[];
}
