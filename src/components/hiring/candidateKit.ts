/** Small shared pieces for the candidate screens: email templates, rejection reasons, file uploads. */

export interface EmailTemplate { key: string; label: string; subject: string; body: string }

export const EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    key: 'reject', label: 'Not moving forward',
    subject: 'Your application for {{role}} at {{company}}',
    body: 'Hi {{first_name}},\n\nThank you for applying for the {{role}} role and for the time you gave us.\n\nAfter careful review, we have decided not to move forward with your application this time. We will keep your details on file and may reach out if a better match opens up.\n\nWe wish you the very best.\n\nRegards,\n{{company}} Hiring Team',
  },
  {
    key: 'received', label: 'Application received',
    subject: 'We received your application for {{role}}',
    body: 'Hi {{first_name}},\n\nThank you for applying for {{role}} at {{company}}. Our team is reviewing your profile and will get back to you within a few days.\n\nRegards,\n{{company}} Hiring Team',
  },
  {
    key: 'shortlisted', label: 'Shortlisted',
    subject: 'Next steps for {{role}} at {{company}}',
    body: 'Hi {{first_name}},\n\nGood news: you have been shortlisted for {{role}}. We will be in touch shortly to set up the next round.\n\nRegards,\n{{company}} Hiring Team',
  },
  {
    key: 'nudge', label: 'Reminder to reply',
    subject: 'Following up on {{role}}',
    body: 'Hi {{first_name}},\n\nJust following up on our last message about {{role}}. Please reply when you get a moment so we can keep things moving.\n\nRegards,\n{{company}} Hiring Team',
  },
  {
    key: 'hold', label: 'On hold',
    subject: 'Update on your application for {{role}}',
    body: 'Hi {{first_name}},\n\nThank you for your patience. The {{role}} role is on hold for a short while. We will update you as soon as we know more.\n\nRegards,\n{{company}} Hiring Team',
  },
];

/** Why a candidate was rejected. Kept on the timeline and used for reports. */
export const REJECT_REASONS = [
  'Skills do not match',
  'Not enough experience',
  'Salary expectation too high',
  'Notice period too long',
  'Did not clear screening',
  'Did not clear the test',
  'Did not clear the interview',
  'Candidate withdrew',
  'No response from candidate',
  'Position filled or closed',
  'Other',
];

/** Reads a resume file for upload ({ name, data: base64 }). Checks type and size first. */
export async function fileToUpload(file: File): Promise<{ name: string; data: string }> {
  if (!/\.(pdf|docx)$/i.test(file.name)) throw new Error('The resume must be a PDF or Word (.docx) file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('The resume must be 5 MB or smaller.');
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { name: file.name, data: btoa(bin) };
}
