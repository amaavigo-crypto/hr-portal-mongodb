/**
 * Resume files uploaded on a company's public careers page. They are kept in the database (collection resumeFiles, in
 * parts small enough for one record) rather than on one server's disk, and are opened with a signed link that cannot be
 * guessed. Only the signed link for a file opens that file.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { adminDb } from './firebaseAdmin.js';
import { signStorageToken } from './storageToken.js';

const PART_CHARS = 700_000;
const PATH = '/api/recruitment/careers-resume-file';

export interface StoredResume { buf: Buffer; name: string; mime: string; companyId: string }

export async function saveResumeFile(companyId: string, applicationId: string, name: string, mime: string, buf: Buffer): Promise<string> {
  const fileId = randomBytes(16).toString('hex');
  const data = buf.toString('base64');
  const parts = Math.ceil(data.length / PART_CHARS);
  for (let i = 0; i < parts; i++) {
    await adminDb().collection('resumeFiles').doc(`${fileId}_${i}`).set({ companyId, applicationId, fileId, part: i, parts, name, mime, data: data.slice(i * PART_CHARS, (i + 1) * PART_CHARS), createdAt: new Date().toISOString() });
  }
  return `${PATH}?f=${fileId}&t=${signStorageToken(`resume:${fileId}`)}`;
}

export function validResumeToken(fileId: string, token: string): boolean {
  if (!/^[a-f0-9]{32}$/.test(fileId) || typeof token !== 'string') return false;
  const expected = Buffer.from(signStorageToken(`resume:${fileId}`));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function readResumeFile(fileId: string): Promise<StoredResume | null> {
  const ref = (i: number) => adminDb().collection('resumeFiles').doc(`${fileId}_${i}`);
  const first = await ref(0).get();
  if (!first.exists) return null;
  const head = first.data() as any;
  let data = String(head.data || '');
  for (let i = 1; i < Number(head.parts || 1); i++) {
    const s = await ref(i).get();
    if (!s.exists) return null;
    data += String(s.get('data') || '');
  }
  return { buf: Buffer.from(data, 'base64'), name: String(head.name || 'resume'), mime: String(head.mime || 'application/octet-stream'), companyId: String(head.companyId || '') };
}

/** The file behind a stored-resume link, or null when the link is not one of ours (or its signature is wrong). */
export async function loadStoredResume(url: string): Promise<StoredResume | null> {
  if (!String(url || '').startsWith(`${PATH}?`)) return null;
  const q = new URLSearchParams(url.slice(PATH.length + 1));
  const f = q.get('f') || '';
  return validResumeToken(f, q.get('t') || '') ? readResumeFile(f) : null;
}

export async function deleteResumeFiles(companyId: string, applicationId: string): Promise<void> {
  const snap = await adminDb().collection('resumeFiles').where('companyId', '==', companyId).where('applicationId', '==', applicationId).get();
  for (const d of snap.docs) await d.ref.delete();
}

/** What kind of resume file this is, checked from its bytes (PDF or .docx only). */
export function resumeKind(buf: Buffer, name: string): { mime: string; ext: string } | null {
  if (/\.pdf$/i.test(name) && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  // A .docx is a zip file that contains a word/ folder; its file names are readable without unpacking.
  if (/\.docx$/i.test(name) && buf[0] === 0x50 && buf[1] === 0x4b && buf.includes('word/')) return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' };
  return null;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * Checks an uploaded resume ({ name, data: base64 }). Returns an error to show, nothing when no file was sent,
 * or a `prepare` function for createApplication that stores the file and its text.
 */
export function uploadedResume(cid: string, upload: unknown): { error?: string; prepare?: (id: string) => Promise<{ resumeUrl: string }> } {
  const u = upload && typeof upload === 'object' ? (upload as any) : null;
  if (!u || !u.data) return {};
  const fileName = String(u.name || '').slice(0, 150).replace(/[^A-Za-z0-9._ -]/g, '_');
  const data = typeof u.data === 'string' ? u.data : '';
  if (!fileName || !data) return { error: 'Attach the resume as a PDF or Word (.docx) file.' };
  if (data.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4) return { error: 'The resume must be 5 MB or smaller.' };
  const buf = Buffer.from(data, 'base64');
  if (buf.length > MAX_UPLOAD_BYTES) return { error: 'The resume must be 5 MB or smaller.' };
  const kind = resumeKind(buf, fileName);
  if (!kind) return { error: 'The resume must be a real PDF or Word (.docx) file.' };
  return {
    prepare: async (id: string) => {
      const resumeUrl = await saveResumeFile(cid, id, fileName, kind.mime, buf);
      try {
        const { textFromResumeBuffer } = await import('./aiScoring.js');
        const { newId, putItem } = await import('./pipelineApi.js');
        const read = await textFromResumeBuffer(buf);
        if (read.text) await putItem({ id: newId(), companyId: cid, kind: 'resume', applicationId: id, text: read.text.slice(0, 20_000), facts: {}, extractedAt: new Date().toISOString() });
      } catch { /* the file is saved; reading it can happen later */ }
      return { resumeUrl };
    },
  };
}
