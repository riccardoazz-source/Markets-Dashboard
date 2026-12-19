import { NextRequest, NextResponse } from 'next/server';
import { fetchYahooChart } from '@/lib/yahoo';
import { toMonthly, type MonthPoint } from '@/lib/regime';

// Monthly history of the regime drivers and of one representative per asset class,
// in one payload. The client does the classification and the statistics, so changing
// the horizon, the currency or a hand-set regime costs nothing.
//
// Edge, like every Yahoo route that works (see /api/sp500 for why). A curated ~25 assets
// rather than the whole Rotation universe: monthly bars are light, but each symbol is a
// request, and flooding Yahoo is what got this app throttled before. Fetched a few at a
// time, cached twelve hours per isolate — monthly data does not move intraday.

export const runtime = 'edge';

interface AssetDef { symbol: string; name: string; cls: string; ccy: 'USD' | 'EUR' }

const ASSETS: AssetDef[] = [
  { symbol: '^GSPC',     name: 'S&P 500',              cls: 'US equities',   ccy: 'USD' },
  { symbol: '^NDX',      name: 'Nasdaq 100',           cls: 'US equities',   ccy: 'USD' },
  { symbol: '^RUT',      name: 'Russell 2000',         cls: 'US equities',   ccy: 'USD' },
  { symbol: '^STOXX50E', name: 'Euro Stoxx 50',        cls: 'EU equities',   ccy: 'EUR' },
  { symbol: '^GDAXI',    name: 'DAX',                  cls: 'EU equities',   ccy: 'EUR' },
  { symbol: 'FTSEMIB.MI',name: 'FTSE MIB',             cls: 'EU equities',   ccy: 'EUR' },
  { symbol: 'EXV1.DE',   name: 'EU Banks (STOXX 600)', cls: 'EU sectors',    ccy: 'EUR' },
  { symbol: 'EWJ',       name: 'Japan (MSCI)',         cls: 'Intl equities', ccy: 'USD' },
  { symbol: 'EEM',       name: 'Emerging markets',     cls: 'Intl equities', ccy: 'USD' },
  { symbol: 'XLF',       name: 'US Financials',        cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLK',       name: 'US Technology',        cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLE',       name: 'US Energy',            cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLU',       name: 'US Utilities',         cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLV',       name: 'US Health Care',       cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLP',       name: 'US Staples',           cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLY',       name: 'US Discretionary',     cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'XLI',       name: 'US Industrials',       cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'VNQ',       name: 'US Real Estate',       cls: 'US sectors',    ccy: 'USD' },
  { symbol: 'TLT',       name: 'US Treasuries 20Y+',   cls: 'Bonds',         ccy: 'USD' },
  { symbol: 'IEF',       name: 'US Treasuries 7-10Y',  cls: 'Bonds',         ccy: 'USD' },
  { symbol: 'GC=F',      name: 'Gold',                 cls: 'Commodities',   ccy: 'USD' },
  { symbol: 'CL=F',      name: 'Crude oil (WTI)',      cls: 'Commodities',   ccy: 'USD' },
  { symbol: 'HG=F',      name: 'Copper',               cls: 'Commodities',   ccy: 'USD' },
  { symbol: 'BTC-USD',   name: 'Bitcoin',              cls: 'Crypto',        ccy: 'USD' },
];

// Drivers read from Yahoo; the policy rates and inflation come from this app's own
// macro endpoint, which already has FRED, DBnomics, the ECB and the fallbacks behind it.
const YAHOO_DRIVERS: Record<string, string> = { dxy: 'DX-Y.NYB', us10y: '^TNX', spx: '^GSPC' };
const MACRO_DRIVERS: Record<string, string> = { fed: 'DFEDTARU', ecb: 'ECBDFR', cpi: 'CPI_YOY' };
// Valuation inputs. The CAPE reaches back further than the drivers because a percentile
// is only as meaningful as the history it is taken against.
const MACRO_VALUATION: Record<string, { id: string; from: string }> = {
  reer:  { id: 'RBUSBIS',          from: '1990-01-01' },  // BIS real broad effective USD
  de10y: { id: 'IRLTLT01DEM156N',  from: '1990-01-01' },  // German 10Y (OECD, monthly)
  realY: { id: 'DFII10',           from: '1990-01-01' },  // US 10Y TIPS real yield, from 2003
  cape:  { id: 'SHILLER_CAPE',     from: '1950-01-01' },
};

let cache: { body: unknown; ts: number } | null = null;

async function inBatches<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < xs.length; i += n) out.push(...await Promise.all(xs.slice(i, i + n).map(f)));
  return out;
}

export async function GET(req: NextRequest) {
  if (cache && Date.now() - cache.ts < 43_200_000) return NextResponse.json(cache.body);

  const from = new Date(Date.UTC(1990, 0, 1));
  const to = new Date();
  const yahoo = async (sym: string): Promise<MonthPoint[]> => {
    try { return toMonthly(await fetchYahooChart(sym, from, to, '1mo')); } catch { return []; }
  };
  const macro = async (id: string, fromIso = '1990-01-01'): Promise<MonthPoint[]> => {
    try {
      const r = await fetch(`${req.nextUrl.origin}/api/macro?mode=history&id=${id}&from=${fromIso}`);
      const j = await r.json() as { date: string; close: number }[];
      return Array.isArray(j) ? toMonthly(j) : [];
    } catch { return []; }
  };

  const yahooIds = Object.keys(YAHOO_DRIVERS);
  const macroIds = Object.keys(MACRO_DRIVERS);
  const valIds = Object.keys(MACRO_VALUATION);
  const [yd, md, vd, eurusd, assets] = await Promise.all([
    inBatches(yahooIds, 3, id => yahoo(YAHOO_DRIVERS[id])),
    Promise.all(macroIds.map(id => macro(MACRO_DRIVERS[id]))),
    Promise.all(valIds.map(k => macro(MACRO_VALUATION[k].id, MACRO_VALUATION[k].from))),
    yahoo('EURUSD=X'),
    inBatches(ASSETS, 6, async a => ({ ...a, series: await yahoo(a.symbol) })),
  ]);

  const drivers: Record<string, MonthPoint[]> = {};
  yahooIds.forEach((id, i) => { drivers[id] = yd[i]; });
  macroIds.forEach((id, i) => { drivers[id] = md[i]; });
  const valuation: Record<string, MonthPoint[]> = {};
  valIds.forEach((k, i) => { valuation[k] = vd[i]; });

  const body = {
    asOf: new Date().toISOString().slice(0, 10),
    drivers,
    valuation,
    eurusd,
    assets,
    // Named, not hidden: a missing series removes a driver or an asset from the analysis.
    missing: [
      ...Object.entries(drivers).filter(([, s]) => s.length < 24).map(([id]) => id),
      ...Object.entries(valuation).filter(([, s]) => s.length < 24).map(([id]) => id),
      ...assets.filter(a => a.series.length < 24).map(a => a.symbol),
    ],
  };
  // Cached only when the core drivers arrived; a half-empty answer is retried next time.
  if (['dxy', 'spx', 'fed'].every(id => (drivers[id]?.length ?? 0) >= 24)) cache = { body, ts: Date.now() };
  return NextResponse.json(body);
}
