// ── Market regime ────────────────────────────────────────────────────────────
//
// What is the backdrop now — rates rising or cut, the dollar strengthening or weakening,
// equities above or below trend — and, in past months that looked the same, what did each
// asset class do NEXT?
//
// Everything here is monthly and point-in-time: a month's regime is computed only from
// data up to that month's close, and a forward return starts at that close. No month is
// classified using anything it could not have known.
//
// The honest limits, stated where the numbers are shown:
//   - Samples overlap. A 6-month forward return from January and one from February share
//     five months, so 60 matching months are not 60 independent observations — roughly
//     60 ÷ 6 = 10. The panel shows that number next to the raw count.
//   - Regimes persist. Matching months cluster into a few episodes; one episode can
//     dominate the result. The panel lists the episodes.
//   - It is a description of the past conditioned on a regime, not a forecast.

import { pearson } from './correlation';

export interface MonthPoint { month: string; v: number }   // month = 'YYYY-MM'

/** Last value in each calendar month, ascending. */
export function toMonthly(points: { date: string; close: number }[]): MonthPoint[] {
  const m = new Map<string, number>();
  for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) {
    if (isFinite(p.close)) m.set(p.date.slice(0, 7), p.close);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, v]) => ({ month, v }));
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export type State = 'up' | 'down' | 'flat';

export type DriverId = 'fed' | 'ecb' | 'us10y' | 'dxy' | 'cpi' | 'spx';

export interface DriverDef {
  id: DriverId;
  label: string;
  /** diff: change in points; pct: percent change; trend: value against its moving average. */
  kind: 'diff' | 'pct' | 'trend';
  lookback: number;
  threshold: number;
  /** How each state reads for THIS driver. */
  words: Record<State, string>;
}

export const DRIVERS: DriverDef[] = [
  { id: 'fed',   label: 'Fed rate',          kind: 'diff',  lookback: 6,  threshold: 0.10,
    words: { up: 'Hiking', down: 'Cutting', flat: 'On hold' } },
  { id: 'ecb',   label: 'ECB rate',          kind: 'diff',  lookback: 6,  threshold: 0.10,
    words: { up: 'Hiking', down: 'Cutting', flat: 'On hold' } },
  { id: 'us10y', label: 'US 10Y yield',      kind: 'diff',  lookback: 6,  threshold: 0.25,
    words: { up: 'Rising', down: 'Falling', flat: 'Range' } },
  { id: 'dxy',   label: 'Dollar (DXY)',      kind: 'pct',   lookback: 6,  threshold: 2,
    words: { up: 'Strengthening', down: 'Weakening', flat: 'Stable' } },
  { id: 'cpi',   label: 'US inflation',      kind: 'diff',  lookback: 6,  threshold: 0.30,
    words: { up: 'Accelerating', down: 'Cooling', flat: 'Stable' } },
  // Equity trend: the classic 10-month moving-average rule. Two states only — a market
  // is either above its trend or below it.
  { id: 'spx',   label: 'US equity trend',   kind: 'trend', lookback: 10, threshold: 0,
    words: { up: 'Bull', down: 'Bear', flat: '—' } },
];

/** The state of one driver at every month it can be computed for. */
export function driverStates(series: MonthPoint[], def: DriverDef): Map<string, State> {
  const out = new Map<string, State>();
  const byMonth = new Map(series.map(p => [p.month, p.v]));
  for (let i = 0; i < series.length; i++) {
    const { month, v } = series[i];
    if (def.kind === 'trend') {
      if (i < def.lookback - 1) continue;
      const win = series.slice(i - def.lookback + 1, i + 1);
      // The window must be contiguous months; a gap would average across missing data.
      if (win[0].month !== addMonths(month, -(def.lookback - 1))) continue;
      const sma = win.reduce((s, p) => s + p.v, 0) / win.length;
      out.set(month, v >= sma ? 'up' : 'down');
      continue;
    }
    const prev = byMonth.get(addMonths(month, -def.lookback));
    if (prev === undefined) continue;
    const change = def.kind === 'pct' ? (prev > 0 ? (v / prev - 1) * 100 : NaN) : v - prev;
    if (!isFinite(change)) continue;
    out.set(month, change > def.threshold ? 'up' : change < -def.threshold ? 'down' : 'flat');
  }
  return out;
}

