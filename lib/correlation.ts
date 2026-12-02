import type { HistoricalPoint } from './types';

/**
 * Pearson correlation of two aligned arrays of numbers.
 */
export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 2) return null;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma, xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

/**
 * Convert values to ranks (1..n), with average ranks for ties. Used by Spearman.
 */
function ranks(values: number[]): number[] {
  const n = values.length;
  const indexed = values.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const r = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1].v === indexed[i].v) j++;
    const avgRank = (i + j) / 2 + 1; // 1-based, average over tie group
    for (let k = i; k <= j; k++) r[indexed[k].i] = avgRank;
    i = j + 1;
  }
  return r;
}

/**
 * Spearman rank correlation: Pearson on ranks. Robust to outliers because a
 * single extreme value (e.g. COVID rate crash) only contributes its rank,
 * not its squared deviation. Good for monotone but non-linear relationships.
 */
export function spearman(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 2) return null;
  return pearson(ranks(a.slice(0, n)), ranks(b.slice(0, n)));
}

/**
 * Correlation matrix across multiple price series using Spearman rank
 * correlation on the actual values (levels).
 *
 * Alignment: detect the coarsest cadence across all series (daily/weekly/monthly),
 * bucket every date to that cadence, then build the union of all periods and
 * carry the last known value forward (LOCF) for series that did not update in
 * a given period (e.g. a central bank rate that stays unchanged for months).
 * Only periods after the first observation of EVERY series are included.
 */
export interface CorrAlignedRow { period: string; values: number[] }

// ── What a correlation is computed ON ────────────────────────────────────────
//
// LEVELS was the only option, and it is the textbook trap: two series that both drift
// upward over the window come out strongly correlated whether or not they have anything to
// do with each other — the shared trend IS the correlation. The question a reader is asking
// ("do these move together?") is answered by correlating their CHANGES, period on period.
// So changes are the default, and levels stay available for when the level relationship
// itself is the point (a spread, a ratio someone trades).
export type CorrBasis = 'changes' | 'levels';

/** Daily changes are noisy: two related assets can disagree day to day and agree month to
 *  month. A coarser step measures the move over the week or month — last close of the
 *  period against the last close of the one before — which is the relationship most
 *  people mean. */
export type CorrStep = 'auto' | 'D' | 'W' | 'M';

/**
 * Period-on-period changes of aligned rows.
 *
 * - Percent change for prices and indexes; ABSOLUTE difference for rates and yields
 *   (`diffCols`), where 4.00 → 4.25 is +0.25 points, not +6.25%, and for any series that
 *   touches zero or below, where a percent change is undefined.
 * - On a DAILY cadence, weekend rows are dropped first. Daily alignment fills Saturday and
 *   Sunday by carrying Friday forward for anything that does not trade then, so their
 *   changes are manufactured zeros — and a pile of shared zeros drags every correlation
 *   toward nothing.
 * - A change is only formed between two kept rows, and a row with any non-finite change
 *   is dropped whole, so every column stays aligned to the same periods.
 */
export function toChangeRows(
  rows: CorrAlignedRow[], diffCols: boolean[], dropWeekends: boolean,
): CorrAlignedRow[] {
  const kept = dropWeekends
    ? rows.filter(r => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.period)) return true;
        const d = new Date(r.period + 'T12:00:00Z').getUTCDay();
        return d !== 0 && d !== 6;
      })
    : rows;
  const out: CorrAlignedRow[] = [];
  for (let i = 1; i < kept.length; i++) {
    const prev = kept[i - 1].values, cur = kept[i].values;
    const values = cur.map((v, j) => diffCols[j]
      ? v - prev[j]
      : prev[j] > 0 ? (v / prev[j] - 1) * 100 : NaN);
    if (values.every(v => isFinite(v))) out.push({ period: kept[i].period, values });
  }
  return out;
}

