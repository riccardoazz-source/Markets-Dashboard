'use client';

import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { LoadingSpinner } from './LoadingSpinner';
import {
  DRIVERS, VALUATIONS, assetStats, driverCorrelation, driverStates, episodes, matchingMonths, toEur,
  expandingPercentile, valuationStates, subtractSeries, equityRiskPremium, dollarVerdict,
  type DriverId, type MonthPoint, type State,
} from '@/lib/regime';

// ── Market regime ────────────────────────────────────────────────────────────
//
// Where the macro backdrop stands today, and what each asset class did next in past
// months that looked the same. Every driver can be pinned by hand — "rates rising and
// the dollar strong" — to ask the same question of a regime that is not today's.
// See lib/regime for the method and its limits.

interface Payload {
  asOf: string;
  drivers: Record<string, MonthPoint[]>;
  valuation?: Record<string, MonthPoint[]>;
  eurusd: MonthPoint[];
  assets: { symbol: string; name: string; cls: string; ccy: 'USD' | 'EUR'; series: MonthPoint[] }[];
  missing: string[];
}

/** Per driver: follow today's state, pin one, or ignore the driver. */
type Pin = 'current' | State | 'any';
const CYCLE: Pin[] = ['current', 'up', 'down', 'flat', 'any'];

export function MarketRegimePanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  // Trend drivers follow today by default. Valuation gauges start IGNORED in the match:
  // the real yield only exists from 2003 and a percentile needs ten years behind it, so
  // switching them all on by default would leave almost no matching months. Their
  // current reading is always shown; a tap brings one into the match.
  const [pins, setPins] = useState<Record<DriverId, Pin>>(() => ({
    ...Object.fromEntries(DRIVERS.map(d => [d.id, 'current'])),
    ...Object.fromEntries(VALUATIONS.map(v => [v.id, 'any'])),
  }) as Record<DriverId, Pin>);
  const [h, setH] = useState(6);
  const [eur, setEur] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/regime').then(r => r.json())
      .then((j: Payload) => { if (!cancelled) setData(j); })
      .catch(() => {}).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Derived series: the US–DE rate gap, and the valuation gauges.
  const series = useMemo(() => {
    const d = data?.drivers ?? {};
    const v = data?.valuation ?? {};
    const out: Partial<Record<DriverId, MonthPoint[]>> = { ...d } as Partial<Record<DriverId, MonthPoint[]>>;
    if (d.us10y && v.de10y) out.gap = subtractSeries(d.us10y, v.de10y);
    if (v.reer) out.usdVal = v.reer;
    if (v.cape) out.eqVal = v.cape;
    if (v.cape && v.realY) out.erp = equityRiskPremium(v.cape, v.realY);
    if (v.realY) out.realY = v.realY;
    return out;
  }, [data]);

  const pctiles = useMemo(() => {
    const out: Partial<Record<DriverId, Map<string, number>>> = {};
    for (const g of VALUATIONS) { const s = series[g.id]; if (s && s.length) out[g.id] = expandingPercentile(s); }
    if (series.gap) out.gap = expandingPercentile(series.gap);
    return out;
  }, [series]);

  const states = useMemo(() => {
    const out: Partial<Record<DriverId, Map<string, State>>> = {};
    for (const d of DRIVERS) {
      const s = series[d.id];
      if (s && s.length >= 12) out[d.id] = driverStates(s, d);
    }
    for (const g of VALUATIONS) {
      const p = pctiles[g.id];
      if (p && p.size) out[g.id] = valuationStates(p);
    }
    return out;
  }, [series, pctiles]);

  const latestPct = (id: DriverId) => {
    const p = pctiles[id];
    if (!p || !p.size) return null;
    return p.get([...p.keys()].sort().at(-1)!) ?? null;
  };

  // Today's state of each driver: its most recent classified month.
  const current = useMemo(() => {
    const out: Partial<Record<DriverId, { state: State; month: string }>> = {};
    for (const d of [...DRIVERS, ...VALUATIONS]) {
      const m = states[d.id];
      if (!m || m.size === 0) continue;
      const month = [...m.keys()].sort().at(-1)!;
      out[d.id] = { state: m.get(month)!, month };
    }
    return out;
  }, [states]);

  const wanted = useMemo(() => {
    const w: Partial<Record<DriverId, State>> = {};
    for (const d of [...DRIVERS, ...VALUATIONS]) {
      const p = pins[d.id];
      if (p === 'any') continue;
      const s = p === 'current' ? current[d.id]?.state : p;
      if (s && states[d.id]) w[d.id] = s;
    }
    return w;
  }, [pins, current, states]);

  const months = useMemo(() => {
    const all = new Set<string>();
    Object.values(states).forEach(m => m?.forEach((_, k) => all.add(k)));
    return matchingMonths(states, wanted, [...all].sort());
  }, [states, wanted]);
  const eps = useMemo(() => episodes(months), [months]);

  const rows = useMemo(() => {
    if (!data) return [];
    return data.assets.filter(a => a.series.length >= 24).map(a => {
      const series = eur && a.ccy === 'USD' ? toEur(a.series, data.eurusd) : a.series;
      return {
        ...a,
        stats: assetStats(series, months, h),
        rhoRates: data.drivers.us10y ? driverCorrelation(series, data.drivers.us10y, 'diff') : null,
        rhoDxy: data.drivers.dxy ? driverCorrelation(series, data.drivers.dxy, 'pct') : null,
      };
    }).sort((x, y) => (y.stats.median ?? -1e9) - (x.stats.median ?? -1e9));
  }, [data, months, h, eur]);

  const cyclePin = (id: DriverId) => setPins(p => ({ ...p, [id]: CYCLE[(CYCLE.indexOf(p[id]) + 1) % CYCLE.length] }));
  const valuationInUse = VALUATIONS.some(v => wanted[v.id] !== undefined);
  const verdict = dollarVerdict(latestPct('usdVal'), latestPct('gap'), current.gap?.state ?? null);
  const independent = Math.max(1, Math.round(months.length / h));
  const pct = (v: number | null, d = 1) => v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`;
  const tone = (v: number | null) => v == null ? 'text-gray-600' : v > 0 ? 'text-up-text' : v < 0 ? 'text-down-text' : 'text-gray-400';
  const rho = (v: number | null) => v == null ? '—' : v.toFixed(2);
  const rhoTone = (v: number | null) => v == null ? 'text-gray-600' : v >= 0.3 ? 'text-up-text' : v <= -0.3 ? 'text-down-text' : 'text-gray-400';

  return (
    <div className="rounded-xl border border-border bg-bg-card p-4 space-y-3">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <div>
          <p className="text-xs font-medium text-gray-300">Market regime</p>
          <p className="text-[10px] text-gray-600">
            Today&apos;s backdrop, and what each asset class did next in past months that looked the same.
            Tap a driver to pin it to a state, or to ignore it.
          </p>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Seg options={[[3, '3M'], [6, '6M'], [12, '12M'], [36, '36M']]} value={h} onChange={setH} label="Next" />
          <Seg options={[[true, 'EUR'], [false, 'Local']]} value={eur} onChange={setEur} label="Returns in" />
        </div>
      </div>

      {loading ? (
        <div className="h-24 flex items-center justify-center"><LoadingSpinner size={22} /></div>
      ) : !data ? (
        <p className="text-xs text-gray-500">The regime history could not be loaded.</p>
      ) : (
        <>
          {verdict && (
            <p className="text-[11px] text-gray-300 leading-snug rounded-lg bg-bg-input px-3 py-2">{verdict}</p>
          )}

          {/* Trend drivers */}
          <p className="text-[9px] uppercase tracking-wider text-gray-600">Trend · last 6 months</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
            {DRIVERS.map(d => (
              <DriverChip key={d.id} label={d.label} words={d.words} cur={current[d.id]} pin={pins[d.id]}
                onTap={() => cyclePin(d.id)} />
            ))}
          </div>

          {/* Valuation gauges */}
          <p className="text-[9px] uppercase tracking-wider text-gray-600">Valuation · percentile against its own history</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {VALUATIONS.map(v => (
              <DriverChip key={v.id} label={v.label} words={v.words} cur={current[v.id]} pin={pins[v.id]}
                pct={latestPct(v.id)} onTap={() => cyclePin(v.id)} />
            ))}
          </div>
          {valuationInUse && h < 36 && (
            <p className="text-[11px] text-amber-300/80 leading-snug">
              A valuation condition is in use. Valuation works over years, not months — an expensive
              market can stay expensive for a long time — so the 36M horizon is the one to read.
            </p>
          )}

          {/* Sample */}
          <div className="text-[11px] text-gray-400 leading-snug">
            <span className="font-semibold text-gray-200">{months.length}</span> matching months since 1990
            {' '}· about <span className="font-semibold text-gray-200">{independent}</span> independent {h}-month periods
            {' '}· {eps.length} episode{eps.length === 1 ? '' : 's'}
            {eps.length > 0 && (
              <span className="text-gray-600">
                {' '}({eps.slice(-6).map(e => e.from === e.to ? e.from : `${e.from}→${e.to}`).join(', ')}{eps.length > 6 ? ', …' : ''})
              </span>
            )}
          </div>
          {independent < 6 && months.length > 0 && (
            <p className="text-[11px] text-amber-300/80 leading-snug">
              Few independent periods: one episode can dominate these numbers. Ignore a driver
              (tap until it reads &ldquo;ignored&rdquo;) to widen the sample.
            </p>
          )}
          {months.length === 0 && (
            <p className="text-[11px] text-amber-300/80">No past month matches every condition. Ignore a driver to widen the match.</p>
          )}

          {/* Results */}
          {months.length > 0 && (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-gray-500 border-b border-border">
                    <th className="text-left font-medium py-1.5 px-1.5">Asset</th>
                    <th className="text-right font-medium py-1.5 px-1.5" title={`Median return over the next ${h} months, across matching months`}>Next {h}M median</th>
                    <th className="text-right font-medium py-1.5 px-1.5" title="Share of matching months followed by a positive return">Positive</th>
                    <th className="text-right font-medium py-1.5 px-1.5" title="Median in this regime minus the median over all months">vs usual</th>
                    <th className="text-right font-medium py-1.5 px-1.5" title="Correlation of monthly returns with monthly changes in the US 10Y yield">ρ rates</th>
                    <th className="text-right font-medium py-1.5 px-1.5" title="Correlation of monthly returns with monthly % changes in the DXY">ρ dollar</th>
                    <th className="text-right font-medium py-1.5 px-1.5">n</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.symbol} className="border-b border-border/40">
                      <td className="py-1.5 px-1.5">
                        <span className="font-semibold text-white">{r.name}</span>
                        <span className="block text-[10px] text-gray-500">{r.cls}</span>
                      </td>
                      <td className={clsx('py-1.5 px-1.5 text-right tabular-nums font-semibold', tone(r.stats.median))}>{pct(r.stats.median)}</td>
                      <td className="py-1.5 px-1.5 text-right tabular-nums text-gray-300">{r.stats.hit == null ? '—' : `${r.stats.hit.toFixed(0)}%`}</td>
                      <td className={clsx('py-1.5 px-1.5 text-right tabular-nums', tone(r.stats.edge))}>{pct(r.stats.edge)}</td>
                      <td className={clsx('py-1.5 px-1.5 text-right tabular-nums', rhoTone(r.rhoRates))}>{rho(r.rhoRates)}</td>
                      <td className={clsx('py-1.5 px-1.5 text-right tabular-nums', rhoTone(r.rhoDxy))}>{rho(r.rhoDxy)}</td>
                      <td className="py-1.5 px-1.5 text-right tabular-nums text-gray-500">{r.stats.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[10px] text-gray-600 leading-snug">
            Each driver is classified on its last 6 months (the equity trend on its 10-month average),
            using only data up to that month. Returns start at the month&apos;s close. {eur ? 'In EUR: dollar assets are converted at each month\'s EUR/USD, so a weakening dollar lowers their return for a euro investor. ' : ''}
            ρ is the correlation of monthly returns with monthly changes, over all shared history.
            A description of the past under a matching regime, not a forecast.
            {data.missing.length > 0 && <> Unavailable: {data.missing.join(', ')}.</>}
          </p>
        </>
      )}
    </div>
  );
}

function DriverChip({ label, words, cur, pin, pct, onTap }: {
  label: string; words: Record<State, string>;
  cur: { state: State; month: string } | undefined; pin: Pin; pct?: number | null; onTap: () => void;
}) {
  const shown: State | null = pin === 'current' ? cur?.state ?? null : pin === 'any' ? null : pin;
  const todayWord = cur ? words[cur.state] : null;
  return (
    <button onClick={onTap} disabled={!cur} title="Tap: today → pinned states → ignore"
      className={clsx('rounded-lg border px-2.5 py-1.5 text-left transition-colors',
        !cur ? 'border-border opacity-40'
          : pin === 'any' ? 'border-dashed border-border bg-transparent'
          : pin === 'current' ? 'border-border bg-bg-input'
          : 'border-amber-500/50 bg-amber-500/5')}>
      <p className="text-[9px] uppercase tracking-wider text-gray-500 leading-none">{label}</p>
      <p className={clsx('text-sm font-bold mt-1 leading-tight',
        shown === 'up' ? 'text-up-text' : shown === 'down' ? 'text-down-text' : 'text-gray-300')}>
        {!cur ? 'no data' : shown ? words[shown] : todayWord}
      </p>
      <p className="text-[9px] text-gray-600 leading-none mt-0.5">
        {!cur ? '' : pin === 'current' ? `today · ${cur.month}` : pin === 'any' ? 'today · not in the match' : 'pinned by you'}
        {pct != null ? ` · ${Math.round(pct)}th pct` : ''}
      </p>
    </button>
  );
}

function Seg<T extends string | number | boolean>({ options, value, onChange, label }: {
  options: [T, string][]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-[9px] uppercase tracking-wider text-gray-600">{label}</span>
      <div className="flex rounded-md border border-border overflow-hidden text-[10px] font-semibold">
        {options.map(([v, l]) => (
          <button key={String(v)} onClick={() => onChange(v)}
            className={clsx('px-2 py-0.5 transition-colors', value === v ? 'bg-accent/25 text-white' : 'text-gray-500 hover:text-gray-300')}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