/** Months at which every condition holds. Conditions left out are not constrained. */
export function matchingMonths(
  states: Partial<Record<DriverId, Map<string, State>>>,
  wanted: Partial<Record<DriverId, State>>,
  candidates: string[],
): string[] {
  const conds = Object.entries(wanted) as [DriverId, State][];
  return candidates.filter(m => conds.every(([id, s]) => states[id]?.get(m) === s));
}

/** Group consecutive months into episodes, for "which periods were these?". */
export function episodes(months: string[]): { from: string; to: string; months: number }[] {
  const out: { from: string; to: string; months: number }[] = [];
  for (const m of [...months].sort()) {
    const last = out[out.length - 1];
    if (last && addMonths(last.to, 1) === m) { last.to = m; last.months++; }
    else out.push({ from: m, to: m, months: 1 });
  }
  return out;
}

/** Express a USD-priced series in EUR: value ÷ EURUSD (dollars per euro) that month. */
export function toEur(series: MonthPoint[], eurusd: MonthPoint[]): MonthPoint[] {
  const fx = new Map(eurusd.map(p => [p.month, p.v]));
  return series.flatMap(p => {
    const r = fx.get(p.month);
    return r && r > 0 ? [{ month: p.month, v: p.v / r }] : [];
  });
}

/** Percent return from `month` to `month + h`, or null if either end is missing. */
export function forwardReturn(byMonth: Map<string, number>, month: string, h: number): number | null {
  const a = byMonth.get(month), b = byMonth.get(addMonths(month, h));
  return a !== undefined && b !== undefined && a > 0 ? (b / a - 1) * 100 : null;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export interface AssetRegimeStats {
  n: number;
  median: number | null;
  mean: number | null;
  /** Share of matching months followed by a positive return, percent. */
  hit: number | null;
  /** The same median over EVERY month with data — the yardstick. */
  baseMedian: number | null;
  /** median − baseMedian: what the regime added or took away. */
  edge: number | null;
}

export function assetStats(series: MonthPoint[], months: string[], h: number): AssetRegimeStats {
  const byMonth = new Map(series.map(p => [p.month, p.v]));
  const pick = (ms: string[]) => ms.map(m => forwardReturn(byMonth, m, h)).filter((x): x is number => x !== null);
  const r = pick(months);
  const all = pick(series.map(p => p.month));
  const md = median(r), base = median(all);
  return {
    n: r.length,
    median: md,
    mean: r.length ? r.reduce((s, x) => s + x, 0) / r.length : null,
    hit: r.length ? (r.filter(x => x > 0).length / r.length) * 100 : null,
    baseMedian: base,
    edge: md !== null && base !== null ? md - base : null,
  };
}

/**
 * How an asset's monthly return moved with a driver's monthly CHANGE, over all history
 * both share. Changes, not levels — levels would correlate any two trending series.
 */
export function driverCorrelation(asset: MonthPoint[], driver: MonthPoint[], kind: DriverDef['kind']): number | null {
  const a = new Map(asset.map(p => [p.month, p.v]));
  const d = new Map(driver.map(p => [p.month, p.v]));
  const xs: number[] = [], ys: number[] = [];
  for (const { month } of asset) {
    const prev = addMonths(month, -1);
    const a0 = a.get(prev), a1 = a.get(month), d0 = d.get(prev), d1 = d.get(month);
    if (a0 === undefined || a1 === undefined || d0 === undefined || d1 === undefined || !(a0 > 0)) continue;
    const dc = kind === 'pct' ? (d0 > 0 ? d1 / d0 - 1 : NaN) : d1 - d0;
    if (!isFinite(dc)) continue;
    xs.push(a1 / a0 - 1);
    ys.push(dc);
  }
  return xs.length >= 24 ? pearson(xs, ys) : null;
}
