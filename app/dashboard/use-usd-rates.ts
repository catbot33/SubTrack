import { useEffect, useState } from 'react';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { parseSavedAmount } from './insights';

/** Dollar rates for the currencies the saved subscriptions use. */
export function useUsdRates(saved: SavedSubscription[]) {
  const [usdRates, setUsdRates] = useState<Record<string, number>>({ USD: 1 });
  const [ratesLoading, setRatesLoading] = useState(false);
  const [ratesUnavailable, setRatesUnavailable] = useState(false);

  const savedCurrencyKey = [...new Set(saved.map((item) => parseSavedAmount(item.amount)?.currency).filter((currency): currency is string => Boolean(currency && currency !== 'USD')))].sort().join(',');
  useEffect(() => {
    if (!savedCurrencyKey) {
      setUsdRates({ USD: 1 });
      setRatesLoading(false);
      setRatesUnavailable(false);
      return;
    }
    const controller = new AbortController();
    setRatesLoading(true);
    setRatesUnavailable(false);
    void fetch(`/api/exchange-rates?currencies=${encodeURIComponent(savedCurrencyKey)}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as { rates?: Record<string, number>; error?: string };
        if (!response.ok || !data.rates) throw new Error(data.error || 'Dollar conversion rates are unavailable.');
        setUsdRates({ USD: 1, ...data.rates });
      })
      .catch((cause) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setRatesUnavailable(true);
      })
      .finally(() => { if (!controller.signal.aborted) setRatesLoading(false); });
    return () => controller.abort();
  }, [savedCurrencyKey]);

  return { usdRates, ratesUnavailable, totalsPending: ratesLoading && Boolean(savedCurrencyKey) };
}
