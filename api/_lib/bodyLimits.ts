/**
 * How much of a request body the server is willing to read.
 *
 * Reading a body costs memory, so a large one is read only for someone who is signed in:
 *   - the media upload, after the sign-in gate:      100mb
 *   - any other request with a valid sign-in token:   20mb
 *   - everyone else (public forms, device imports):    8mb
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { adminAuth } from './firebaseAdmin.js';

export const ANONYMOUS_LIMIT = '8mb';
export const SIGNED_IN_LIMIT = '20mb';
export const UPLOAD_LIMIT = '100mb';

async function validToken(authorization: string): Promise<boolean> {
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  try { await adminAuth().verifyIdToken(token); return true; } catch { return false; }
}

export async function bodyLimitFor(path: string, gated: boolean, authorization: string, verify = validToken): Promise<string> {
  if (gated && path === '/api/storage/upload') return UPLOAD_LIMIT;
  if (gated || (await verify(authorization))) return SIGNED_IN_LIMIT;
  return ANONYMOUS_LIMIT;
}

const parsers = new Map<string, ReturnType<typeof express.json>[]>();
function parsersFor(limit: string) {
  let found = parsers.get(limit);
  if (!found) parsers.set(limit, (found = [express.json({ limit }), express.urlencoded({ extended: true, limit })]));
  return found;
}

export function sizedBodyParser() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Express routes ignore case and a trailing slash, so the upload path is compared the same way.
      const path = req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '');
      const limit = await bodyLimitFor(path, !!(req as any).auth, String(req.headers.authorization || ''));
      const [json, form] = parsersFor(limit);
      json(req, res, (err?: unknown) => (err ? next(err) : form(req, res, next)));
    } catch (err) {
      next(err);
    }
  };
}
