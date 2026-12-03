import express from 'express';
import path from 'path';
import fs from 'fs';
import 'dotenv/config';
import { governanceEngine } from './src/services/governance';
import { defaultStorageProvider } from './src/services/storage';
import { routeEmail } from './api/_lib/emailGate';
import { routeAssistant } from './api/_lib/assistantApi.js';
import { founderMetrics } from './api/_lib/founderApi.js';
import { routeTenant } from './api/_lib/tenantAdmin';
import { authErrorResponse, requireActiveTenant } from './api/_lib/authContext';
import { adminDb } from './api/_lib/firebaseAdmin';
import { signStorageToken, verifyStorageToken } from './api/_lib/storageToken';
import { fileHeaders, servingType, storedFile } from './api/_lib/storageFiles';
import { openLibraryFile, routeLibrary, uploadToLibrary } from './api/_lib/libraryApi';

// Permanent media & file upload directory on disk
const UPLOADS_DIR = path.join(process.cwd(), 'data', 'uploads');
try {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
} catch (dirErr) {
  console.warn('Notice: Could not create uploads directory at startup:', dirErr);
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Support up to 100MB payload for video and high-resolution document uploads
  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ extended: true, limit: '100mb' }));

  // ----------------------------------------------------
  // MULTI-TENANT AUTH GATE
  // Every /api route needs a verified Firebase ID token from an ACTIVE company, except the few
  // that are public by design (health, company signup, signed file URLs).
  // ----------------------------------------------------
  const PUBLIC_API = [
    /^\/api\/health$/,
    /^\/api\/tenant\/signup$/,
    /^\/api\/founder\/metrics$/, // the Founders Dashboard pulls this with its own key (founderApi.ts checks it)
    /^\/api\/storage\/(file|download)\//, // protected by an HMAC token in the URL (see storageToken.ts)
    /^\/api\/library\/file\//, // signed, expiring link; access is checked again on every use (libraryApi.ts)
  ];
  // These routers do their own, finer-grained authentication.
  const SELF_AUTH_API = [/^\/api\/tenant\//, /^\/api\/assistant\//, /^\/api\/library\//];

  app.use('/api', async (req, res, next) => {
    const p = req.originalUrl.split('?')[0];
    if (req.method === 'OPTIONS' || PUBLIC_API.some((re) => re.test(p)) || SELF_AUTH_API.some((re) => re.test(p))) {
      return next();
    }
    try {
      (req as any).auth = await requireActiveTenant(req.headers);
      next();
    } catch (err) {
      const known = authErrorResponse(err);
      if (known) return res.status(known.status).json(known.json);
      next(err);
    }
  });

  // Founders Dashboard feed: read-only counts, protected by FOUNDER_METRICS_KEY (not by a user login)
  app.get('/api/founder/metrics', async (req, res) => {
    try {
      const { status, json } = await founderMetrics(req.headers);
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).json(json);
    } catch (err: any) {
      console.error('[founder metrics] failed:', err?.message || err);
      res.status(500).json({ error: 'The metrics could not be built.' });
    }
  });

  // Company signup, approval, users, departments and roles
  app.all('/api/tenant/:action', async (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const origin = req.headers.host ? `${proto}://${req.headers.host}` : undefined;
    const { status, json } = await routeTenant({ method: req.method, action: req.params.action, body: req.body, headers: req.headers, origin });
    res.status(status).json(json);
  });

  // Health Check endpoints for Cloud Run container lifecycle & load balancers
  app.get(['/api/health', '/healthz', '/livez', '/readyz'], (req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Email from the browser: who may send what is decided in api/_lib/emailGate.ts (shared with api/email on Vercel).
  app.all('/api/email/:action', async (req, res) => {
    const { status, json } = await routeEmail({ method: req.method, action: req.params.action, body: req.body, headers: req.headers as Record<string, any> });
    res.status(status).json(json);
  });

  // Ask HR assistant (all roles; the router checks identity and company, tools run as the caller)
  app.all('/api/assistant/:action', async (req, res) => {
    try {
      const { status, json } = await routeAssistant({ method: req.method, action: req.params.action, query: req.query as Record<string, any>, body: req.body, headers: req.headers as Record<string, any> });
      res.status(status).json(json);
    } catch (err: any) {
      console.error('Error in /api/assistant:', err);
      res.status(500).json({ success: false, error: err?.message || 'Ask HR request failed' });
    }
  });
  // File Library (folders, sharing, Trash). Rules and storage in api/_lib/libraryApi.ts.
  app.post('/api/library/upload', async (req, res) => {
    // The body is the file itself, sent as application/octet-stream so the JSON parsers above leave it unread.
    if (!req.is('application/octet-stream')) return res.status(415).json({ success: false, error: 'Send the file as application/octet-stream.' });
    const { status, json } = await uploadToLibrary({ headers: req.headers as Record<string, any>, query: req.query as Record<string, any>, body: req });
    res.status(status).json(json);
  });

  app.get('/api/library/file/:id', async (req, res) => {
    try {
      const file = await openLibraryFile(req.params.id, req.query as Record<string, any>);
      if (file.status !== 200) return res.status(file.status).json({ error: file.error });
      const headers = fileHeaders(file.name);
      if (req.query.download === '1') headers['Content-Disposition'] = 'attachment';
      headers['Content-Disposition'] += `; filename*=UTF-8''${encodeURIComponent(file.name)}`;
      headers['Cache-Control'] = 'private, no-store';
      // sendFile handles range requests, so video can be scrubbed.
      res.sendFile(path.basename(file.path), { root: path.dirname(file.path), headers, cacheControl: false }, (err) => {
        if (err && !res.headersSent) res.status(404).json({ error: 'File not found.' });
      });
    } catch (err: any) {
      console.error('[library] could not open a file:', err);
      res.status(500).json({ error: 'The file could not be opened.' });
    }
  });

  app.post('/api/library/:action', async (req, res) => {
    const { status, json } = await routeLibrary({ method: req.method, action: req.params.action, body: req.body, headers: req.headers as Record<string, any> });
    res.status(status).json(json);
  });

  // Storage Upload Endpoint (Handles Videos, PDFs, DOCXs & Large Media)
  app.post('/api/storage/upload', async (req, res) => {
    try {
      const { fileName = 'media_asset', mimeType = 'application/octet-stream', dataUrl, base64, documentId = 'doc', versionId } = req.body;

      let buffer: Buffer;
      if (dataUrl && typeof dataUrl === 'string') {
        if (dataUrl.includes('base64,')) {
          const base64Str = dataUrl.split('base64,')[1];
          buffer = Buffer.from(base64Str, 'base64');
        } else {
          buffer = Buffer.from(dataUrl, 'utf-8');
        }
      } else if (base64 && typeof base64 === 'string') {
        buffer = Buffer.from(base64, 'base64');
      } else {
        return res.status(400).json({ error: 'dataUrl or base64 payload is required' });
      }

      const safeDocId = (documentId || 'doc').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
      const ext = path.extname(safeFileName) || (mimeType.includes('video') ? '.mp4' : mimeType.includes('pdf') ? '.pdf' : mimeType.includes('wordprocessingml') ? '.docx' : '.bin');
      const fileId = `${safeDocId}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}${ext}`;
      const targetPath = path.join(UPLOADS_DIR, fileId);

      const uploader = (req as any).auth;

      // The type is taken from the extension; the caller's claim only picks an extension when the name has none.
      const storedType = servingType(fileId).contentType;

      // Write media binary to persistent disk storage
      fs.writeFileSync(targetPath, buffer);
      if (uploader?.companyId) {
        await adminDb().collection('storageUploads').doc(fileId.replace(/[^a-zA-Z0-9_-]/g, '_')).set({
          companyId: uploader.companyId, fileId, sizeBytes: buffer.length, uploadedAt: new Date().toISOString(),
        }).catch((e: any) => console.warn('[storage] could not note the upload size:', e?.message || e));
      }

      // Write metadata file
      const meta = {
        fileId,
        fileName: safeFileName,
        mimeType: storedType,
        sizeBytes: buffer.length,
        documentId,
        versionId,
        uploadedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(UPLOADS_DIR, `${fileId}.meta.json`), JSON.stringify(meta, null, 2));

      // Also register in memory storage provider
      defaultStorageProvider.storeFile(fileId, buffer.toString('binary'), {
        fileName: safeFileName,
        mimeType: storedType,
        sizeBytes: buffer.length,
      });

      res.status(201).json({
        success: true,
        fileId,
        fileUrl: `/api/storage/file/${fileId}?t=${signStorageToken(fileId)}`,
        fileName: safeFileName,
        mimeType: storedType,
        sizeBytes: buffer.length,
      });
    } catch (err: any) {
      console.error('[Server Storage] Upload error:', err);
      res.status(500).json({ error: err.message || 'Failed to upload media file' });
    }
  });

  // Media Streaming & Retrieval Endpoint (Supports HTML5 video range streaming). Rules in api/_lib/storageFiles.ts.
  app.get('/api/storage/file/:fileId', (req, res) => {
    try {
      const fileId = path.basename(req.params.fileId);
      if (!verifyStorageToken(fileId, req.query.t)) return res.status(403).json({ error: 'Invalid or missing file link.' });
      const filePath = storedFile(UPLOADS_DIR, fileId);
      if (!filePath) return res.status(404).json({ error: 'File not found.' });

      const fileSize = fs.statSync(filePath).size;
      const headers = fileHeaders(fileId);
      const range = req.headers.range;

      // Handle HTTP Range Requests (Critical for video scrubbing, playback & seek!)
      if (range) {
        const [from, to] = range.replace(/bytes=/, '').split('-');
        const start = parseInt(from, 10);
        const end = Math.min(to ? parseInt(to, 10) : fileSize - 1, fileSize - 1);
        if (!(start >= 0 && start <= end)) return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${fileSize}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': fileSize });
        fs.createReadStream(filePath).pipe(res);
      }
    } catch (err: any) {
      console.error('[Server Storage] File stream error:', err);
      res.status(500).json({ error: 'Error streaming requested file' });
    }
  });

  // Storage Download by fileId
  app.get('/api/storage/download/:fileId', (req, res) => {
    try {
      const fileId = path.basename(req.params.fileId);
      if (!verifyStorageToken(fileId, req.query.t)) return res.status(403).json({ error: 'Invalid or missing file link.' });
      const filePath = storedFile(UPLOADS_DIR, fileId);
      if (!filePath) return res.status(404).json({ error: 'File not found.' });

      let downloadName = fileId;
      try { downloadName = JSON.parse(fs.readFileSync(`${filePath}.meta.json`, 'utf8')).fileName || downloadName; } catch { /* no note: use the stored name */ }
      res.set('X-Content-Type-Options', 'nosniff');
      res.download(filePath, downloadName);
    } catch (err: any) {
      res.status(500).json({ error: 'Error downloading file' });
    }
  });

  // Catch unmatched API routes to ensure they never fall through to Vite SPA index.html
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: `API route ${req.method} ${req.originalUrl} not found` });
  });

  // Environment detection: Check if running from compiled production bundle
  const isCompiledServer = typeof __filename !== 'undefined' && __filename.includes('dist');
  const distPath = path.join(process.cwd(), 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const rootIndexPath = path.join(process.cwd(), 'index.html');

  if (isCompiledServer && fs.existsSync(distIndexPath)) {
    // Production compiled server mode: Serve static assets from dist
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (fs.existsSync(distIndexPath)) {
        res.sendFile(distIndexPath);
      } else if (fs.existsSync(rootIndexPath)) {
        res.sendFile(rootIndexPath);
      } else {
        res.status(200).send('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
      }
    });
  } else {
    // Development / Live Preview mode: Always mount Vite middleware
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.warn('Vite middleware initialization warning:', viteErr);
      if (fs.existsSync(distIndexPath)) {
        app.use(express.static(distPath));
        app.get('*', (_req, res) => res.sendFile(distIndexPath));
      } else if (fs.existsSync(rootIndexPath)) {
        app.use(express.static(process.cwd()));
        app.get('*', (_req, res) => res.sendFile(rootIndexPath));
      }
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`HR Document Governance Server running on http://0.0.0.0:${PORT} [mode: ${isCompiledServer ? 'production-bundle' : 'development-vite'}]`);

    // Automated Background Re-Review Checker (runs shortly after server boot)
    setTimeout(async () => {
      try {
        console.log('[Scheduler] Running initial automated policy re-review check...');
        const result = await governanceEngine.checkAndDispatchReReviewReminders();
        console.log(`[Scheduler] Initial re-review check completed: ${result.sentCount} reminder(s) dispatched across ${result.checkedDocs} documents.`);
      } catch (err) {
        console.warn('[Scheduler] Notice during initial re-review check:', err);
      }
    }, 4000);

    // Automated Daily Re-Review Heartbeat (runs every 24 hours)
    setInterval(async () => {
      try {
        console.log('[Scheduler] Daily automated policy re-review heartbeat executing...');
        const result = await governanceEngine.checkAndDispatchReReviewReminders();
        console.log(`[Scheduler] Daily check completed: ${result.sentCount} reminder(s) dispatched.`);
      } catch (err) {
        console.warn('[Scheduler] Daily re-review check error:', err);
      }
    }, 24 * 60 * 60 * 1000);

  });

  const handleShutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      console.log('HTTP server closed.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

process.on('unhandledRejection', (reason, promise) => {
  console.warn('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});