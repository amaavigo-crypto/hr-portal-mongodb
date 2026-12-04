/**
 * How uploaded files are served back.
 *
 * The type is decided from the file's extension, never from what the uploader claimed, so an uploaded HTML or SVG file
 * can not be made to run as a page on the app's own address. Only types a browser can show without running anything are
 * opened in place; everything else is sent as a download.
 *
 * A file link names one stored file. If that exact file is missing the answer is "not found": no other file is ever
 * offered in its place, because the signature only covers the name that was asked for.
 */
import fs from 'node:fs';
import path from 'node:path';

const INLINE: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
};

const ATTACHMENT: Record<string, string> = {
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function servingType(fileName: string): { contentType: string; inline: boolean } {
  const ext = path.extname(fileName).toLowerCase();
  if (Object.hasOwn(INLINE, ext)) return { contentType: INLINE[ext], inline: true };
  return { contentType: Object.hasOwn(ATTACHMENT, ext) ? ATTACHMENT[ext] : 'application/octet-stream', inline: false };
}

/** Headers every served file carries. */
export function fileHeaders(fileName: string): Record<string, string> {
  const { contentType, inline } = servingType(fileName);
  return {
    'Content-Type': contentType,
    'Content-Disposition': inline ? 'inline' : 'attachment',
    'X-Content-Type-Options': 'nosniff',
    // The link is a private capability: shared caches must not keep a copy.
    'Cache-Control': 'private, max-age=86400',
  };
}

/** The stored file with exactly this name, or null. The `.meta.json` notes beside uploads are never served. */
export function storedFile(dir: string, requested: string): string | null {
  const name = path.basename(requested);
  if (!name || name.endsWith('.meta.json')) return null;
  const full = path.join(dir, name);
  try { return fs.statSync(full).isFile() ? full : null; } catch { return null; }
}
