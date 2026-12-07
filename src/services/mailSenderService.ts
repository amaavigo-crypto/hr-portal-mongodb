import { apiJson } from './apiClient';

export interface MailSenderStatus {
  platform: { google: boolean; microsoft: boolean; smtp: boolean };
  kind: '' | 'google' | 'microsoft' | 'smtp';
  connected: boolean;
  needsReconnect: boolean;
  fromEmail: string;
  smtpHost: string;
  connectedAt: string;
  note: string;
  replyTo: string;
  canManage: boolean;
}
export interface SmtpInput { host: string; port: number; secure: boolean; user: string; pass: string; fromEmail: string }

/** How this company sends its email. One method per action in api/_lib/companyMailer.ts. */
export const mailSenderService = {
  status: () => apiJson<MailSenderStatus>('/api/email/mail-status'),
  connect: (provider: 'google' | 'microsoft') => apiJson<{ url: string }>('/api/email/mail-connect', { provider }),
  saveSmtp: (b: SmtpInput) => apiJson<MailSenderStatus>('/api/email/mail-smtp-save', b),
  saveReplyTo: (replyTo: string) => apiJson<MailSenderStatus>('/api/email/mail-reply-to-save', { replyTo }),
  disconnect: () => apiJson<MailSenderStatus>('/api/email/mail-disconnect', {}),
  /** Sends a test message to the signed-in admin's own address, through whatever is connected. */
  test: () => apiJson<{ success: boolean; provider: string; note?: string; sentTo: string }>('/api/email/test', {}),
};
