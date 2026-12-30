import type { NextFunction, Request, Response } from 'express';

const protectedPaths = ['/api/subscriptions', '/api/extraction', '/api/review-candidates', '/api/exchange-rates', '/api/reminders', '/api/connections'];

/** Browser requests to account data must originate from this app, despite legacy CORS settings. */
function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get('Origin');
  let crossOrigin = req.get('Sec-Fetch-Site') === 'cross-site';
  if (origin) {
    try { crossOrigin ||= new URL(origin).host !== req.get('Host'); }
    catch { crossOrigin = true; }
  }
  if (crossOrigin) { res.status(403).json({ error: 'Open SubTrack directly to continue.' }); return; }
  next();
}

export { protectedPaths, requireSameOrigin };
