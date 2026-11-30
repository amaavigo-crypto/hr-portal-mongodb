/** The Express wiring for /api/onboarding/* on our own server (Vercel uses api/onboarding/[action].ts instead). */
import express from 'express';
import { routeOnboarding } from './onboarding.js';

export function registerOnboardingRoutes(app: express.Express): void {
  const handle = async (action: string, req: express.Request, res: express.Response) => {
    try {
      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
      const origin = req.headers.host ? `${proto}://${req.headers.host}` : undefined;
      const isRaw = Buffer.isBuffer(req.body);
      const { status, json, file } = await routeOnboarding({
        method: req.method,
        action,
        query: req.query as Record<string, any>,
        body: isRaw ? {} : req.body,
        headers: req.headers as Record<string, any>,
        origin,
        raw: isRaw ? (req.body as Buffer) : undefined,
      });
      if (file) {
        res.setHeader('Content-Type', file.mime);
        res.setHeader('Content-Disposition', `inline; filename="${file.name.replace(/[^\w.\- ]/g, '_')}"`);
        return res.status(status).send(file.data);
      }
      res.status(status).json(json);
    } catch (err: any) {
      console.error('Error in /api/onboarding:', err);
      res.status(500).json({ success: false, error: err?.message || 'Onboarding request failed' });
    }
  };
  // This address has no `:action` part, so the action has to be named here.
  app.put('/api/onboarding/upload', express.raw({ type: () => true, limit: '6mb' }), (req, res) => handle('upload', req, res));
  app.all('/api/onboarding/:action', (req, res) => handle(String(req.params.action), req, res));
}
