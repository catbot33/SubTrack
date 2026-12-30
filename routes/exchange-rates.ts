import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticateJWT } from '../Workers/Authentication-JWT.ts';

/** Currency rates for the spending totals. */
const router = Router();

const usdRateCache = new Map<string, { rate: number; expiresAt: number }>();

router.get('/api/exchange-rates', authenticateJWT, async (req: Request, res: Response) => {
  const currencies = String(req.query.currencies || '')
    .split(',')
    .map((currency) => currency.trim().toUpperCase())
    .filter((currency, index, all) => /^[A-Z]{3}$/.test(currency) && currency !== 'USD' && all.indexOf(currency) === index)
    .slice(0, 20);
  const rates: Record<string, number> = { USD: 1 };
  try {
    await Promise.all(currencies.map(async (currency) => {
      const cached = usdRateCache.get(currency);
      if (cached && cached.expiresAt > Date.now()) {
        rates[currency] = cached.rate;
        return;
      }
      const response = await fetch(`https://api.frankfurter.dev/v2/rate/${currency}/USD`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`No USD rate is available for ${currency}.`);
      const data = await response.json() as { rate?: number };
      if (!Number.isFinite(data.rate) || Number(data.rate) <= 0) throw new Error(`Invalid USD rate for ${currency}.`);
      rates[currency] = Number(data.rate);
      usdRateCache.set(currency, { rate: rates[currency], expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    }));
    res.set('Cache-Control', 'private, max-age=1800');
    res.json({ base: 'USD', rates });
  } catch {
    res.status(503).json({ error: 'Dollar conversion rates are temporarily unavailable.' });
  }
});

export default router;
