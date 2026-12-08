import { NextResponse } from 'next/server';
import {
  DisplayCurrency,
  FALLBACK_RATES_FROM_GBP,
  FxRatesPayload,
} from '@/lib/fxRates';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedPayload: FxRatesPayload | null = null;
let cachedExpiresAt = 0;

export async function GET() {
  const now = Date.now();
  if (cachedPayload && now < cachedExpiresAt) {
    return NextResponse.json(cachedPayload, {
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=21600',
      },
    });
  }

  try {
    const res = await fetch(
      'https://api.frankfurter.app/latest?from=GBP&to=EUR,TRY,USD',
      {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
        next: { revalidate: 21600 },
      }
    );

    if (res.ok) {
      const json = (await res.json()) as {
        date?: string;
        rates?: Partial<Record<DisplayCurrency, number>>;
      };

      const eur = Number(json.rates?.EUR);
      const tryRate = Number(json.rates?.TRY);
      const usd = Number(json.rates?.USD);

      if (
        Number.isFinite(eur) &&
        eur > 0 &&
        Number.isFinite(tryRate) &&
        tryRate > 0 &&
        Number.isFinite(usd) &&
        usd > 0
      ) {
        cachedPayload = {
          base: 'GBP',
          rates: {
            GBP: 1,
            EUR: eur,
            TRY: tryRate,
            USD: usd,
          },
          date: json.date || new Date().toISOString().slice(0, 10),
          source: 'ECB / Frankfurter',
          isFallback: false,
          cachedAt: new Date().toISOString(),
        };
        cachedExpiresAt = now + CACHE_TTL_MS;

        return NextResponse.json(cachedPayload, {
          headers: {
            'Cache-Control': 'public, max-age=3600, s-maxage=21600',
          },
        });
      }
    }
  } catch {
    // Fall through cleanly to deterministic ECB/Frankfurter reference fallback
  }

  const fallbackPayload: FxRatesPayload = {
    base: 'GBP',
    rates: { ...FALLBACK_RATES_FROM_GBP },
    date: new Date().toISOString().slice(0, 10),
    source: 'ECB / Frankfurter Reference Fallback',
    isFallback: true,
    cachedAt: new Date().toISOString(),
  };

  if (!cachedPayload) {
    cachedPayload = fallbackPayload;
    cachedExpiresAt = now + 15 * 60 * 1000;
  }

  return NextResponse.json(cachedPayload, {
    headers: {
      'Cache-Control': 'public, max-age=900, s-maxage=900',
    },
  });
}