export function correlationMatrix(
  series: { symbol: string; data: HistoricalPoint[] }[],
  opts: {
    basis?: CorrBasis; diffSymbols?: Set<string>;
    /** The step to measure on. 'auto' (default) = the coarsest the series allow. A finer
     *  step than the sparsest series is impossible — there is no daily CPI — so a request
     *  finer than that is raised to it, and `stepRaised` says so. */
    step?: CorrStep;
  } = {},
): {
  labels: string[]; matrix: (number | null)[][]; sampleCount: number; alignedData: CorrAlignedRow[];
  /** The rows actually correlated — the changes on that basis, the levels otherwise. */
  usedData: CorrAlignedRow[]; basis: CorrBasis; cadence: 'D' | 'W' | 'M';
  /** The step asked for was finer than the sparsest series, and was raised to `cadence`. */
  stepRaised: boolean;
  /** Which columns were differenced in points rather than percent. */
  diffCols: boolean[];
} {
  const basis: CorrBasis = opts.basis ?? 'changes';
  const labels = series.map(s => s.symbol);
  const empty = { labels, matrix: [] as (number | null)[][], sampleCount: 0, alignedData: [] as CorrAlignedRow[],
    usedData: [] as CorrAlignedRow[], basis, cadence: 'D' as 'D' | 'W' | 'M', stepRaised: false,
    diffCols: labels.map(() => false) };
  if (series.length === 0) return empty;

  // ── Cadence detection ─────────────────────────────────────────────────────
  function medianSpacingDays(data: HistoricalPoint[]): number {
    if (data.length < 3) return 1;
    const diffs: number[] = [];
    for (let i = 1; i < Math.min(data.length, 40); i++) {
      const ms = new Date(data[i].date).getTime() - new Date(data[i - 1].date).getTime();
      diffs.push(ms / 86_400_000);
    }
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor(diffs.length / 2)];
  }
  function toCadence(med: number): 'D' | 'W' | 'M' {
    return med <= 3 ? 'D' : med <= 10 ? 'W' : 'M';
  }
  const cadenceOrder = { D: 0, W: 1, M: 2 };
  const detected: 'D' | 'W' | 'M' = series
    .map(s => toCadence(medianSpacingDays(s.data)))
    .reduce((coarsest, c) => cadenceOrder[c] > cadenceOrder[coarsest] ? c : coarsest, 'D' as 'D' | 'W' | 'M');
  const requested = opts.step ?? 'auto';
  // The step actually used: what was asked for, but never finer than the data allow.
  const cadence: 'D' | 'W' | 'M' =
    requested === 'auto' || cadenceOrder[requested] < cadenceOrder[detected] ? detected : requested;
  const stepRaised = requested !== 'auto' && cadence !== requested;

  // ── Bucket key ────────────────────────────────────────────────────────────
  function bucketKey(date: string): string {
    if (cadence === 'M') return date.slice(0, 7);
    if (cadence === 'W') {
      const d = new Date(date + 'T12:00:00Z');
      const day = d.getUTCDay();
      const offset = day === 0 ? 6 : day - 1;
      const mon = new Date(d.getTime() - offset * 86_400_000);
      return mon.toISOString().slice(0, 10);
    }
    return date;
  }

  // ── Per-series bucket maps (last close wins within a bucket) ──────────────
  const bucketMaps: Map<string, number>[] = series.map(s => {
    const m = new Map<string, number>();
    for (const p of s.data) m.set(bucketKey(p.date), p.close);
    return m;
  });

  // ── Union of all bucket keys, sorted ascending ────────────────────────────
  const allKeys = Array.from(
    new Set(bucketMaps.flatMap(m => Array.from(m.keys())))
  ).sort();

  // ── LOCF-fill each series across the full union ───────────────────────────
  // For series like the Fed Funds Rate that only has data on meeting dates,
  // every subsequent period carries the last known rate until the next change.
  const filled: Map<string, number>[] = bucketMaps.map(m => {
    const out = new Map<string, number>();
    let last: number | undefined;
    for (const k of allKeys) {
      if (m.has(k)) last = m.get(k)!;
      if (last !== undefined) out.set(k, last);
    }
    return out;
  });

  // ── Keep only periods where ALL series have reached their first observation ─
  const validKeys = allKeys.filter(k => filled.every(m => m.has(k)));

  if (validKeys.length < 3) {
    return { ...empty, matrix: labels.map(() => labels.map(() => null)), cadence, stepRaised };
  }

  // ── Aligned value arrays, then drop any row with invalid values ─────────
  // Allow 0 (valid for binary indicators like USREC 0/1); only drop NaN/Inf.
  const aligned: number[][] = filled.map(m => validKeys.map(k => m.get(k)!));
  const validIdx: number[] = [];
  for (let i = 0; i < aligned[0].length; i++) {
    if (aligned.every(r => isFinite(r[i]))) validIdx.push(i);
  }
  const cleaned: number[][] = aligned.map(r => validIdx.map(i => r[i]));
  const sampleCount = validIdx.length;

  // ── Aligned data rows for user inspection ─────────────────────────────────
  const alignedData: CorrAlignedRow[] = validIdx.map((ki, i) => ({
    period: validKeys[ki],
    values: cleaned.map(c => c[i]),
  }));

  // Rates and yields are differenced in points; so is anything that is ever ≤ 0.
  const diffCols = labels.map((l, j) =>
    !!opts.diffSymbols?.has(l) || cleaned[j].some(v => v <= 0));

  // ── On CHANGES: Pearson on period-on-period changes — the standard measure, and
  // the one any outside reference will quote. On LEVELS: Spearman on values, as before,
  // robust to the odd extreme level.
  const usedData = basis === 'changes'
    ? toChangeRows(alignedData, diffCols, cadence === 'D')
    : alignedData;
  const cols = labels.map((_, j) => usedData.map(r => r.values[j]));
  const corr = basis === 'changes' ? pearson : spearman;

  const matrix: (number | null)[][] = labels.map(() => labels.map(() => null));
  if (usedData.length >= 3) {
    for (let i = 0; i < labels.length; i++) {
      for (let j = i; j < labels.length; j++) {
        const c = i === j ? 1 : corr(cols[i], cols[j]);
        matrix[i][j] = c;
        matrix[j][i] = c;
      }
    }
  }
  return { labels, matrix, sampleCount: usedData.length, alignedData, usedData, basis, cadence, stepRaised, diffCols };
}

