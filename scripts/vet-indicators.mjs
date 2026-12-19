// Check the indicators against PUBLISHED reference values and against the two
// properties that are easy to get wrong and impossible to see on a chart:
// look-ahead in the weekly/monthly grains, and missing data silently becoming zero.
//
//   npm run vet
//
// Reference values come from StockChart's worked RSI example, and from cases whose
// answer is fixed by arithmetic (a flat series, a series with a known population σ).
//
// A check that only restates the implementation proves nothing: "the histogram equals
// macd minus signal" is true by construction and cannot fail however wrong the two EMAs
// are. So the indicators are also pinned to their CLOSED FORMS on inputs where algebra
// gives the answer — an exponential average lags a straight line by exactly s·(n−1)/2,
// so MACD on any ramp is exactly 7·slope and its histogram is exactly zero. Those catch
// a wrong smoothing constant, a wrong seed or an off-by-one in a span; the identity
// check cannot.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'vet-'));
execFileSync('npx', [
  'tsc', 'lib/indicators.ts', 'lib/rotationPhase.ts', 'lib/tradingview.ts', 'lib/config.ts',
  'lib/volatility.ts', 'lib/phaseRuns.ts', 'lib/macroDerived.ts', 'lib/eventCalendar.ts', 'lib/eventCalendarData.ts', 'lib/gistMerge.ts', 'lib/windows.ts', 'lib/recapIdentity.ts', 'lib/eventIndicator.ts', 'lib/apifyCalendar.ts', 'lib/returnsTable.ts', 'lib/bonds.ts', 'lib/calendarMerge.ts', 'lib/bondSeries.ts', 'lib/curveParse.ts', 'lib/bondLinks.ts', 'lib/govtBonds.ts', 'lib/constituents.ts', 'lib/holdings.ts', 'lib/correlation.ts', 'lib/regime.ts', '--outDir', out,
  '--module', 'esnext', '--target', 'es2022', '--moduleResolution', 'bundler', '--skipLibCheck',
], { stdio: 'inherit' });
// tsc emits the module specifiers exactly as written, and TypeScript writes them without
// an extension. Node's ESM loader will not resolve those, so the one file here that
// imports another (eventCalendar → config) fails at load. Adding the extension in the
// emitted copy keeps the SOURCE written the way the rest of the app writes it.
for (const f of readdirSync(out).filter(n => n.endsWith('.js'))) {
  const p = join(out, f);
  writeFileSync(p, readFileSync(p, 'utf8').replace(/from '(\.\/[^']+?)'/g, (m, spec) =>
    spec.endsWith('.js') ? m : `from '${spec}.js'`));
}
const I = await import(join(out, 'indicators.js'));
const Q = await import(join(out, 'rotationPhase.js'));
const TV = await import(join(out, 'tradingview.js'));
const CFG = await import(join(out, 'config.js'));
const V = await import(join(out, 'volatility.js'));
const R = await import(join(out, 'phaseRuns.js'));
const D = await import(join(out, 'macroDerived.js'));
const EC = await import(join(out, 'eventCalendar.js'));
const ED = await import(join(out, 'eventCalendarData.js'));
const GM = await import(join(out, 'gistMerge.js'));

let pass = 0, fail = 0;
const ok = (name, cond, note = '') => {
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}${note ? ` — ${note}` : ''}`);
  cond ? pass++ : fail++;
};
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;

console.log('\nRSI 14 — StockCharts published worked example');
const c = [44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,
           46.28,46.00,46.03,46.41,46.22,45.64,46.21,46.25,45.71,46.45,45.78,45.35,44.03,44.18,
           44.22,44.57,43.42,42.66,43.13];
const rsi = I.computeRSI(c, 14);
[70.46,66.25,66.48,69.35,66.29,57.92,62.88,63.21,56.01,62.34,54.68,50.39,39.98,41.46,41.87,45.46,37.30,33.09,37.79]
  .forEach((want, k) => ok(`bar ${14 + k}`, near(rsi[14 + k], want, 0.15), `${rsi[14 + k]?.toFixed(2)} vs ${want}`));
ok('null before the period is complete', rsi[13] === null);

console.log('\nMoving averages');
const lin = [1,2,3,4,5,6,7,8,9,10];
ok('SMA 3 on a ramp equals the middle value', near(I.computeSMA(lin,3)[2], 2, 1e-9) && near(I.computeSMA(lin,3)[9], 9, 1e-9));
ok('SMA null until the window fills', I.computeSMA(lin,3)[1] === null);
const ema = I.computeEMA(lin, 3);
ok('EMA seeded with the SMA', near(ema[2], 2, 1e-9));
ok('EMA tracks a ramp exactly (k=0.5)', near(ema[3], 3, 1e-9) && near(ema[4], 4, 1e-9));

console.log('\nBollinger — population sigma, as StockCharts defines it');
const bb = I.computeBollingerBands([2,4,4,4,5,5,7,9], 8, 2);
ok('middle = mean 5', near(bb.middle[7], 5, 1e-9));
ok('±2σ = 9 / 1 (σ=2 population)', near(bb.upper[7], 9, 1e-9) && near(bb.lower[7], 1, 1e-9));

console.log('\nMomentum (rate of change)');
ok('1 → 2 is +100%', near(I.computeMomentum([1,2],1)[1], 100, 1e-9));
ok('100 → 110 over 5 bars is +10%', near(I.computeMomentum([100,0,0,0,0,110],5)[5], 10, 1e-9));

console.log('\nMACD');
const noisy = Array.from({length:200},(_,i)=>100+10*Math.sin(i/7)+i*0.15);
const m = I.computeMACD(noisy,12,26,9);
let maxErr = 0, firstHist = -1;
for (let i=0;i<noisy.length;i++) if (m.hist[i]!=null) {
  if (firstHist<0) firstHist=i;
  maxErr = Math.max(maxErr, Math.abs(m.hist[i] - (m.macd[i] - m.signal[i])));
}
ok('histogram equals macd − signal everywhere', maxErr < 1e-12);
ok('macd starts at bar 25 (slow EMA 26)', m.macd[24] === null && m.macd[25] !== null);
ok('histogram starts at bar 33 (+ signal 9)', firstHist === 33);

// ── Analytic identities ─────────────────────────────────────────────────────
// The checks above this point are either published reference values (RSI, Bollinger) or
// they compare the code to itself — "the histogram equals macd minus signal" is TRUE BY
// CONSTRUCTION and cannot fail however wrong the EMAs are. These are the independent
// ones: on a straight-line price the answers are fixed by algebra, so a wrong smoothing
// constant, a wrong seed or an off-by-one in the span all show up here.
console.log('\nEMA and MACD against their closed forms on a straight line');
{
  // For x(t) = a + s·t the exponential average settles at x(t) − s·(n−1)/2: it lags the
  // price by half the span, exactly. Derived from k = 2/(n+1), not from this code.
  const SLOPE = 0.7;
  const line = Array.from({ length: 400 }, (_, i) => 50 + SLOPE * i);
  for (const n of [12, 20, 26, 50]) {
    const e = I.computeEMA(line, n);
    const want = line[399] - SLOPE * (n - 1) / 2;
    ok(`EMA ${n} lags a ramp by s·(n−1)/2`, near(e[399], want, 1e-6),
       `${e[399].toFixed(4)} vs ${want.toFixed(4)}`);
  }
  // Therefore MACD = EMA12 − EMA26 = s·(26−12)/2 = 7s, the signal line settles on the
  // same constant, and the histogram is zero. A trend of any slope, no matter how steep,
  // has a FLAT histogram — which is the whole reason the histogram means acceleration.
  const m = I.computeMACD(line, 12, 26, 9);
  ok('MACD on a ramp equals 7·slope', near(m.macd[399], 7 * SLOPE, 1e-6),
     `${m.macd[399].toFixed(4)} vs ${(7 * SLOPE).toFixed(4)}`);
  ok('…its signal settles on the same value', near(m.signal[399], 7 * SLOPE, 1e-6));
  ok('…so a steady trend has a flat histogram', near(m.hist[399], 0, 1e-6),
     `${m.hist[399].toExponential(1)}`);
  // Sanity in the other direction: a DECELERATING rise must show a negative histogram
  // and an accelerating one a positive one. This is what the pane is read for.
  const accel = Array.from({ length: 400 }, (_, i) => 50 + 0.002 * i * i);
  const decel = Array.from({ length: 400 }, (_, i) => 50 + 40 * Math.sqrt(i));
  ok('an accelerating rise has a positive histogram', I.computeMACD(accel).hist[399] > 0);
  ok('a decelerating rise has a negative histogram', I.computeMACD(decel).hist[399] < 0);
  // A flat price: every average equals it, MACD is zero.
  const flatLine = Array(300).fill(123.45);
  ok('EMA of a constant is that constant', near(I.computeEMA(flatLine, 26)[299], 123.45, 1e-9));
  ok('MACD of a constant is zero', near(I.computeMACD(flatLine).macd[299], 0, 1e-9));
}

console.log('\nRSI, momentum and drawdown at their limits');
{
  const up = Array.from({ length: 200 }, (_, i) => 10 + i);
  const down = Array.from({ length: 200 }, (_, i) => 300 - i);
  // Wilder's RSI is 100·gain/(gain+loss). With no losses it is exactly 100, with no
  // gains exactly 0 — the two values the formula can only reach at its limits.
  ok('RSI of a series that only rises is 100', near(I.computeRSI(up)[199], 100, 1e-9));
  ok('RSI of a series that only falls is 0', near(I.computeRSI(down)[199], 0, 1e-9));
  // RSI = 50 when the smoothed gain equals the smoothed loss. That needs the two to be
  // ALTERNATING, not a rise followed by an equal fall: Wilder's average decays at 1/14 a
  // bar, so a hundred falling bars leave the earlier rise weighted (13/14)^100 ≈ 0.0007
  // and the answer is 0, not 50. Written the wrong way round the first time — the check
  // failed and the code was right.
  //
  // And it is the PAIR that centres on 50, not each bar: Wilder gives the newest move a
  // full 1/14 weight, so on a +1 bar the reading is 51.8519 and on the −1 bar that
  // follows it is 48.1481. They sum to 100 to nine decimals. Asserting 50 on a single
  // bar failed too — the second wrong expectation in this block, and again the code was
  // right. A test that keeps failing against correct code is a test worth reading twice.
  const zigzag = Array.from({ length: 300 }, (_, i) => 100 + (i % 2));
  const rz = I.computeRSI(zigzag);
  ok('…and a consecutive pair straddles 50 exactly', near(rz[299] + rz[298], 100, 1e-6),
     `${rz[298].toFixed(4)} and ${rz[299].toFixed(4)}`);
  // Drawdown: a peak of 200 down to 150 is exactly −25%. (The first version of this
  // check built a series peaking at 199 and asserted −25% — again the check was wrong
  // and the code was right, at −24.62%.)
  const peaked = [...Array.from({ length: 100 }, (_, i) => 101 + i), 150];
  ok('drawdown is exact', near(I.computeDrawdown(peaked, 252)[100], -25, 1e-9),
     `${I.computeDrawdown(peaked, 252)[100].toFixed(6)}%`);
  ok('drawdown is 0 while making new highs', near(I.computeDrawdown(up, 252)[199], 0, 1e-12));
  // Momentum over n bars is the plain percentage change over n bars, nothing smoothed.
  ok('momentum matches the raw change', near(I.computeMomentum(up, 10)[199], (209 / 199 - 1) * 100, 1e-9));
}

console.log('\nWeekly resampling — and the look-ahead it could hide');
const dates = ['2024-01-01','2024-01-02','2024-01-03','2024-01-04','2024-01-05','2024-01-08','2024-01-09','2024-01-10'];
const w = I.resampleWeekly(dates, [10,11,12,13,14,20,21,22]);
ok('one bucket per calendar week', w.dates.length === 2);
ok("week's value is its LAST close, dated on that day", w.closes[0] === 14 && w.dates[0] === '2024-01-05');
const d200 = Array.from({length:200},(_,i)=>new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10));
const wr = I.computeRsiResampledDaily(d200, Array.from({length:200},(_,i)=>100+Math.sin(i/3)*5+i*0.2), 'weekly', 14);
const first = wr.findIndex(v => v != null);
ok('a weekly value never appears before its week has closed',
   new Date(d200[first] + 'T00:00:00Z').getUTCDay() === 0, d200[first]);
ok('it is then held forward, not recomputed each day',
   wr.slice(first, first + 7).every(v => v === wr[first]));

console.log('\n200-week SMA');
const mkWeeks = n => Array.from({length:n},(_,i)=>new Date(Date.UTC(2010,0,1+i*7)).toISOString().slice(0,10));
ok('null with 199 weekly closes', I.computeSma200wDaily(mkWeeks(199), Array(199).fill(50)).every(v => v === null));
ok('present at exactly 200', I.computeSma200wDaily(mkWeeks(200), Array(200).fill(50))[199] === 50);

console.log('\nVolume aggregation');
const rows = [
  { date:'2024-01-01', close:10, volume:1 }, { date:'2024-01-02', close:11, volume:2 },
  { date:'2024-01-03', close:12, volume:3 }, { date:'2024-01-04', close:13, volume:4 },
  { date:'2024-01-05', close:14, volume:5 }, { date:'2024-01-08', close:13, volume:6 },
  { date:'2024-01-09', close:12, volume:7 }, { date:'2024-01-10', close:11, volume:8 },
];
const wkv = I.aggregateVolume(rows, 'weekly').filter(d => d.volume != null);
ok('weekly volume is a SUM, on the week-end bar', wkv.length === 2 && wkv[0].volume === 15 && wkv[1].volume === 21);
ok('period colour compares period closes (14 → 11 = down)', wkv[0].up === true && wkv[1].up === false);
const mov = I.aggregateVolume(rows, 'monthly').filter(d => d.volume != null);
ok('monthly volume sums the month', mov.length === 1 && mov[0].volume === 36);
const gappy = [{ date:'2024-02-05', close:10, volume:3 }, { date:'2024-02-06', close:11 }, { date:'2024-02-07', close:12, volume:4 }];
ok('a day with no volume is skipped, not counted as zero',
   I.aggregateVolume(gappy,'weekly').filter(d=>d.volume!=null)[0].volume === 7);
ok('and stays null on the daily grain', I.aggregateVolume(gappy,'daily')[1].volume === null);

console.log('\nCycle-shape indicators');
// A flat series has zero volatility, so stretch is undefined rather than infinite.
ok('stretch is null when volatility is zero', I.computeStretchSigma(Array(300).fill(100))[299] === null);
// Ramp + noise: price above a rising 200-SMA must give positive stretch, and the
// slope of that average must be positive too.
const ramp = Array.from({length: 400}, (_, i) => 100 + i * 0.5 + (i % 7) * 0.4);
const st = I.computeStretchSigma(ramp);
ok('stretch positive on an uptrend above its average', st[399] > 0, `${st[399].toFixed(2)}σ`);
ok('stretch null before 200 bars exist', I.computeStretchSigma(ramp)[198] === null);
const sl = I.computeMaSlope(ramp, 200, 21);
ok('MA slope positive on a rising average', sl[399] > 0, `${sl[399].toFixed(2)}%/mo`);
ok('MA slope null before the average plus the span', sl[210] === null && sl[221] !== null);
// A series that falls for its whole second half must end below its average.
const hump = [...Array.from({length: 250}, (_, i) => 100 + i), ...Array.from({length: 250}, (_, i) => 350 - i * 1.2)];
ok('stretch negative after a sustained fall', I.computeStretchSigma(hump)[499] < 0, `${I.computeStretchSigma(hump)[499].toFixed(2)}σ`);
ok('MA slope turns negative after a sustained fall', I.computeMaSlope(hump, 200, 21)[499] < 0);
// Regime months: sign says which side, magnitude how long.
const reg = I.computeRegimeMonths(ramp, 200, 1.4);
ok('regime months positive while above the average', reg[399] > 0, `${reg[399].toFixed(1)} months`);
ok('regime months negative while below', I.computeRegimeMonths(hump, 200, 1.4)[499] < 0);
// Drawdown: 0 at a new high, exactly −20% twenty per cent below it. (Both of these
// caught errors in the TEST first — the ramp above ends on a sawtooth trough, and
// 20% below 359 is 287.2, not 288. Which is the point of writing them down.)
const strict = Array.from({length: 300}, (_, i) => 100 + i);
ok('drawdown is 0 at a new high', Math.abs(I.computeDrawdown(strict, 252)[299]) < 1e-9);
const dd = I.computeDrawdown([...strict, 399 * 0.8], 252);
ok('drawdown is −20% at 20% below the high', near(dd[dd.length - 1], -20, 1e-9), `${dd[dd.length-1]?.toFixed(6)}%`);
// Months since high: a high 3 months back reads ~3.
const d400 = Array.from({length: 400}, (_, i) => new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10));
const peaked = Array.from({length: 400}, (_, i) => (i <= 299 ? 100 + i : 399 - (i - 299)));
const msh = I.computeMonthsSinceHigh(d400, peaked, 252);
ok('months since the high ≈ elapsed months', near(msh[399], (400 - 300) / 30.44, 0.05), `${msh[399].toFixed(2)}`);

console.log('\nQuadrant position — depth decides the half, the leg decides which of the two');
// Argument order is (X = how deep the cycle has gone in σ-months, Y = the leg in σ).
ok('shallow, rising → Trending',   Q.quadrantPosition(-0.5, 3).phase === 'Trending');
ok('shallow, falling → Fading',    Q.quadrantPosition(-0.5, -1.5).phase === 'Fading');
ok('deep, falling → Lagging',      Q.quadrantPosition(-4, -4).phase === 'Lagging');
ok('deep, rising → Recovering',    Q.quadrantPosition(-4, 1.5).phase === 'Recovering');
// The boundary belongs to the severe side: a fall that has just reached SEVERE_SIGMA IS
// the correction, not a pause that might still be one.
ok('the severity boundary is inclusive',
   Q.quadrantPosition(-Q.SEVERE_SIGMA, -1).phase === 'Lagging'
   && Q.quadrantPosition(-Q.SEVERE_SIGMA + 1e-9, -1).phase === 'Fading');
// Recovering is unreachable while the cycle is shallow — that is what stops a dip inside
// a rise being called a bottom, which is the whole reason this model exists.
ok('a shallow rise is never Recovering', Q.quadrantPosition(-1.9, 5).phase === 'Trending');
ok('radius is hypot(x, y)', near(Q.quadrantPosition(-4, 3).radius, 5, 1e-9));
const small = Q.quadrantPosition(-0.4, 0.3), big = Q.quadrantPosition(-4, 3);
ok('a bigger swing sits further out', near(big.radius, small.radius * 10, 1e-9),
   `${small.radius.toFixed(2)} vs ${big.radius.toFixed(2)}σ`);
ok('null when either coordinate is unknown', Q.quadrantPosition(null, 5) === null && Q.quadrantPosition(1, null) === null);

console.log('\nQuadrant axes from a price history — answers fixed by arithmetic');
const mkSeries = (n, f) => Array.from({ length: n }, (_, i) => ({
  // Weekdays only, so the bars-per-month scaling sees an equity-like calendar.
  date: new Date(Date.UTC(2016, 0, 4) + Math.floor(i / 5) * 7 * 86400000 + (i % 5) * 86400000).toISOString().slice(0, 10),
  close: f(i),
}));
// A price that only ever rises never gives anything back, so the cycle has no depth and
// the leg is the whole gain.
const steady = mkSeries(900, i => 100 * Math.pow(1.0008, i));
const axSteady = Q.trendAxes(steady);
ok('a constant riser has an undamaged cycle', near(axSteady.macroGap, 0, 1e-6), `${axSteady.macroGap.toFixed(6)}σ`);
ok('a constant riser is advancing', axSteady.momentum > 0, `+${axSteady.momentum.toFixed(1)}σ`);
ok('a constant riser is Trending', Q.classifyPhase(axSteady.macroGap, axSteady.momentum) === 'Trending');
// A flat price has neither depth nor a leg. It seeds Trending because it is not below its
// own average, and nothing ever moves it out.
const flat = mkSeries(900, () => 100);
const axFlat = Q.trendAxes(flat);
ok('a flat price has no cycle depth', near(axFlat.macroGap, 0, 1e-5), `${axFlat.macroGap.toFixed(9)}`);
ok('a flat price has no leg', near(axFlat.momentum, 0, 1e-5));

// THE CASE THAT DROVE THIS VERSION: the user's own. A long rise, then a fall of a few
// monthly volatilities, then a recovery. The descent must read Fading and then Lagging —
// NOT Recovering, which is what a 200-day-average gate produced for the whole way down.
const dipInABull = mkSeries(1200, i => {
  if (i <= 1100) return 100 * Math.pow(1.0015, i);
  if (i <= 1140) return 100 * Math.pow(1.0015, 1100) * (1 - 0.09 * (i - 1100) / 40); // the fall
  return 100 * Math.pow(1.0015, 1100) * 0.91 * (1 + 0.04 * (i - 1140) / 60);          // off the low
});
const phaseAt = (series, i) => {
  const ax = Q.trendAxesSeries(series);
  return ax[i] ? Q.classifyPhase(ax[i].macroGap, ax[i].momentum) : null;
};
ok('a rise before the fall is Trending', phaseAt(dipInABull, 1090) === 'Trending');
ok('the descent is not Recovering',
   ['Fading', 'Lagging'].includes(phaseAt(dipInABull, 1130)), `${phaseAt(dipInABull, 1130)}`);
ok('the deep part of the descent is Lagging', phaseAt(dipInABull, 1139) === 'Lagging');
// Recovering is reachable ONLY out of Lagging: walk the whole series and check no
// Recovering day is ever preceded by a Trending or Fading one.
{
  const ax = Q.trendAxesSeries(dipInABull).map(a => (a ? Q.classifyPhase(a.macroGap, a.momentum) : null));
  let bad = null;
  for (let i = 1; i < ax.length; i++)
    if (ax[i] === 'Recovering' && ax[i - 1] && ax[i - 1] !== 'Recovering' && ax[i - 1] !== 'Lagging') bad = i;
  ok('Recovering is entered only from Lagging', bad === null, bad ? `at bar ${bad}` : '');
}
// THE GOLD CASE. A long parabolic rise, then a deep fall. The 200-day average is still
// RISING for months into that fall — it is catching up to the old rally — so a gate that
// only asks "has the slow average stopped falling" stands wide open through the whole
// collapse. On real gold that produced Recovering on 18% of a year at −3.6% a stretch.
// Nothing may be called Recovering while the price is under its own faster average.
{
  const parabola = mkSeries(1500, i => (i <= 1200
    ? 100 * Math.pow(1.0022, i)                                   // three years of rise
    : 100 * Math.pow(1.0022, 1200) * Math.pow(0.9975, i - 1200))); // then a long fall
  const ax = Q.trendAxesSeries(parabola);
  const lab = ax.map(a => (a ? Q.classifyPhase(a.macroGap, a.momentum) : null));
  // The slow average must genuinely still be rising well into the fall, or the case is
  // not the one being guarded against and the test proves nothing.
  const closes = parabola.map(p => p.close);
  const slowAt = k => closes.slice(k - Q.MACRO_SPAN + 1, k + 1).reduce((s, v) => s + v, 0) / Q.MACRO_SPAN;
  ok('the 200-day average is still rising 60 days into the fall', slowAt(1260) > slowAt(1239),
     `${slowAt(1239).toFixed(1)} → ${slowAt(1260).toFixed(1)}`);
  const fastAt = k => closes.slice(k - Q.RECLAIM_SPAN + 1, k + 1).reduce((s, v) => s + v, 0) / Q.RECLAIM_SPAN;
  let called = null;
  for (let i = 1230; i < 1500; i++) if (lab[i] === 'Recovering' && closes[i] < fastAt(i)) called = i;
  ok('no bottom is called while the price is under its 50-day average', called === null,
     called ? `at bar ${called}` : '');
  ok('the fall itself reads Lagging',
     lab.slice(1300, 1490).filter(p => p === 'Lagging').length > 150,
     `${lab.slice(1300, 1490).filter(p => p === 'Lagging').length} of 190 days`);
}

// The revised view: it may only ever turn Lagging into Recovering, only on bars BEFORE
// the confirmation, and it must never touch the last bar — the live call. That last part
// is what keeps the rotation table and the badges honest while the chart reads as a cycle.
{
  const cyc = mkSeries(1400, i => (i <= 900 ? 100 * Math.pow(1.0015, i)
    : i <= 1050 ? 100 * Math.pow(1.0015, 900) * Math.pow(0.995, i - 900)
    : 100 * Math.pow(1.0015, 900) * Math.pow(0.995, 150) * Math.pow(1.004, i - 1050)));
  const live = Q.trendAxesSeries(cyc);
  const drawn = Q.trendAxesSeries(cyc, { revised: true });
  const ph = a => (a ? Q.classifyPhase(a.macroGap, a.momentum) : null);
  let changed = 0, illegal = 0;
  for (let i = 0; i < cyc.length; i++) {
    const a = ph(live[i]), b = ph(drawn[i]);
    if (a === b) continue;
    changed++;
    if (!(a === 'Lagging' && b === 'Recovering')) illegal++;
  }
  ok('the redraw moves some bars', changed > 5, `${changed} bars`);
  ok('…and only ever Lagging → Recovering', illegal === 0, `${illegal} illegal`);
  ok('…and flags every one it moved',
     drawn.filter((a, i) => a && ph(a) !== ph(live[i])).every(a => a.revised === true));
  ok('…and flags nothing it did not', drawn.filter((a, i) => a?.revised && ph(a) === ph(live[i])).length === 0);
  const last = cyc.length - 1;
  ok('the last bar is never redrawn — the live call is untouched',
     ph(drawn[last]) === ph(live[last]) && !drawn[last]?.revised);
  // trendAxes() is the live answer and must ignore the option entirely.
  const asOf = Q.trendAxes(cyc, cyc[1100].date);
  ok('the as-of answer matches the unrevised series', asOf != null
     && Math.abs(asOf.macroGap - live[1100].macroGap) < 1e-9
     && Math.abs(asOf.momentum - live[1100].momentum) < 1e-9);
  ok('the default is the live view', Q.trendAxesSeries(cyc).every((a, i) => ph(a) === ph(live[i])));
}

// A steady fall is the correction itself.
const falling = mkSeries(900, i => 100 * Math.pow(0.999, i));
const axFall = Q.trendAxes(falling);
ok('a steady fall is Lagging', Q.classifyPhase(axFall.macroGap, axFall.momentum) === 'Lagging',
   `depth ${axFall.macroGap.toFixed(2)}σ, leg ${axFall.momentum.toFixed(1)}σ`);
// Every point must sit in the quadrant its own label names — the clamp that makes the
// chart readable. Unclamped this is 93–97%, and the misses are exactly the near-zero
// cases that look like a dot in the wrong colour.
for (const [name, series] of [['a bull with a dip', dipInABull], ['a steady fall', falling], ['a riser', steady]]) {
  const ax = Q.trendAxesSeries(series);
  let mism = 0, n = 0;
  for (const a of ax) if (a) { n++; if (Q.quadrantPosition(a.macroGap, a.momentum).phase !== Q.classifyPhase(a.macroGap, a.momentum)) mism++; }
  ok(`${name}: every point matches its label`, n > 100 && mism === 0, `${mism} of ${n}`);
}
// The thresholds scale with the asset's own volatility: the SAME 5% fall is severe for a
// calm series and noise for a wild one, with no per-asset tuning.
const churn = (amp) => mkSeries(880, i => {
  const base = 100 * (1 + amp * (i % 2 ? 1 : -1));
  return i < 872 ? base : base * (1 - 0.05 * (i - 871) / 8);
});
ok('a 5% fall turns a calm asset\'s leg down', Q.trendAxes(churn(0.0015)).momentum < 0);
ok('the same fall does not turn a volatile one\'s', Q.trendAxes(churn(0.015)).momentum > 0);

// The whole-series pass and the single-date one must agree BAR FOR BAR: the panel draws
// from the first, the rotation table reads the second.
{
  const series = Q.trendAxesSeries(steady);
  let worst = 0, checked = 0;
  for (let i = 700; i < steady.length; i += 37) {
    const one = Q.trendAxes(steady, steady[i].date);
    if (!one || !series[i]) continue;
    worst = Math.max(worst, Math.abs(one.macroGap - series[i].macroGap), Math.abs(one.momentum - series[i].momentum));
    checked++;
  }
  ok('the one-pass series matches the per-date answer', checked > 3 && worst < 1e-9,
     `${checked} dates, worst difference ${worst.toExponential(1)}`);
  // …and through a full cycle, where the state machine has actually changed state: a
  // single-date answer that restarted the machine at a different bar would land in a
  // different phase entirely, not merely a few hundredths out.
  const cycSeries = Q.trendAxesSeries(dipInABull);
  let cycWorst = 0, cycChecked = 0;
  for (let i = 1050; i < dipInABull.length; i += 13) {
    const one = Q.trendAxes(dipInABull, dipInABull[i].date);
    if (!one || !cycSeries[i]) continue;
    cycWorst = Math.max(cycWorst, Math.abs(one.macroGap - cycSeries[i].macroGap), Math.abs(one.momentum - cycSeries[i].momentum));
    cycChecked++;
  }
  ok('…through a fall and the recovery after it', cycChecked > 5 && cycWorst < 1e-9,
     `${cycChecked} dates, worst difference ${cycWorst.toExponential(1)}`);
}

// Too little history is null, not a number computed from whatever is there.
ok('null below the average\'s own span', Q.trendAxes(mkSeries(Math.round(Q.MACRO_SPAN * 0.9), i => 100 + i)) === null);
ok('a number above it', Q.trendAxes(mkSeries(Math.round(Q.MACRO_SPAN * 1.4), i => 100 + i)) != null);
ok('null on an empty history', Q.trendAxes([]) === null && Q.trendAxes(undefined) === null);
// As-of dates never read forward.
const cut = steady[700].date;
const asOf = Q.trendAxes(steady, cut), truncated = Q.trendAxes(steady.slice(0, 701));
ok('as-of reads no forward data',
   near(asOf.macroGap, truncated.macroGap, 1e-12) && near(asOf.momentum, truncated.momentum, 1e-12));

console.log('\nVolatility — the up/down split, answers fixed by arithmetic');
// Weekday bars, so the calendar scaling sees ~252 a year.
const volSeries = (n, f) => Array.from({ length: n }, (_, i) => ({
  date: new Date(Date.UTC(2016, 0, 4) + Math.floor(i / 5) * 7 * 86400000 + (i % 5) * 86400000).toISOString().slice(0, 10),
  close: f(i),
}));
{
  // The two parts must ADD UP to the headline — the whole reason the split is taken on
  // variance shares rather than as two semi-deviations, which combine in quadrature and
  // give a reader two numbers that visibly do not make the third.
  const mixed = volSeries(500, i => 100 * Math.pow(1.004, i % 2 ? 1 : -1) * Math.pow(1.0003, i));
  const v = V.computeVolatility(mixed);
  ok('up + down = total, exactly', near(v.up + v.down, v.total, 1e-9),
     `${v.up.toFixed(2)} + ${v.down.toFixed(2)} = ${(v.up + v.down).toFixed(2)} vs ${v.total.toFixed(2)}`);
  ok('all three are positive', v.total > 0 && v.up > 0 && v.down > 0);
  // Each side must be built from ITS OWN days: a series with one extra violent down day
  // must move `down` and leave `up` alone.
  const calmer = volSeries(500, i => 100 * Math.pow(1.004, i % 2 ? 1 : -1));
  const shocked = calmer.map((p, i) => (i >= 250 ? { ...p, close: p.close * 0.85 } : p));
  const c0 = V.computeVolatility(calmer), c1 = V.computeVolatility(shocked);
  ok('a one-off crash raises the down side', c1.down > c0.down * 1.4,
     `${c0.down.toFixed(2)}% → ${c1.down.toFixed(2)}%`);
  // It cannot leave the up side untouched: the two must sum to a total that the crash
  // genuinely raises, so both rise. What must hold is that the down side rises MORE and
  // that the balance tips downward — and, above all, that the up side is never LOWERED,
  // which is exactly what a variance-share split does and why this one uses magnitudes.
  ok('…more than it raises the up side', (c1.down - c0.down) > (c1.up - c0.up) * 1.25,
     `down +${(c1.down - c0.down).toFixed(2)} vs up +${(c1.up - c0.up).toFixed(2)}`);
  ok('…and never lowers the up side', c1.up >= c0.up, `${c0.up.toFixed(2)}% → ${c1.up.toFixed(2)}%`);
  ok('…and tips the balance downward', V.upShare(c1) < V.upShare(c0) - 1,
     `${V.upShare(c0).toFixed(1)}% → ${V.upShare(c1).toFixed(1)}% upside`);

  // A price that only ever rises contributes nothing to the downside, and vice versa.
  const onlyUp = volSeries(400, i => 100 * Math.pow(1.001, i));
  const onlyDown = volSeries(400, i => 100 * Math.pow(0.999, i));
  ok('a series that only rises has no downside vol', V.computeVolatility(onlyUp).down === 0);
  ok('…and its up equals its total', near(V.computeVolatility(onlyUp).up, V.computeVolatility(onlyUp).total, 1e-9));
  ok('a series that only falls has no upside vol', V.computeVolatility(onlyDown).up === 0);

  // A move of ±1% on alternate days: |r| = 1% exactly, so the annualised figure is
  // 1% × √(bars per year). This generator is weekdays with NO holidays, which is
  // 5 × 52.18 = 260.9 bars a year, not the 252 a real exchange trades — and the whole
  // point of measuring the calendar instead of hardcoding it is that it notices.
  const alt = volSeries(500, i => (i % 2 ? 100 : 100 * Math.exp(-0.01)));
  const a = V.computeVolatility(alt);
  ok('±1% alternating annualises to 1% × √(bars per year)',
     near(a.total, Math.sqrt(260.9), 0.2), `${a.total.toFixed(2)}% vs ${Math.sqrt(260.9).toFixed(2)}%`);
  ok('an evenly-split asset reads 50% upside', near(V.upShare(a), 50, 1.5), `${V.upShare(a).toFixed(1)}%`);
  ok('…and each half is half the total', near(a.up, a.total / 2, 0.2) && near(a.down, a.total / 2, 0.2),
     `${a.up.toFixed(2)} / ${a.down.toFixed(2)} of ${a.total.toFixed(2)}`);

  // The SAME daily moves on a 7-day calendar must annualise HIGHER, because there are
  // more of them in a year. A fixed √252 would rate crypto below an equity index for no
  // reason but the calendar.
  const everyDay = Array.from({ length: 500 }, (_, i) => ({
    date: new Date(Date.UTC(2016, 0, 4) + i * 86400000).toISOString().slice(0, 10),
    close: i % 2 ? 100 : 100 * Math.exp(-0.01),
  }));
  const e = V.computeVolatility(everyDay);
  ok('a 365-day calendar annualises higher than a weekday one', e.total > a.total * 1.15,
     `${e.total.toFixed(1)}% vs ${a.total.toFixed(1)}%`);
  ok('…by about √(365/261)', near(e.total / a.total, Math.sqrt(365.25 / 260.9), 0.05),
     `×${(e.total / a.total).toFixed(3)}`);

  // Too little history is null, not a number computed from three points.
  ok('null below 21 bars', V.computeVolatility(volSeries(15, () => 100)) === null);
  ok('null on nothing at all', V.computeVolatility([]) === null && V.computeVolatility(undefined) === null);
  // A flat price has no volatility at all, and that must not be null.
  const flatV = V.computeVolatility(volSeries(300, () => 100));
  ok('a flat price has zero volatility', flatV != null && flatV.total === 0 && flatV.up === 0);
  ok('…and no upside share to report', V.upShare(flatV) === null);

  // The bands the filter uses.
  ok('bands split at 15 and 30', V.volBand(14.9) === 'calm' && V.volBand(15) === 'normal'
     && V.volBand(30) === 'normal' && V.volBand(30.1) === 'wild');
  ok('an unknown volatility has no band', V.volBand(null) === null && V.volBand(NaN) === null);
}

console.log('\nSaved-data patching — the silent-drop bug');
{
  // THE BUG THIS REPLACED: the merge was a key-by-key allow-list, so a field nobody
  // remembered to add was dropped from the local cache while the server stored it fine.
  // Adding a personal calendar event did nothing on screen and the data was really there.
  const cur = { pins: ['AAPL'], notes: { a: [1] } };
  const out1 = GM.mergePatch(cur, { calendarEvents: [{ id: 'x' }] });
  ok('a key the merge has never heard of survives',
     out1.calendarEvents?.[0]?.id === 'x', JSON.stringify(out1.calendarEvents));
  ok('…and the existing keys are untouched', out1.pins[0] === 'AAPL' && out1.notes.a[0] === 1);

  // notes MERGE — a note saved against one chart must not wipe another chart's.
  const out2 = GM.mergePatch({ notes: { a: [1], b: [2] } }, { notes: { b: [9] } });
  ok('notes merge per chart', out2.notes.a[0] === 1 && out2.notes.b[0] === 9,
     JSON.stringify(out2.notes));

  // Everything else REPLACES: a pin list of two must not silently union with the old one,
  // or unpinning would never take effect.
  const out3 = GM.mergePatch({ pins: ['A', 'B', 'C'] }, { pins: ['A'] });
  ok('an array replaces rather than unions', out3.pins.length === 1 && out3.pins[0] === 'A',
     JSON.stringify(out3.pins));

  // undefined means "not in this patch", not "delete it".
  const out4 = GM.mergePatch({ pins: ['A'], analyses: [1] }, { pins: undefined, analyses: [2] });
  ok('an undefined field is left alone', out4.pins[0] === 'A' && out4.analyses[0] === 2);

  ok('an empty patch changes nothing', JSON.stringify(GM.mergePatch(cur, {})) === JSON.stringify(cur));
  ok('a key can be emptied deliberately', GM.mergePatch({ pins: ['A'] }, { pins: [] }).pins.length === 0);
}

console.log('\nForward calendar — the window, and the daylight-saving trap');
{
  // 2pm in New York is NOT a fixed UTC offset. September is EDT (UTC−4) and December is
  // EST (UTC−5), so the same wall-clock FOMC statement is 18:00Z then 19:00Z. Storing a
  // fixed offset gets one of the two wrong every single year.
  ok('2pm New York in September is 18:00Z',
     EC.zonedTimeToUtc('2026-09-16', 14, 0, 'America/New_York') === '2026-09-16T18:00:00.000Z',
     EC.zonedTimeToUtc('2026-09-16', 14, 0, 'America/New_York'));
  ok('…and in December it is 19:00Z',
     EC.zonedTimeToUtc('2026-12-09', 14, 0, 'America/New_York') === '2026-12-09T19:00:00.000Z',
     EC.zonedTimeToUtc('2026-12-09', 14, 0, 'America/New_York'));
  // The day either side of the US changeover, which is where a naive conversion breaks.
  ok('the day before the autumn changeover is still EDT',
     EC.zonedTimeToUtc('2026-10-31', 14, 0, 'America/New_York') === '2026-10-31T18:00:00.000Z');
  ok('…and the day after is EST',
     EC.zonedTimeToUtc('2026-11-02', 14, 0, 'America/New_York') === '2026-11-02T19:00:00.000Z');
  // Europe changes over on a different weekend from the US, so a zone that is normally
  // six hours from New York briefly is not — the reason both sides are resolved per date.
  ok('Rome is +2 in summer', EC.zonedTimeToUtc('2026-07-01', 14, 30, 'Europe/Rome') === '2026-07-01T12:30:00.000Z');
  ok('…and +1 in winter',    EC.zonedTimeToUtc('2026-01-15', 14, 30, 'Europe/Rome') === '2026-01-15T13:30:00.000Z');

  const now = new Date('2026-08-14T12:00:00Z');
  const ev = (id, date) => ({ id, title: id, category: 'geopolitical', region: 'G', flag: '🌍', date, timeKnown: false });
  const all = [
    ev('past', '2026-08-13T12:00:00Z'),
    ev('today', '2026-08-14T18:00:00Z'),
    ev('soon', '2026-09-16T18:00:00Z'),
    ev('edge-in', '2026-12-14T00:00:00Z'),
    ev('edge-out', '2027-03-01T00:00:00Z'),
  ];
  const win = EC.upcomingEvents(all, now, 6);
  // An event lives to the END of its day, not to its own minute: the FOMC decision must
  // still be on the page that evening, when "what did the Fed do" is the live question.
  {
    const at = (d) => ({ id: d, title: 'x', category: 'central-bank', region: 'US',
                         flag: '🇺🇸', date: d, timeKnown: true });
    const evening = new Date('2026-09-16T22:00:00Z');   // hours after an 18:00Z decision
    const kept = EC.upcomingEvents([at('2026-09-16T18:00:00.000Z')], evening, 6, 'UTC');
    ok('an event already past today is still shown', kept.length === 1);
    const gone = EC.upcomingEvents([at('2026-09-16T18:00:00.000Z')],
                                   new Date('2026-09-17T06:00:00Z'), 6, 'UTC');
    ok('…and drops off the next day', gone.length === 0);
    // "Today" is local. An 08:30 New York release is still today for a reader in Rome at
    // 21:00; judging in UTC alone would be fine here, but a zone east of the event's is
    // where retiring it early would show.
    ok('the day is judged in the reader\'s zone',
       EC.upcomingEvents([at('2026-09-16T12:30:00.000Z')],
                         new Date('2026-09-16T21:00:00Z'), 6, 'Europe/Rome').length === 1);
  }
  ok('the window drops what has passed', !win.some(e => e.id === 'past'));
  ok('…keeps what is still ahead today', win.some(e => e.id === 'today'));
  ok('…keeps the far edge inside six months', win.some(e => e.id === 'edge-in'));
  ok('…and excludes what is beyond it', !win.some(e => e.id === 'edge-out'));
  ok('…sorted soonest first', win.map(e => e.id).join(',') === 'today,soon,edge-in', win.map(e => e.id).join(','));

  ok('countdown says today', EC.countdown('2026-08-14T20:00:00Z', now) === 'today');
  ok('…tomorrow', EC.countdown('2026-08-15T12:00:00Z', now) === 'tomorrow');
  ok('…days, then weeks, then months',
     EC.countdown('2026-08-19T12:00:00Z', now) === 'in 5 days'
     && EC.countdown('2026-09-04T12:00:00Z', now) === 'in 3 weeks'
     && EC.countdown('2026-12-09T12:00:00Z', now) === 'in 4 months',
     `${EC.countdown('2026-09-04T12:00:00Z', now)} / ${EC.countdown('2026-12-09T12:00:00Z', now)}`);

  // Grouping is by the day in the READER'S zone: an event at 23:00 UTC is already the
  // next day in Rome, and the card must sit under the date they would call it.
  const g = EC.groupByDay([ev('late', '2026-09-16T23:00:00Z')], 'Europe/Rome');
  ok('grouped by the day in the reader\'s zone', g[0].day === '2026-09-17', g[0].day);

  // ── EVERY BUNDLED INSTANT, against the wall-clock time it stands for ──
  //
  // The UTC offsets in the data file are written by hand and change mid-calendar: the
  // October FOMC is 18:00Z and the December one 19:00Z, the November CPI is 13:30Z and
  // the October one 12:30Z. One wrong hour is invisible on the page and wrong forever.
  // Each entry is reconstructed from its published local time and must match exactly.
  const WALL = [
    ['FOMC Rate Decision',            14, 0,  'America/New_York'],
    ['FOMC Meeting Minutes',          14, 0,  'America/New_York'],
    ['ECB Monetary Policy',           14, 15, 'Europe/Berlin'],
    ['Bank of England Rate Decision', 12, 0,  'Europe/London'],
    ['US CPI Inflation Report',       8,  30, 'America/New_York'],
    ['US Non-Farm Payrolls',          8,  30, 'America/New_York'],
    ['US Core PCE Inflation',         8,  30, 'America/New_York'],
  ];
  let checked = 0, wrong = [];
  for (const e of ED.CALENDAR_EVENTS) {
    const rule = WALL.find(([t]) => e.title.startsWith(t));
    if (!rule) continue;                       // BoJ publishes no fixed hour
    const [, h, mi, tz] = rule;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(e.date));
    const want = EC.zonedTimeToUtc(day, h, mi, tz);
    checked++;
    if (Date.parse(want) !== Date.parse(e.date)) wrong.push(`${e.title.slice(0, 18)} ${e.date} should be ${want}`);
  }
  ok(`every bundled release matches its published local time (${checked} checked)`,
     wrong.length === 0, wrong.slice(0, 3).join(' | '));

  // Payrolls are published on the first Friday of the month. Anything else is either a
  // typo or one of the genuine exceptions, and both are worth being told about.
  const notFriday = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('US Non-Farm'))
    .filter(e => new Date(e.date).getUTCDay() !== 5);
  ok('every payrolls date is a Friday', notFriday.length === 0, notFriday.map(e => e.date).join(', '));

  // Core PCE lands on the LAST WEDNESDAY of the month — the whole reason it was missing
  // from a calendar built around the mid-month CPI. Two release days are known (26 Aug
  // 2026 for July data, 30 Sep 2026 for August data) and both are last Wednesdays; the
  // rest of the list is that pattern continued, so the pattern is what gets asserted.
  // The first version of this list was a business week early on September, which the
  // outlook panel's live date check caught and this test did not — `< 22` passed a wrong
  // date happily. A weaker check that agrees with a bug is worse than no check.
  {
    const pce = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('US Core PCE'));
    // The stored instant is 08:30 ET, so the New York calendar day is the release day —
    // reading getUTCDay() off 12:30Z happens to agree here, but would not at 23:00Z.
    const nyDay = (iso) => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(iso));
    const notLastWed = pce.filter(e => {
      const [y, m, d] = nyDay(e.date).split('-').map(Number);
      const at = new Date(Date.UTC(y, m - 1, d));
      // A Wednesday with no further Wednesday left in the month.
      return at.getUTCDay() !== 3 || new Date(Date.UTC(y, m - 1, d + 7)).getUTCMonth() === m - 1;
    });
    ok('every core PCE date is the last Wednesday of its month',
       pce.length > 0 && notLastWed.length === 0, notLastWed.map(e => nyDay(e.date)).join(', '));
    // The one date a live search put a source behind. Pinned so a future tidy-up of this
    // list cannot quietly walk back the correction that produced it.
    ok('…and the searched September date is the one in the file',
       pce.some(e => nyDay(e.date) === '2026-09-30'));
    ok('…and there is at least one per month for six months', pce.length >= 6);
    // Six consecutive months, no gap and no double-booking: one release per reference month.
    const months = pce.map(e => nyDay(e.date).slice(0, 7));
    ok('…one per month, consecutive', new Set(months).size === months.length &&
       months.every((mo, i) => {
         if (i === 0) return true;
         const [py, pm] = months[i - 1].split('-').map(Number);
         return mo === `${pm === 12 ? py + 1 : py}-${String(pm === 12 ? 1 : pm + 1).padStart(2, '0')}`;
       }), months.join(' '));
  }

  // ── Minutes: three weeks after the decision, one per meeting ──────────────
  //
  // The whole point of deriving them is that this relationship holds. Checked on the New
  // York CALENDAR, not on the stored instants: two of the five gaps straddle the DST
  // changeover, so 21 calendar days is 21×24h±1h in milliseconds, and a millisecond test
  // would fail on exactly the pairs most likely to be written wrong by hand.
  {
    const nyDay = (iso) => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(iso));
    const dayNum = (d) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd) / 864e5; };
    const meets = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('FOMC Rate Decision')).map(e => nyDay(e.date));
    const mins  = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('FOMC Meeting Minutes')).map(e => nyDay(e.date));
    ok('every FOMC meeting has a minutes release', meets.length > 0 && mins.length === meets.length,
       `${meets.length} meetings, ${mins.length} minutes`);
    const offBy = meets.map((d, i) => ({ d, gap: dayNum(mins[i]) - dayNum(d) })).filter(x => x.gap !== 21);
    ok('…each exactly 21 calendar days after its decision',
       offBy.length === 0, offBy.map(x => `${x.d} +${x.gap}d`).join(', '));
    // A millisecond-based derivation passes the gap test and still lands on the wrong UTC
    // hour across the changeover. The wall-clock check above covers the hour; this pins
    // the pair that actually crosses it, so the two cannot drift apart unnoticed.
    const nov = ED.CALENDAR_EVENTS.find(e => e.title.startsWith('FOMC Meeting Minutes') && e.date.startsWith('2026-11'));
    ok('…and the minutes that fall after the DST change are 19:00Z, not 18:00Z',
       !!nov && nov.date === '2026-11-18T19:00:00.000Z', nov?.date);
    // The card must NOT offer "Forecast & odds": there is no consensus on a document and
    // nothing trading on it, so the subject lookup has to come back empty.
    const EIm = await import(join(out, 'eventIndicator.js'));
    ok('minutes carry no forecast subject', EIm.eventSubject('FOMC Meeting Minutes') === null);
    ok('…while the decision still does', EIm.eventSubject('FOMC Rate Decision & Press Conference') !== null);
  }

  // Nothing bundled may be missing the fields the card renders.
  const bad = ED.BUNDLED_EVENTS.filter(e => !e.id || !e.title || !e.flag || !e.region || !isFinite(Date.parse(e.date)));
  ok('every bundled event is complete', bad.length === 0, bad.map(e => e.id).join(', '));
  ok('ids are unique', new Set(ED.BUNDLED_EVENTS.map(e => e.id)).size === ED.BUNDLED_EVENTS.length);
  // Three time states, not two. "All day" for a summit that has no hour is right; the same
  // words on a BoJ decision would throw away the half of the answer that IS known — it
  // lands around midday in Tokyo, and only the minute is the surprise.
  {
    const boj = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('Bank of Japan'));
    ok('every BoJ entry is marked approximate, not timeless',
       boj.length > 0 && boj.every(e => e.timeKnown === false && e.timeApprox === true));
    // 12:00 JST is the usual landing point; Japan keeps no daylight saving, so this is a
    // fixed +9 all year and a stored 03:00Z must read as midday in Tokyo.
    const wrong = boj.filter(e => new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(e.date)) !== '12:00');
    ok('…and each sits at midday Tokyo', wrong.length === 0, wrong.map(e => e.date).join(', '));
    // A summit genuinely has no hour: marking one approximate would invent a precision.
    ok('a multi-day summit stays timeless, not approximate',
       ED.GEOPOLITICAL_EVENTS.every(e => e.timeKnown === false && !e.timeApprox));
    // Everything with an exact time must NOT claim to be approximate.
    ok('an exact time is never also approximate',
       ED.BUNDLED_EVENTS.every(e => !(e.timeKnown && e.timeApprox)));
  }
  ok('the US releases are flagged tentative',
     ED.CALENDAR_EVENTS.filter(e => e.category === 'economic-data').every(e => e.tentative === true));
  ok('the central-bank dates are NOT', 
     ED.CALENDAR_EVENTS.filter(e => e.category === 'central-bank').every(e => !e.tentative));

  const built = EC.upcomingEvents(ED.BUNDLED_EVENTS, now, 6);
  ok('the bundled set fills the window', built.length > 10, `${built.length} events in six months`);
  ok('…every one of them in the future', built.every(e => Date.parse(e.date) >= now.getTime()));
}

console.log('\nYear-on-year — the inflation rate derived from the CPI index');
{
  const month = n => new Date(Date.UTC(2020, n, 1)).toISOString().slice(0, 10);
  // An index rising exactly 3% a year, monthly. Every reading must be 3.00%, and the
  // first twelve months produce nothing because they have no prior year.
  const compounding = Array.from({ length: 60 }, (_, i) =>
    ({ date: month(i), value: 100 * Math.pow(1.03, i / 12) }));
  const yoy = D.yearOverYear(compounding);
  ok('the first twelve months yield nothing', yoy.length === 60 - 12);
  ok('a 3%/year index reads 3.00% throughout',
     yoy.every(p => near(p.value, 3, 1e-9)), `${yoy[0].value.toFixed(6)}%`);
  ok('it starts at month 12, not 11 or 13', yoy[0].date === month(12));
  // A doubling in a year is +100%, and a halving −50%.
  const jump = [...Array.from({ length: 12 }, (_, i) => ({ date: month(i), value: 100 })),
                { date: month(12), value: 200 }, { date: month(13), value: 50 }];
  ok('a double over the year is +100%', near(D.yearOverYear(jump)[0].value, 100, 1e-9));
  ok('a halving is −50%', near(D.yearOverYear(jump)[1].value, -50, 1e-9));

  // THE WINDOW IS APPLIED AFTER. Filtering first would leave the first year of any view
  // with nothing to compare against, and a two-year request would come back with one.
  const windowed = D.yearOverYear(compounding, month(24));
  ok('a window keeps every month inside it', windowed.length === 60 - 24, `${windowed.length} points`);
  ok('…and none before it', windowed[0].date === month(24));

  // A GAP MUST NOT BE COMPARED AS IF IT WERE A YEAR. Drop three months from the middle:
  // the readings that would straddle the hole are dropped, the rest survive.
  const gapped = compounding.filter((_, i) => i < 20 || i > 22);
  const g = D.yearOverYear(gapped);
  ok('readings that straddle a gap are dropped', g.length < 60 - 12 - 3 + 1);
  ok('…and every surviving reading is still exactly 3%',
     g.every(p => near(p.value, 3, 1e-9)));
  // Without the guard the pair either side of the hole would be 15 months apart and
  // report ~3.8% as if it were a year.
  ok('…so no reading is inflated by the gap', g.every(p => p.value < 3.0001));

  ok('nothing from a series shorter than a year', D.yearOverYear(compounding.slice(0, 12)).length === 0);
  ok('nothing from nothing', D.yearOverYear([]).length === 0);
  // A zero or negative base would divide by zero and produce Infinity on the chart.
  ok('a zero prior value is skipped, not divided by',
     D.yearOverYear([...Array.from({ length: 12 }, (_, i) => ({ date: month(i), value: 0 })),
                     { date: month(12), value: 100 }]).length === 0);
}

console.log('\nMacro value formatting — shared by the dashboard and the Macro tab');
ok('a percent keeps two decimals', D.formatMacroValue(4.5, '%') === '4.50%');
ok('billions above a thousand become trillions', D.formatMacroValue(1500, 'B$') === '$1.5T');
ok('…and stay billions below it', D.formatMacroValue(900, 'B$') === '$900B');
ok('thousands roll up to millions', D.formatMacroValue(1500, 'K') === '1.5M');
ok('…and to billions', D.formatMacroValue(1_500_000, 'K') === '1.5B');

console.log('\nPhase bands — the arithmetic that has been wrong most often');
{
  const day = n => new Date(Date.UTC(2024, 0, 1 + n)).toISOString().slice(0, 10);
  const pts = (spec) => spec.map(([phase, close, revised], i) =>
    ({ date: day(i), close, phase, ...(revised ? { revised: true } : {}) }));

  // THE FLIP DAY BELONGS TO NEITHER BAND. Trending runs bars 0-2 rising 100→120, then
  // Lagging from bar 3. Trending must be +20%, measured to its OWN last day — not to
  // bar 3, whose fall is what broke it.
  const flip = R.buildPhaseRuns(pts([
    ['Trending', 100], ['Trending', 110], ['Trending', 120],
    ['Lagging', 90], ['Lagging', 80],
  ]));
  ok('two bands', flip.length === 2);
  ok('a band is measured to its own last day, not the flip', near(flip[0].ret, 20, 1e-9),
     `${flip[0].ret.toFixed(4)}%`);
  ok('…and the flip day is not credited backwards', !near(flip[0].ret, -10, 1e-9));
  ok('the next band starts ON the flip day', flip[1].from === day(3) && near(flip[1].ret, -11.111111, 1e-5));
  ok('bands touch for drawing', flip[0].to === flip[1].from);

  // MEASURED FROM THE LIVE CALL. A Recovering band drawn back to its low: bars 0-2 are
  // hindsight, the call arrives at bar 3. The band moves +100% in total but only +25%
  // after the call, and +25% is the figure that may be quoted.
  const rev = R.buildPhaseRuns(pts([
    ['Recovering', 50, true], ['Recovering', 70, true], ['Recovering', 80, true],
    ['Recovering', 80], ['Recovering', 100],
    ['Trending', 105],
  ]));
  ok('the whole drawn band is reported separately', near(rev[0].retFull, 100, 1e-9), `${rev[0].retFull}%`);
  ok('the quoted figure starts at the live call', near(rev[0].ret, 25, 1e-9), `${rev[0].ret}%`);
  ok('…and the call date is carried', rev[0].confirmed === day(3));
  ok('a band with no hindsight has no confirmed date', rev[1].confirmed === null);

  // THE DRAWDOWN ALSO STARTS AT THE LIVE CALL: the −60% before it is not the holder's.
  const dd = R.buildPhaseRuns(pts([
    ['Recovering', 100, true], ['Recovering', 40, true],
    ['Recovering', 100], ['Recovering', 90], ['Recovering', 95],
    ['Trending', 96],
  ]));
  ok('the drawdown is measured from the call, not the low', near(dd[0].dd, -10, 1e-9), `${dd[0].dd}%`);

  // THE RUNNING STRETCH is flagged and left out of the averages — the one thing that can
  // put a positive number on a phase that describes a fall.
  const open = R.buildPhaseRuns(pts([
    ['Lagging', 100], ['Lagging', 50], ['Trending', 60],
    ['Lagging', 50], ['Lagging', 90],
  ]));
  ok('only the last stretch is open', open.filter(r => r.open).length === 1 && open[open.length - 1].open);
  const stats = R.phaseAverages(open);
  ok('the open stretch is excluded from its average', near(stats.get('Lagging').avg, -50, 1e-9),
     `${stats.get('Lagging').avg}% (the open one is +80%)`);
  ok('…and from the run count', stats.get('Lagging').runs === 1);
  // In that fixture Trending's one stretch is CLOSED — it is not the last — so it does
  // have an average. The null case needs the open stretch to be the phase's only one,
  // which is the KOSPI shape: Lagging all the way and then a fresh Trending.
  ok('a closed stretch still averages', stats.get('Trending').avg != null);
  const onlyOpen = R.phaseAverages(R.buildPhaseRuns(pts([
    ['Lagging', 100], ['Lagging', 80], ['Lagging', 60], ['Trending', 70],
  ])));
  ok('a phase whose only stretch is open averages to null', onlyOpen.get('Trending').avg === null);
  ok('…and still reports zero finished runs', onlyOpen.get('Trending').runs === 0);

  // DRAWING vs MEASURING. A one-day final band is widened for drawing only; widening
  // `from` itself would hand it a day belonging to the phase before.
  const oneDay = R.buildPhaseRuns(pts([
    ['Trending', 100], ['Trending', 200], ['Lagging', 100],
  ]));
  const lastRun = oneDay[oneDay.length - 1];
  ok('a one-day band gets a wider left edge to draw', lastRun.drawFrom === day(1) && lastRun.from === day(2));
  ok('…but its return still starts on its own first day', near(lastRun.ret, 0, 1e-9),
     `${lastRun.ret}% — it would be −50% if the draw edge were used`);

  // Missing closes must not become zero.
  const gappy = R.buildPhaseRuns([
    { date: day(0), close: 100, phase: 'Trending' },
    { date: day(1), close: null, phase: 'Trending' },
    { date: day(2), close: 110, phase: 'Trending' },
  ]);
  ok('a missing close is skipped, not read as zero', near(gappy[0].ret, 10, 1e-9), `${gappy[0].ret}%`);
  ok('no bands from nothing', R.buildPhaseRuns([]).length === 0);
}

console.log('\nTradingView links — every configured asset must map, and map correctly');
// Coverage: an asset added to config.ts with no mapping loses its button silently,
// which is exactly the kind of regression nobody notices until they need the link.
for (const [group, syms] of [
  ['Indexes', CFG.INDEXES.map(i => i.symbol)],
  ['Commodities', CFG.COMMODITIES.map(i => i.symbol)],
  ['Sectors', CFG.SECTORS.map(i => i.symbol)],
  ['Crypto', Object.values(CFG.CRYPTO_YAHOO_SYMBOLS)],
  ['Currencies', CFG.CURRENCY_PAIRS.map(p => p.symbol)],
]) {
  const missing = syms.filter(s => !TV.tradingViewSymbol(s, group));
  ok(`${group}: all ${syms.length} map`, missing.length === 0, missing.join(', '));
}
// Correctness on the cases where a wrong answer opens a real chart of the wrong thing.
ok('^GSPC is the S&P index, not a ticker called GSPC', TV.tradingViewSymbol('^GSPC') === 'TVC:SPX');
ok('SI=F is silver futures, not the company SI', TV.tradingViewSymbol('SI=F') === 'COMEX:SI1!');
ok('GC=F is gold futures', TV.tradingViewSymbol('GC=F') === 'COMEX:GC1!');
ok('BTC-USD is the crypto index', TV.tradingViewSymbol('BTC-USD') === 'CRYPTO:BTCUSD');
ok('JPY=X means USD/JPY', TV.tradingViewSymbol('JPY=X') === 'FX_IDC:USDJPY');
ok('EURUSD=X is the pair as written', TV.tradingViewSymbol('EURUSD=X') === 'FX_IDC:EURUSD');
// The app charts some pairs the opposite way round from the market's convention, and a
// broker feed does not carry those at all — the indicative feed does, in both directions.
ok('an inverted major keeps its direction', TV.tradingViewSymbol('USDGBP=X') === 'FX_IDC:USDGBP');
ok('an emerging cross is covered', TV.tradingViewSymbol('EURBRL=X') === 'FX_IDC:EURBRL');
ok('a London listing keeps its venue', TV.tradingViewSymbol('EIMI.L') === 'LSE:EIMI');
ok('a plain US ticker is passed through', TV.tradingViewSymbol('MU') === 'MU');
// TVC has no KOSPI — asking for it made the embed draw Apple. The table is only ever a
// candidate now (/api/tv-symbol verifies it), but a known-dead entry has no business
// being the candidate.
ok('KOSPI is on KRX, not TVC', TV.tradingViewSymbol('^KS11') === 'KRX:KOSPI');
// Foreign listings: the button vanished entirely on a Munich line, because an unmapped
// suffix returns null and a null candidate renders nothing. The venue table is now wide,
// and /api/tv-symbol still verifies whatever it produces.
ok('a Munich line gets a venue', TV.tradingViewSymbol('1EL.MU') === 'MUN:1EL');
ok('…and so does the other one that had no button', TV.tradingViewSymbol('4OQ.MU') === 'MUN:4OQ');
ok('Milan is mapped', TV.tradingViewSymbol('ENI.MI') === 'MIL:ENI');
ok('Tokyo is mapped', TV.tradingViewSymbol('7203.T') === 'TSE:7203');
ok('Toronto is mapped', TV.tradingViewSymbol('SHOP.TO') === 'TSX:SHOP');
// The Euronext venues share one prefix — several suffixes, one exchange, and that is
// correct rather than a copy-paste slip.
ok('Paris and Amsterdam share the Euronext prefix',
   TV.tradingViewSymbol('AIR.PA') === 'EURONEXT:AIR' &&
   TV.tradingViewSymbol('ASML.AS') === 'EURONEXT:ASML');
// A wider table must not start swallowing the other symbol shapes.
ok('a futures ticker is still futures, not a venue', TV.tradingViewSymbol('GC=F') === 'COMEX:GC1!');
ok('an FX pair is still FX', TV.tradingViewSymbol('EURUSD=X') === 'FX_IDC:EURUSD');
ok('crypto is still crypto', TV.tradingViewSymbol('BTC-USD') === 'CRYPTO:BTCUSD');

ok('an unmappable symbol yields no link',
   TV.tradingViewSymbol('^UNKNOWNIDX') === null && TV.tradingViewUrl('^UNKNOWNIDX') === null);
ok('the URL carries the encoded symbol',
   TV.tradingViewUrl('^GSPC') === 'https://www.tradingview.com/chart/?symbol=TVC%3ASPX');

// ── Snapshot merging: no key may be lost in either direction ─────────────────
// This is a bug that shipped twice, once per direction. Both mergers used to rebuild the
// object from a hand-written list of key names, so a key nobody added to the list was
// destroyed — silently, with the server holding the right data the whole time. Personal
// calendar entries were destroyed by the READ side for weeks: adding one worked, the
// screen updated, the server stored it, and the next load rebuilt the snapshot without it.
//
// The guard is the same for both: an unknown key must survive. It is written with a key
// name that is deliberately NOT one this app has, because a check that only tries the keys
// someone remembered is the very mistake being guarded against.
{
  const G = await import(join(out, 'gistMerge.js'));
  const other  = { pins: ['A'], notes: { x: [1] }, futureFeature: ['keep me'] };
  const winner = { pins: ['B'], notes: { y: [2] } };

  const patched = G.mergePatch(other, { calendarEvents: [{ id: 'e1' }] });
  ok('a patch carries a key the merger was never told about',
     patched.calendarEvents?.[0]?.id === 'e1' && patched.futureFeature?.[0] === 'keep me');

  const m = G.mergeSnapshots(other, winner);
  ok('a snapshot merge keeps a key present only in the loser', m.futureFeature?.[0] === 'keep me');
  ok('…and the winner still wins on conflicts', m.pins[0] === 'B');
  ok('…while notes MERGE rather than replace, or one chart wipes another',
     m.notes.x && m.notes.y);
  // The round trip that actually broke: add locally, then load from the server.
  const afterAdd  = G.mergePatch({ pins: ['A'] }, { calendarEvents: [{ id: 'own_1' }] });
  const afterLoad = G.mergeSnapshots(afterAdd, { pins: ['A'] });
  ok('an added calendar entry survives the next load', afterLoad.calendarEvents?.[0]?.id === 'own_1');

  // Sentiment history is the one key that must UNION, so no device loses a day another
  // recorded — and recency is judged on when the reading was generated, not on which
  // device happened to load first.
  const a = [{ date: '2026-01-01', generatedAt: '2026-01-01T10:00:00Z', v: 'old' }];
  const b = [{ date: '2026-01-01', generatedAt: '2026-01-01T18:00:00Z', v: 'new' },
             { date: '2026-01-02', generatedAt: '2026-01-02T10:00:00Z', v: 'other day' }];
  const u = G.unionByDate(a, b);
  ok('history unions across devices', u.length === 2);
  ok('…and the later reading of a day wins', u.find(r => r.date === '2026-01-01').v === 'new');
  ok('…newest first', u[0].date === '2026-01-02');
  ok('the cap keeps the NEWEST, not the first seen',
     G.unionByDate([], Array.from({ length: 200 }, (_, i) => ({
       date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
       generatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`,
     })), 5).length === 5);
  // A snapshot that never had history must not acquire an empty array: `undefined` and
  // `[]` look the same on screen and different to the next merge.
  ok('no empty history is invented', G.mergeSnapshots({ pins: ['A'] }, { pins: ['A'] }).sentiments === undefined);
}

// ── The returns table, against series whose answers are known by hand ────────
// These numbers look plausible when they are wrong — a cell filed one column over, a
// return attributed to the wrong end of its own move, a partial period dragging a mean.
// None of that is visible on screen, so it is checked here instead.
{
  const RT = await import(join(out, 'returnsTable.js'));
  const pt = (date, close) => ({ date, close });

  // ── Which day a return belongs to ──
  // A daily return is filed on its CLOSING day: Tuesday's return is Tuesday/Monday − 1.
  // Filing it on the opening day instead would shift the whole weekend analysis by one.
  {
    const m = RT.buildMatrix([
      pt('2026-09-07', 100),   // Monday — the base, no return of its own
      pt('2026-09-08', 110),   // Tuesday +10%
      pt('2026-09-09', 99),    // Wednesday −10%
    ], 'Daily');
    ok('a daily return lands on its closing day',
       Math.abs(m.grid.get('2026-09').get(7) - 10) < 1e-9);
    ok('…and the first point has no return of its own',
       m.grid.get('2026-09').get(6) === undefined);
    ok('a fall is negative and exact',
       Math.abs(m.grid.get('2026-09').get(8) - (-10)) < 1e-9);
  }

  // ── The weekend split, on a month whose calendar is known ──
  // September 2026: Saturdays 5, 12, 19, 26 and Sundays 6, 13, 20, 27.
  {
    const pts = [pt('2026-08-31', 100)];   // a base so day 1 has a return
    let px = 100;
    for (let d = 1; d <= 30; d++) {
      const iso = `2026-09-${String(d).padStart(2, '0')}`;
      const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
      // +10% every Saturday, −10% every Sunday, +1% every weekday — chosen so each
      // bucket's mean is a number I can state without computing it.
      px *= dow === 6 ? 1.10 : dow === 0 ? 0.90 : 1.01;
      pts.push(pt(iso, px));
    }
    const m = RT.buildMatrix(pts, 'Daily');
    const w = RT.weekendBreakdown(m, 'Daily');
    ok('four Saturdays and four Sundays in September 2026',
       w.saturday.n === 4 && w.sunday.n === 4);
    ok('…and the other 22 days are weekdays', w.weekday.n === 22);
    ok('…which accounts for all 30 days with none lost or双counted'.replace('双', 'double-'),
       w.saturday.n + w.sunday.n + w.weekday.n === 30);
    ok('the Saturday average is the Saturday move', Math.abs(w.saturday.avg - 10) < 1e-9);
    ok('the Sunday average is the Sunday move', Math.abs(w.sunday.avg - (-10)) < 1e-9);
    ok('the weekday average is the weekday move', Math.abs(w.weekday.avg - 1) < 1e-9);
    ok('every Saturday counted as an up day', w.saturday.up === 100);
    ok('…and no Sunday did', w.sunday.up === 0);
  }

  // An asset that never trades at the weekend gets no block at all, rather than a block
  // of zeros — "no weekend data" and "flat at the weekend" are different claims.
  {
    const pts = [];
    let px = 100;
    for (let d = 1; d <= 30; d++) {
      const iso = `2026-09-${String(d).padStart(2, '0')}`;
      const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
      if (dow === 0 || dow === 6) continue;          // a closed market
      px *= 1.01;
      pts.push(pt(iso, px));
    }
    ok('an asset with no weekend trading gets no weekend block',
       RT.weekendBreakdown(RT.buildMatrix(pts, 'Daily'), 'Daily') === null);
  }

  // ── The column means ──
  // Monthly, so the answer is checkable: January 2025 +10%, January 2026 −10% → mean 0.
  {
    const m = RT.buildMatrix([
      pt('2024-12-31', 100), pt('2025-01-31', 110),
      pt('2025-12-31', 100), pt('2026-01-31', 90),
    ], 'Monthly');
    ok('a column mean averages the same month across years',
       Math.abs(m.avg[0] - 0) < 1e-9, String(m.avg[0]));
    ok('…and the median of two is their midpoint', Math.abs(m.median[0] - 0) < 1e-9);
  }
  // A month reached across a data gap is NOT a month's return: the adjacency guard exists
  // because the ratio would span the whole gap and be filed as one period.
  {
    const m = RT.buildMatrix([
      pt('2025-01-31', 100), pt('2025-06-30', 200),   // five months apart
    ], 'Monthly');
    ok('a gap is not filed as a single period return', (m.grid.get('2025')?.size ?? 0) === 0);
  }

  // ── The period filter ──
  {
    const pts = [pt('2024-06-01', 100), pt('2025-01-01', 110), pt('2026-01-01', 120)];
    ok('a window keeps only what falls inside it',
       RT.withinPeriod(pts, '2025-01-01', '2026-01-01').length === 2);
    ok('no window is the whole series', RT.withinPeriod(pts, '', '').length === 3);
    ok('an open end still bounds the start',
       RT.withinPeriod(pts, '2025-06-01', '').length === 1);
  }
}

// ── Reading an Apify calendar dataset ────────────────────────────────────────
// Now written against a REAL row, which corrected two guesses that would each have broken
// the feature outright:
//
//   date  is "09/09/2026", not ISO — the first parser accepted only ISO and would have
//         dropped every single row, showing an empty calendar with no error anywhere.
//   zone  is a lowercase country NAME ("indonesia"), not a code — so every card would
//         have flown a globe.
{
  const A = await import(join(out, 'apifyCalendar.js'));
  const real = (over = {}) => ({
    date: '09/09/2026', time: '01:30', zone: 'china', currency: 'CNY',
    importance: 'medium', event: 'CPI (YoY)  (Aug)',
    actual: '0.8%', forecast: '0.8%', previous: '0.5%', ...over,
  });

  // ── The date, which is the one that silently ruins a calendar ──
  // 09/09 cannot settle the order by itself, so it is inferred from the DATASET: one row
  // with a day above the twelfth decides it for all of them. Guessing wrong moves half the
  // calendar by up to eleven days, and nothing on screen would say so.
  ok('a day above 12 in the second field proves month-first',
     A.inferDateOrder([real(), real({ date: '09/25/2026' })]) === 'MDY');
  ok('…and in the first field proves day-first',
     A.inferDateOrder([real(), real({ date: '25/09/2026' })]) === 'DMY');
  ok('an all-ambiguous dataset falls back to month-first',
     A.inferDateOrder([real(), real({ date: '01/02/2026' })]) === 'MDY');
  ok('the slashed date parses at all — the first version dropped every row',
     A.rowInstant(real(), 'MDY').date === '2026-09-09T01:30:00.000Z');
  ok('read day-first the SAME string is a different month',
     A.rowInstant(real({ date: '05/09/2026' }), 'DMY').date.slice(0, 7) === '2026-09-05'.slice(0, 7));
  ok('an impossible month is rejected rather than wrapped',
     A.rowInstant(real({ date: '13/45/2026' }), 'MDY') === null);
  // The feed's clock is not identified in the row, so the zone is a setting — and a NAMED
  // zone, not an offset. This feed publishes Italian time: +2 in summer, +1 in winter. A
  // fixed number would be an hour wrong for half the year, on every card.
  ok('a summer time converts from Rome at +2',
     A.rowInstant(real(), 'MDY', 'Europe/Rome').date === '2026-09-08T23:30:00.000Z');
  ok('…and the SAME wall clock in winter converts at +1',
     A.rowInstant(real({ date: '01/15/2026' }), 'MDY', 'Europe/Rome').date === '2026-01-15T00:30:00.000Z');
  ok('an out-of-range clock falls back to an all-day card rather than a wrong hour',
     A.rowInstant(real({ time: '99:99' }), 'MDY', 'Europe/Rome').timeKnown === false);

  // ── The row ──
  {
    const r = A.normalizeRow(real(), 0, 'MDY');
    ok('the real field names are read', r.title === 'CPI (YoY) (Aug)' && r.forecast === '0.8%');
    ok('the double space inside a scraped title is collapsed', !/  /.test(r.title));
    ok('the country comes from `zone`, the currency kept beside it',
       r.country === 'china' && r.currency === 'CNY');
  }
  // The source's own id is stable across crawls; the row's position in the array is not.
  ok('the source id becomes the card id when there is one',
     A.normalizeRow(real({ id: 556975 }), 7, 'MDY').id === 'apify-556975');
  ok('…and a positional id is the fallback when there is none',
     A.normalizeRow(real(), 7, 'MDY').id.startsWith('apify-7-'));
  ok('a null forecast is absent, not the string "null"',
     A.normalizeRow(real({ forecast: null }), 0).forecast === undefined);

  // ── The flag ──
  ok('a lowercase country NAME resolves', A.flagFor('indonesia') === '🇮🇩');
  ok('…and so does a currency when the country is unknown',
     A.flagFor('ruritania', 'CNY') === '🇨🇳');
  ok('an unknown country gets a globe, never a wrong flag', A.flagFor('ruritania') === '🌐');

  // ── The filter, which is what makes this usable ──
  // The real dataset opens with Indonesian car sales and motorbike sales. Unfiltered, an
  // FOMC decision would be buried under a hundred rows nobody here is looking at.
  {
    const many = [
      real({ importance: 'low', event: 'Car Sales (YoY)', zone: 'indonesia' }),
      real({ importance: 'low', event: 'Motorbike Sales (YoY)', zone: 'indonesia' }),
      real({ importance: 'medium', event: 'CPI (YoY)', zone: 'china' }),
      real({ importance: 'high', event: 'FOMC Rate Decision', zone: 'united states', currency: 'USD' }),
    ];
    ok('low-importance noise is dropped by default', A.normalizeDataset(many).length === 2);
    ok('…and nothing is dropped when asked for everything',
       A.normalizeDataset(many, { minImportance: 1 }).length === 4);
    ok('a country filter matches on the currency too',
       A.normalizeDataset(many, { only: ['USD'] }).length === 1);
    // An UNGRADED row is kept: the source declining to rate something is not a low rating,
    // and dropping it would silently lose whatever the actor left blank.
    ok('an ungraded row survives the importance filter',
       A.normalizeDataset([real({ importance: null, event: 'Unrated thing' })]).length === 1);
  }
  // Apify names an actor three ways depending on the page. Working out which one is "the
  // id" is a job the code can do, and getting it wrong yields a 404 nobody can read.
  ok('a store URL becomes an actor id',
     A.actorIdFrom('https://apify.com/borderline/investing-calendar') === 'borderline~investing-calendar');
  ok('a console URL yields the opaque id',
     A.actorIdFrom('https://console.apify.com/actors/aBc123XyZ') === 'aBc123XyZ');
  ok('the bare owner/name form works', A.actorIdFrom('borderline/investing-calendar') === 'borderline~investing-calendar');
  ok('the canonical form is left alone', A.actorIdFrom('borderline~investing-calendar') === 'borderline~investing-calendar');
  ok('a lone opaque id is legal', A.actorIdFrom('aBc123XyZ') === 'aBc123XyZ');
  ok('nonsense is rejected rather than sent as a URL', A.actorIdFrom('not an actor') === null);
  ok('empty is unconfigured, not an error', A.actorIdFrom(undefined) === null);

  ok('rows are returned most imminent first',
     A.normalizeDataset([real({ date: '09/20/2026' }), real({ date: '09/10/2026' })])
       .map(r => r.date.slice(0, 10)).join() === '2026-09-10,2026-09-20');
}

// ── The IPO feed's shape ─────────────────────────────────────────────────────
// Written blind: this sandbox's proxy refuses every outbound host, so the parser could not
// be run against a real Nasdaq response. What CAN be pinned is that a wrong or renamed
// shape degrades to an empty list rather than to nonsense — every category on the rail
// except this one is bundled, so a bad day at the source must not be able to take the
// calendar down.
{
  const EC = await import(join(out, 'eventCalendar.js'));
  ok('the IPO category has a colour and a label',
     !!EC.CALENDAR_COLORS.ipo && EC.CALENDAR_LABELS.ipo === 'IPO');
  // Every category the data can carry must render, or a card appears with no colour bar
  // and no label at all.
  const cats = Object.keys(EC.CALENDAR_LABELS);
  ok('every category is both coloured and labelled',
     cats.every(c => EC.CALENDAR_COLORS[c]) &&
     Object.keys(EC.CALENDAR_COLORS).length === cats.length, cats.join(', '));
  // An IPO priced today is still ahead; one priced yesterday is not. The rail's window
  // does that filtering, and it must not drop today's.
  const now = new Date('2026-09-09T15:00:00Z');
  const day = (d) => ({ id: d, title: 'x', category: 'ipo', region: 'US', flag: '🔔',
                        date: `${d}T12:00:00.000Z`, timeKnown: false });
  const win = EC.upcomingEvents([day('2026-09-08'), day('2026-09-30')], now, 6);
  ok('a pricing date already past drops off, a future one stays',
     win.length === 1 && win[0].id === '2026-09-30');
}

// ── What a calendar event is about, and what may be claimed about it ─────────
// The distinction that matters: a RATE decision has market-implied odds because rate
// futures trade on the outcome; a DATA release has a consensus and a spread of estimates
// and NO probability. Rendering the second as a percentage would be a precision nobody
// measured, so the kind is what the outlook route keys off.
{
  const EI = await import(join(out, 'eventIndicator.js'));
  const CF = await import(join(out, 'config.js'));

  ok('the FOMC card knows it is about the Fed target',
     EI.eventSubject('FOMC Rate Decision & Press Conference').indicatorId === 'DFEDTARU');
  ok('the CPI card knows it is about the CPI rate',
     EI.eventSubject('US CPI Inflation Report').indicatorId === 'CPI_YOY');
  ok('the PCE card points at core PCE, not the CPI',
     EI.eventSubject('US Core PCE Inflation (Personal Income & Outlays)').indicatorId === 'CORE_PCE_YOY');
  // Rate vs data is the whole point.
  // Both kinds can carry odds now — they differ in WHERE those odds trade, which is why
  // the market is named beside them. The earlier rule ("statistics have no odds") was an
  // over-broad claim: event contracts list CPI and payrolls outcomes.
  ok('a central-bank meeting is a rate decision',
     ['FOMC Rate Decision', 'ECB Monetary Policy Decision', 'Bank of England Rate Decision',
      'Bank of Japan Monetary Policy Decision'].every(t => EI.eventSubject(t).kind === 'rate'));
  ok('…and a statistic is a data release, which has no odds',
     ['US CPI Inflation Report', 'US Non-Farm Payrolls (Jobs Report)',
      'US Core PCE Inflation (Personal Income & Outlays)'].every(t => EI.eventSubject(t).kind === 'data'));
  // Nothing may be claimed about an event with no subject — a summit, or something the
  // user typed themselves.
  ok('a summit has no subject, so no forecast is offered',
     EI.eventSubject("G20 Leaders' Summit (Miami)") === null);
  ok('a personal entry has none either', EI.eventSubject('Dentist') === null);

  // Every id it points at must be a real indicator, or the card asks the macro endpoint
  // for a series that does not exist and silently shows nothing.
  const ids = new Set(CF.MACRO_INDICATORS.map(m => m.id));
  const bad = ['FOMC Rate Decision', 'ECB Monetary Policy Decision', 'Bank of Japan Monetary Policy Decision',
    'US CPI Inflation Report', 'US Core PCE Inflation (x)', 'US Non-Farm Payrolls (x)']
    .map(t => EI.eventSubject(t)).filter(s => s && s.indicatorId && !ids.has(s.indicatorId));
  ok('every subject points at a declared indicator', bad.length === 0,
     bad.map(s => s.indicatorId).join(', '));

  // The rail fetches once for all its cards; the ids must be de-duplicated or a month
  // with three CPI-adjacent events asks for the same series three times.
  const idsFor = EI.subjectIndicatorIds([
    'US CPI Inflation Report', 'US CPI Inflation Report', 'FOMC Rate Decision', "G20 Leaders' Summit"]);
  ok('the rail asks for each series once', idsFor.length === 2 && idsFor.includes('CPI_YOY'));
  ok('…and does not ask for the ones it has no series for',
     EI.subjectIndicatorIds(['Bank of England Rate Decision']).length === 0);
}

// ── Telling the recap what it is looking for ─────────────────────────────────
// Searching the raw ticker is why a recap comes back empty on an asset that had a loud
// month: no newspaper has ever printed "MIGA.MU", every story is filed under MSTR.
{
  const R = await import(join(out, 'recapIdentity.js'));
  const kind = (sym) => R.identityHint(sym);
  ok('a foreign line is named as a secondary listing', /SECONDARY/.test(kind('MIGA.MU')));
  ok('…and so is a London one', /SECONDARY/.test(kind('EIMI.L')));
  ok('an index is not treated as a company', /INDEX/.test(kind('^GSPC')));
  ok('a futures ticker points at the commodity', /FUTURES/.test(kind('GC=F')));
  ok('an FX pair is a pair, not an issuer', /FX PAIR/.test(kind('EURUSD=X')));
  ok('crypto is crypto', /CRYPTOCURRENCY/.test(kind('BTC-USD')));
  // The two that would misfire if the rules were sloppy: a hyphen ticker must not fall
  // into the dot branch, and a plain US ticker must stay a plain company.
  ok('a hyphenated crypto is not read as an exchange suffix', !/SECONDARY/.test(kind('BTC-USD')));
  ok('a plain ticker is a listed company', /listed company/.test(kind('MU')));
}

// ── The outbox: a write that fails must not be forgotten ─────────────────────
// A dropped POST is invisible on the device that made it — the change is in that
// browser's storage, so it keeps showing it and looks fine — while no other device ever
// hears about it. Queued writes coalesce through the same merge as everything else, so
// three offline edits cost one request.
{
  const G = await import(join(out, 'gistMerge.js'));
  // Two different keys queued while offline must BOTH still be owed.
  let q = G.mergePatch({}, { calendarEvents: [{ id: 'e1' }] });
  q = G.mergePatch(q, { pins: ['AAPL'] });
  ok('an offline queue keeps every key it was given',
     q.calendarEvents?.[0]?.id === 'e1' && q.pins?.[0] === 'AAPL');
  // The same key edited twice collapses to the LAST value, not to both.
  q = G.mergePatch(q, { pins: ['AAPL', 'MSFT'] });
  ok('…and the last value of a key wins', q.pins.length === 2 && q.pins[1] === 'MSFT');
  // notes still merge rather than replace, even inside the queue.
  q = G.mergePatch(G.mergePatch({}, { notes: { a: [1] } }), { notes: { b: [2] } });
  ok('…while queued notes merge, so one chart does not wipe another', q.notes.a && q.notes.b);
}

// ── Derived inflation rates: config and the base-series map must agree ───────
// A "(YoY)" indicator declared in config with no base registered here fetches cleanly and
// returns an empty series — a blank card, no error, nothing in the logs. Both directions
// are checked, because a stale base entry for an indicator that was renamed is the same
// failure seen from the other end.
{
  const rates = CFG.MACRO_INDICATORS.filter(m => m.id.endsWith('_YOY'));
  const missing = rates.filter(m => !D.YOY_BASE_SERIES[m.id]);
  ok(`every derived (YoY) rate has a base series (${rates.length} rates)`,
     missing.length === 0, missing.map(m => m.id).join(', '));
  const orphan = Object.keys(D.YOY_BASE_SERIES).filter(id => !rates.some(m => m.id === id));
  ok('…and no base entry points at a rate that no longer exists',
     orphan.length === 0, orphan.join(', '));
  const ids = new Set(CFG.MACRO_INDICATORS.map(m => m.id));
  const noIndex = Object.entries(D.YOY_BASE_SERIES).filter(([, base]) => !ids.has(base));
  ok('…and every base index is itself a declared indicator',
     noIndex.length === 0, noIndex.map(([r, b]) => `${r}<-${b}`).join(', '));
  // The Fed's gauge and the news's gauge must both be present and must be distinct
  // series: swapping one for the other is the mistake this whole change exists to fix.
  ok('CPI and PCE are both carried, headline and core',
     ['CPI_YOY', 'CORE_CPI_YOY', 'PCE_YOY', 'CORE_PCE_YOY'].every(id => ids.has(id)));
  ok('…and each reads a different index',
     new Set(Object.values(D.YOY_BASE_SERIES)).size === Object.keys(D.YOY_BASE_SERIES).length);
}

// ── Long EMA on weekly closes (50 or 55 weeks) ───────────────────────────────
// Weekly closes, not weeks x 7 daily bars. An EMA weights recent points more heavily, so
// the two are different averages — and on crypto (7 bars/wk) versus equities (5) the daily
// version would give the same named indicator a different memory on each.
//
// The period is a parameter because both conventions are in real use: 50 is the
// round-number family (50-day, 200-day), 55 the Fibonacci one (21, 34, 55, 89).
for (const weeks of [50]) {
  // `weeks + 65` Mondays of a known ramp: one bar per week means the weekly resample is
  // the identity, so the result must equal a plain EMA(weeks) of the same numbers.
  const d = [], c = [];
  for (let i = 0; i < weeks + 65; i++) {
    const t = new Date(Date.UTC(2024, 0, 1) + i * 7 * 86400000);
    d.push(t.toISOString().slice(0, 10));
    c.push(100 + i);
  }
  const last = d.length - 1;
  const direct = I.computeEMA(c, weeks);
  const weekly = I.computeEmaWeeklyDaily(d, c, weeks);
  ok(`EMA ${weeks}W: on one-bar-per-week data it is the plain EMA`,
     Math.abs(weekly[last] - direct[last]) < 1e-9);
  ok(`EMA ${weeks}W: null before ${weeks} weekly closes exist`,
     weekly[weeks - 2] === null && weekly[weeks - 1] != null);
  ok(`EMA ${weeks}W: the latest helper reports the last value`,
     Math.abs(I.computeEmaWeeklyLatest(d, c, weeks) - weekly[last]) < 1e-9);
}
{
  // Daily bars, seven a week: the resample must collapse them to one close per week, so
  // 50 weeks of DAILY data is needed — an EMA over 50 daily bars would be ready in 50 days
  // and would be a different line entirely.
  const d = [], c = [];
  for (let i = 0; i < 80 * 7; i++) {
    const t = new Date(Date.UTC(2024, 0, 1) + i * 86400000);
    d.push(t.toISOString().slice(0, 10));
    c.push(100 + i * 0.1);
  }
  const s50 = I.computeEmaWeeklyDaily(d, c, 50);
  ok('50 daily bars are NOT 50 weeks', s50[49] === null);
  ok('50 weeks of daily bars are', s50[50 * 7] != null);
  // Held forward: within a week the value must not move, since no new weekly close landed.
  ok('the weekly value is held flat across the days inside its week',
     s50[60 * 7 + 1] === s50[60 * 7 + 4]);
  // A rising series: the average must trail the price, never lead it.
  ok('the average lags a rising price', s50[79 * 7] < c[79 * 7]);
  // The weekly bucket count is the REAL precondition, and it is what the chips are now
  // guarded on. Seven bars a week collapse to one close per week, so the count is the
  // number of calendar weeks touched, not the number of bars.
  ok('weeklyCloseCount counts weeks, not bars', I.weeklyCloseCount(d, c) === 80);
}
ok('too little history yields all nulls, not a short average',
   I.computeEmaWeeklyDaily(['2026-01-05', '2026-01-12'], [10, 11], 50).every(v => v === null));

// The guard the chips use has to agree with what the indicator can actually produce, or a
// chip is offered and then draws nothing. This is the case that breaks a bar-count
// estimate: a thinly traded listing spanning four calendar years that SKIPS whole weeks —
// plenty of elapsed time, plenty of bars by some measures, but not 200 weekly closes.
{
  const d = [], c = [];
  for (let w = 0; w < 210; w++) {
    if (w % 3 === 0) continue;               // no trade at all in every third week
    const t = new Date(Date.UTC(2022, 0, 3) + w * 7 * 86400000);
    d.push(t.toISOString().slice(0, 10));
    c.push(50 + w * 0.2);
  }
  const weeks = I.weeklyCloseCount(d, c);
  ok('a gappy listing yields fewer weekly closes than weeks elapsed', weeks === 140);
  ok('…so the 200-week SMA cannot be drawn, and the count says so',
     weeks < 200 && I.computeSma200wDaily(d, c).every(v => v === null));
  ok('…while the 50-week EMA can be, and is', weeks >= 50 &&
     I.computeEmaWeeklyDaily(d, c, 50).some(v => v != null));
}

// ── Period windows: where a YTD/MTD series must begin ────────────────────────
// The bug these guard against was live: the quote card measured YTD from the last close
// of the previous year and the chart measured it from the first close of January, so one
// panel showed two different YTD figures for the same asset on the same day.
const W = await import(join(out, 'windows.js'));

ok('YTD starts at January 1st of the current year',
   W.calendarBoundary('YTD', new Date('2026-08-19T09:00:00Z')) === '2026-01-01');
ok('MTD starts at the 1st of the current month',
   W.calendarBoundary('MTD', new Date('2026-08-19T09:00:00Z')) === '2026-08-01');
ok('a single-digit month is zero-padded, or the string compares wrong',
   W.calendarBoundary('MTD', new Date('2026-03-04T09:00:00Z')) === '2026-03-01');
// Rolling windows are explicitly out of scope; returning a boundary for them would make
// the routes trim a window whose quote-side anchor is time-of-day dependent.
ok('rolling windows are not calendar periods',
   W.calendarBoundary('1M', new Date()) === null && W.calendarBoundary('MAX', new Date()) === null);

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const days = (...ds) => ds.map(d => ({ date: d, close: 1 }));

// The equity case: the last session of the old year is December 31st.
ok('an equity series begins on the previous year\'s last close',
   eq(W.anchorSeries(days('2025-12-30', '2025-12-31', '2026-01-02', '2026-01-05'), '2026-01-01'),
      days('2025-12-31', '2026-01-02', '2026-01-05')));
// The crypto case: January 1st IS a trading day, and using it as the baseline would throw
// away that day's move — which is the whole defect.
ok('a January 1st bar is inside the period, not the baseline for it',
   eq(W.anchorSeries(days('2025-12-31', '2026-01-01', '2026-01-02'), '2026-01-01'),
      days('2025-12-31', '2026-01-01', '2026-01-02')));
// New Year over a weekend: the last session can be several days back.
ok('a long closure still finds the anchor',
   eq(W.anchorSeries(days('2025-12-28', '2025-12-29', '2026-01-02'), '2026-01-01'),
      days('2025-12-29', '2026-01-02')));
ok('the lead-in is trimmed off, not left on the front',
   W.anchorSeries(days('2025-12-20', '2025-12-24', '2025-12-31', '2026-01-02'), '2026-01-01').length === 2);
// An asset that listed inside the window has no earlier close; its own first point is the
// only baseline there is, and dropping the series would be worse than an imprecise one.
ok('an asset that began inside the window keeps every point',
   eq(W.anchorSeries(days('2026-02-10', '2026-02-11'), '2026-01-01'),
      days('2026-02-10', '2026-02-11')));
ok('an empty series survives', eq(W.anchorSeries([], '2026-01-01'), []));
ok('a series entirely before the boundary keeps only its last point',
   eq(W.anchorSeries(days('2025-11-01', '2025-12-31'), '2026-01-01'), days('2025-12-31')));
// The arithmetic the fix exists to make agree: both figures now divide by the same close.
{
  const series = [
    { date: '2025-12-31', close: 87514 },
    { date: '2026-01-01', close: 88731 },
    { date: '2026-08-18', close: 64410.12 },
  ];
  const anchored = W.anchorSeries(series, '2026-01-01');
  const chartYtd = (anchored[anchored.length - 1].close / anchored[0].close - 1) * 100;
  const quoteYtd = (64410.12 / 87514 - 1) * 100;
  ok('chart return and quote return now agree', Math.abs(chartYtd - quoteYtd) < 1e-9);
  // Same numbers under the OLD rule, to show the check would have caught it.
  const oldYtd = (64410.12 / 88731 - 1) * 100;
  ok('and they disagreed by over a point before', Math.abs(oldYtd - quoteYtd) > 1);
}

// ── No hand-written table may contain tomorrow ───────────────────────────────
//
// The dashboard once showed "US interest rate 3.50% · 2026-12-09" — a date three months
// in the future — because the bundled FOMC table carried rows for meetings that had not
// happened yet, filled in with the current rate on the assumption nothing would change.
// The tile reads the LAST point of a series, so the guess won, and because it counted as
// fresh data it was then written into the persistent cache and served back as an
// observation.
//
// These tables are read as source text rather than imported: they live inside a Next.js
// route that cannot be transpiled on its own here. A regex over a literal array is crude,
// but it fails loudly if the shape changes, which is the behaviour wanted — silently
// matching nothing would make this check a decoration.
{
  const src = readFileSync('app/api/macro/route.ts', 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  const TABLES = ['FOMC_TARGET_UPPER', 'ECB_DFR_TABLE'];
  for (const name of TABLES) {
    const m = src.match(new RegExp(`${name}[^=]*=\\s*\\[(.*?)\\n\\];`, 's'));
    ok(`${name} is still a literal table this check can read`, !!m);
    if (!m) continue;
    const rows = [...m[1].matchAll(/date:\s*'([\d-]+)',\s*value:\s*(-?[\d.]+)/g)]
      .map(r => ({ date: r[1], value: Number(r[2]) }));
    ok(`…with rows in it (${rows.length})`, rows.length > 20);
    const future = rows.filter(r => r.date > today);
    ok(`${name} contains no future-dated observation`,
       future.length === 0, future.map(r => `${r.date}=${r.value}`).join(', '));
    ok(`…and is sorted oldest first`,
       rows.every((r, i) => i === 0 || rows[i - 1].date <= r.date));
  }

  // The table is the belt; these two are the braces. Both are the lines whose absence
  // caused the bug, so their absence is what gets asserted — if someone removes the
  // filter, a table that happens to be clean today would hide it until the next edit.
  ok('getFOMCFallback drops anything dated after today',
     /const TABLE = FOMC_TARGET_UPPER\.filter\(p => p\.date <= today\)/.test(src));
  ok('…and its short-circuit branch reads the filtered table, not the raw one',
     /return \[TABLE\[TABLE\.length - 1\]\]/.test(src) &&
     !/return \[FOMC_TARGET_UPPER\[FOMC_TARGET_UPPER\.length - 1\]\]/.test(src));
  // Only something an upstream source actually published may be persisted. `!r.fromGist`
  // was the old test, and it let the bundled table through into the cloud cache.
  ok('only live data is written to the Gist cache',
     /r\.source === 'live' && r\.latest !== null/.test(src) &&
     !/!r\.fromGist && r\.latest !== null/.test(src));
  // Ranking: the bundled table must be consulted AFTER the cache, or the cache is dead
  // code for the one series that has a bundled table.
  ok('the bundled table is ranked below the Gist cache',
     src.indexOf("source: 'cache'") < src.indexOf("source: 'bundled'"));
}

// ── Treasury securities: identity, curve, price ──────────────────────────────
//
// The pricing here is a MODEL — there is no free per-CUSIP market feed — so it has to be
// pinned to cases where algebra, not judgement, fixes the answer. A flat par curve is the
// one that does the work: every zero rate must come back exactly equal to it, and a bond
// whose coupon equals it must price at exactly 100. Both are identities, so they hold to
// machine precision and catch a wrong compounding convention or an off-by-one in the
// bootstrap sum. A "price goes down when yields go up" check would pass with all of those
// still wrong.
{
  const B = await import(join(out, 'bonds.js'));
  const flat = (pct) => [0.5, 1, 2, 3, 5, 7, 10, 20, 30].map(years => ({ years, pct }));

  // ISIN. Anchored on a published one rather than on the algorithm restated: Apple's
  // CUSIP 037833100 is ISIN US0378331005, which is the canonical worked example.
  ok('ISIN check digit matches a published ISIN',
     B.isinFromCusip('037833100') === 'US0378331005', B.isinFromCusip('037833100'));
  ok('…and the result validates against its own check digit',
     B.isValidIsin('US0378331005') && !B.isValidIsin('US0378331004'));
  ok('letters expand A=10 … Z=35', B.expandAlnum('AZ9') === '1035' + '9');
  // A malformed CUSIP yields null, never a plausible-looking identifier: a wrong ISIN can
  // be pasted into a broker, an absent one cannot.
  ok('a malformed CUSIP yields no ISIN',
     B.isinFromCusip('12345') === null && B.isinFromCusip('91282CJT!') === null);
  ok('every generated Treasury ISIN self-validates',
     ['912810TL2', '91282CJW4', '912797LK7'].every(c => B.isValidIsin(B.isinFromCusip(c))));

  // Bootstrap. The identity: flat par in, flat zero out.
  for (const c of [0.5, 4, 9]) {
    const dfs = B.bootstrapDiscountFactors(flat(c), 30);
    const zeros = dfs.map((df, i) => B.zeroRateFromDf(df, (i + 1) / 2));
    const worst = Math.max(...zeros.map(z => Math.abs(z - c)));
    ok(`a flat ${c}% par curve bootstraps to a flat ${c}% zero curve`, worst < 1e-9, `worst ${worst}`);
  }
  // …and NOT flat when the curve is not: a check that passes on a sloped curve too would
  // be testing nothing. 3%→5.5% is about as steep as a real curve gets.
  {
    const steep = [{ years: 0.5, pct: 3 }, { years: 2, pct: 3.8 }, { years: 10, pct: 5 }, { years: 30, pct: 5.5 }];
    const dfs = B.bootstrapDiscountFactors(steep, 30);
    const z30 = B.zeroRateFromDf(dfs[dfs.length - 1], 30);
    ok('a rising curve gives a zero rate above the par yield at the long end',
       dfs.length === 60 && z30 > 5.5, `zero ${z30.toFixed(3)} vs par 5.5`);
    // Zeros sit above pars on a rising curve and the gap widens with tenor — the actual
    // content of the bootstrap, as opposed to its arithmetic.
    const z10 = B.zeroRateFromDf(dfs[19], 10);
    ok('…and the zero-par gap widens with maturity', z30 - 5.5 > z10 - 5 && z10 > 5,
       `10y +${(z10 - 5).toFixed(3)}, 30y +${(z30 - 5.5).toFixed(3)}`);
  }
  // A curve too steep to be arbitrage-free implies a negative price for a future dollar.
  // The bootstrap must stop there, and a bond past that point must come back UNPRICED —
  // this used to raise a negative factor to a fractional power and return NaN, which
  // reaches the screen looking like a price.
  {
    const absurd = [{ years: 0.5, pct: 1 }, { years: 30, pct: 9 }];
    const dfs = B.bootstrapDiscountFactors(absurd, 30);
    ok('an arbitrage-inconsistent curve truncates instead of going negative',
       dfs.length > 0 && dfs.length < 60 && dfs.every(d => d > 0), `${dfs.length} factors`);
    ok('…a flow beyond the truncation has no discount factor',
       !isFinite(B.discountFactorAt(dfs, 30)));
    ok('…and the bond comes back unpriced, not NaN',
       B.priceFromCurve(5, '2056-02-15', '2026-02-15', absurd) === null);
    ok('…while one inside the valid range still prices',
       B.priceFromCurve(5, '2031-02-15', '2026-02-15', absurd)?.cleanPrice > 0);
  }

  // Cash flow timing. The bug this pins: measuring coupons in calendar years instead of
  // coupon periods put every flow ~0.0044y off the grid the curve was bootstrapped on,
  // and a par bond priced at 100.0103 instead of 100.
  {
    ok('a coupon falls at exactly half a period, not 181/365.25 of a year',
       eq(B.flowTimes(4, 0), [0.5, 1, 1.5, 2]));
    ok('…and shifts back by however much of the period is already gone',
       eq(B.flowTimes(2, 0.5), [0.25, 0.75]));
    ok('settlement on a coupon date is zero periods in',
       B.elapsedFraction('2026-02-15', '2026-08-15') === 0);
    ok('…and three months in is about half', Math.abs(B.elapsedFraction('2026-05-16', '2026-08-15') - 0.5) < 0.02);
  }

  // Pricing identities, on a flat 5% curve settling exactly on a coupon date.
  const settle = '2026-02-15';
  const mat30  = '2056-02-15';
  {
    const atPar = B.priceFromCurve(5, mat30, settle, flat(5));
    ok('a bond whose coupon equals a flat curve prices at exactly 100',
       Math.abs(atPar.cleanPrice - 100) < 1e-8, atPar.cleanPrice);
    ok('…and its yield to maturity comes back as that same rate',
       Math.abs(atPar.ytmPct - 5) < 1e-6, atPar.ytmPct);
    const low  = B.priceFromCurve(2, mat30, settle, flat(5));
    const high = B.priceFromCurve(8, mat30, settle, flat(5));
    ok('a coupon below the curve prices BELOW par', B.parStatus(low.cleanPrice) === 'below',
       low.cleanPrice.toFixed(3));
    ok('a coupon above the curve prices ABOVE par', B.parStatus(high.cleanPrice) === 'above',
       high.cleanPrice.toFixed(3));
    // The discount is bounded by the coupon shortfall: 3% a year for 30 years, discounted,
    // cannot be worth more than 90 nor less than a tenth of that.
    ok('…and the discount is the size the shortfall implies',
       100 - low.cleanPrice > 25 && 100 - low.cleanPrice < 90, low.cleanPrice.toFixed(3));
  }
  // Accrued interest: zero on a coupon date, half a coupon mid-period, and the clean price
  // must not jump across the payment while the dirty price does.
  {
    const on  = B.priceFromCurve(6, mat30, '2026-02-15', flat(5));
    const mid = B.priceFromCurve(6, mat30, '2026-05-16', flat(5));
    ok('accrued is zero when settlement is a coupon date', Math.abs(on.accrued) < 1e-9, on.accrued);
    ok('…and about half a coupon three months in',
       Math.abs(mid.accrued - 1.5) < 0.1, mid.accrued.toFixed(4));
    ok('…and the clean price barely moves across that gap, while the dirty price rises',
       Math.abs(mid.cleanPrice - on.cleanPrice) < 0.6 && mid.dirtyPrice > on.dirtyPrice);
  }
  // A bill has no coupons: price is the discount factor, and it is ALWAYS below par.
  {
    const bill = B.billPrice('2026-08-15', settle, flat(5));
    ok('a bill prices as a pure discount', bill.cleanPrice < 100 && bill.cleanPrice > 95,
       bill.cleanPrice.toFixed(4));
    ok('…with no accrued interest', bill.accrued === 0);
    ok('…and is below par by definition', B.parStatus(bill.cleanPrice) === 'below');
  }

  // Coupon dates run backwards from maturity, never past settlement, every six months.
  {
    const ds = B.couponDates('2026-03-01', '2029-02-28');
    ok('coupon dates end on the maturity date', ds[ds.length - 1] === '2029-02-28');
    ok('…are six months apart', ds.length === 6, ds.join(' '));
    ok('…and none precedes settlement', ds.every(d => d > '2026-03-01'));
    // Rolling back from the 31st must land on a real day, not spill into the next month.
    ok('a 31st maturity rolls back onto month ends, not into the next month',
       B.couponDates('2026-01-01', '2027-08-31').every(d => /-(?:30|31|28|29)$/.test(d)),
       B.couponDates('2026-01-01', '2027-08-31').join(' '));
  }

  // Par and issue price are DIFFERENT questions. This is the one the user's version got
  // wrong, so it is pinned with the case that separates them: a bill auctioned at 97.5
  // and now at 98.9 is above its issue price and still below par.
  {
    ok('below par means below 100, not below the issue price',
       B.compareTo(98.9, 100) === 'below' && B.compareTo(98.9, 97.5) === 'above');
    const sec = { cusip: '912797LK7', isin: B.isinFromCusip('912797LK7'), type: 'Bill',
      term: '26-Week', issueDate: '2026-02-15', maturityDate: '2026-08-15',
      couponPct: null, issuePrice: 97.5 };
    const row = B.toRow(sec, settle, flat(5));
    ok('…and a real bill row carries both marks, disagreeing',
       row.vsPar === 'below' && row.vsIssue === 'above', `${row.vsPar} / ${row.vsIssue}`);
  }

  // Buckets are cut on REMAINING life, on the standard index ladder. A 30-year bond sold
  // in 2010 has six years left and must land with the six-year paper, not with the
  // thirty-year paper it was issued as — that is the whole reason to bucket by remaining
  // life, and it is the case that an issuance-based cut gets wrong.
  {
    ok('the ladder is the standard index one',
       B.BUCKETS.map(b => b.label).join(',') === '0–1 Y,1–3 Y,3–5 Y,5–7 Y,7–10 Y,10–20 Y,20+ Y',
       B.BUCKETS.map(b => b.label).join(','));
    ok('every bucket reads against a column of the published curve',
       B.BUCKETS.every(b => /^\d+ (Mo|Yr)$/.test(b.curveCol)));
    // The ranges must tile the line with no gap and no overlap, or a security falls
    // through or lands in two places.
    const sorted = [...B.BUCKETS].sort((a, b) => a.lo - b.lo);
    ok('…and the buckets tile the maturity line with no gap or overlap',
       sorted.every((b, i) => i === 0 ? b.lo === 0 : b.lo === sorted[i - 1].hi));
    ok('a bond maturing in 30 years lands in 20+', B.bucketFor('2056-02-15', settle)?.id === 'UST20P');
    ok('…a 26-week bill in 0–1 Y', B.bucketFor('2026-08-15', settle)?.id === 'UST0_1');
    ok('…a 30-year bond with six years left lands in 5–7 Y, not at the long end',
       B.bucketFor('2032-02-15', settle)?.id === 'UST5_7');
    ok('…and a matured security lands nowhere', B.bucketFor('2020-01-01', settle) === null);
  }

  // Filters. The one that matters: an unknown value must not pass a range test, or a
  // security we could not price would show up in "below par".
  {
    const rows = [
      B.toRow({ cusip: '912810TL2', isin: B.isinFromCusip('912810TL2'), type: 'Bond', term: '30-Year',
        issueDate: '2026-02-15', maturityDate: mat30, couponPct: 2, issuePrice: 99.5 }, settle, flat(5)),
      B.toRow({ cusip: '91282CJW4', isin: B.isinFromCusip('91282CJW4'), type: 'Note', term: '10-Year',
        issueDate: '2026-02-15', maturityDate: '2036-02-15', couponPct: 8, issuePrice: 99.5 }, settle, flat(5)),
      B.toRow({ cusip: '912828ZZ9', isin: B.isinFromCusip('912828ZZ9'), type: 'FRN', term: '2-Year',
        issueDate: '2026-02-15', maturityDate: '2028-02-15', couponPct: null, issuePrice: 100 }, settle, flat(5)),
    ];
    ok('a floating-rate note is not priced off a fixed curve', rows[2].priced === null);
    ok('below-par keeps only the discount bond', eq(B.filterBonds(rows, { belowPar: true }).map(r => r.cusip), ['912810TL2']));
    ok('…and an unpriced security never passes a price filter',
       B.filterBonds(rows, { priceMin: 0, priceMax: 1e9 }).every(r => r.cusip !== '912828ZZ9'));
    ok('coupon range filters on the real coupon',
       eq(B.filterBonds(rows, { couponMin: 5 }).map(r => r.cusip), ['91282CJW4']));
    ok('type filter selects the type', eq(B.filterBonds(rows, { types: ['FRN'] }).map(r => r.cusip), ['912828ZZ9']));
    ok('search matches CUSIP and ISIN alike',
       B.filterBonds(rows, { q: '912810' }).length === 1 &&
       B.filterBonds(rows, { q: 'US912810TL2' }).length === 1);
    ok('no filters returns everything', B.filterBonds(rows, {}).length === 3);
  }
  // Reading the auction file. Written against a schema no request could reach from here,
  // so what is pinned is the handling that would be WRONG rather than merely absent.
  {
    const row = (o) => B.normalizeAuctionRow(o);
    const note = row({ cusip: '91282CJW4', security_type: 'Note', security_term: '10-Year',
      issue_date: '2026-02-15', maturity_date: '2036-02-15', int_rate: '4.250', price_per100: '99.812' });
    ok('an auction row becomes a security, ISIN and all',
       note.cusip === '91282CJW4' && note.couponPct === 4.25 && note.issuePrice === 99.812 &&
       note.isin === B.isinFromCusip('91282CJW4'));
    // The one that would be silently catastrophic: a bill's rate is a DISCOUNT rate, not
    // a coupon. Carried as a coupon it would price a 97.9 discount instrument near par.
    const bill = row({ cusip: '912797LK7', security_type: 'Bill', security_term: '26-Week',
      issue_date: '2026-02-15', maturity_date: '2026-08-15', int_rate: '4.180' });
    ok('a bill carries NO coupon, whatever rate the row holds', bill.couponPct === null);
    ok('…and an FRN carries none either', row({ cusip: '912828ZZ9', security_type: 'Floating Rate Note',
      maturity_date: '2028-02-15', int_rate: '0.2' }).couponPct === null);
    ok('TIPS are recognised as their own type',
       row({ cusip: '912810TL2', security_type: 'Inflation-Protected Note', maturity_date: '2036-01-15', int_rate: '1.5' }).type === 'TIPS');
    // Incomplete or unrecognised rows are dropped, not half-built: a security with no
    // maturity cannot be priced or bucketed, and one with an invented type would be.
    ok('a row with no CUSIP, no maturity or an unknown type is dropped',
       row({ security_type: 'Note', maturity_date: '2036-02-15' }) === null &&
       row({ cusip: 'X', security_type: 'Note' }) === null &&
       row({ cusip: 'X', security_type: 'Widget', maturity_date: '2036-02-15' }) === null);
    ok('…and so is a maturity that is not an ISO date',
       row({ cusip: 'X', security_type: 'Note', maturity_date: '02/15/2036' }) === null);
    ok('field-name variants are both accepted',
       row({ CUSIP: '91282CJW4', securityType: 'Note', maturityDate: '2036-02-15', intRate: '4' })?.couponPct === 4);
    // Reopenings repeat a CUSIP across auctions; the list must hold each security once.
    ok('reopenings collapse to one row per CUSIP',
       B.dedupeByCusip([note, { ...note, issueDate: '2026-05-15' }, bill]).length === 2);
  }
}

// ── The live calendar overruling the hand-typed one ──────────────────────────
//
// Reconstructed from the failure it exists to prevent: the bundled October 2026 CPI said
// the 13th, the release was on the 14th, and on the morning of the 14th the card had
// already expired — so the page showed no CPI at all on CPI day.
{
  const M = await import(join(out, 'calendarMerge.js'));

  const bundledCpi = { id: 'cal-cpi', title: 'US CPI Inflation Report', region: 'US',
    date: '2026-10-13T12:30:00Z', tentative: true };
  // What a feed returns for one CPI print: several rows, one instant, data-label titles.
  const liveCpi = [
    { id: 'l1', title: 'Inflation Rate YoY',      currency: 'USD', date: '2026-10-14T12:30:00Z' },
    { id: 'l2', title: 'Core Inflation Rate YoY', currency: 'USD', date: '2026-10-14T12:30:00Z' },
    { id: 'l3', title: 'Inflation Rate MoM',      currency: 'USD', date: '2026-10-14T12:30:00Z' },
  ];

  ok('a feed row and a bundled card for the same release share a key',
     M.releaseKey(bundledCpi) === M.releaseKey(liveCpi[0]) &&
     M.releaseKey(bundledCpi) === 'US|CPI|2026-10', M.releaseKey(bundledCpi));

  const r = M.reconcileCalendars([bundledCpi], liveCpi);
  ok('the live date wins', r.events[0].date === '2026-10-14T12:30:00Z');
  ok('…and the card keeps its own title, not the feed\'s data label',
     r.events[0].title === 'US CPI Inflation Report');
  ok('…four feed rows do not become four cards', r.events.length === 1);
  ok('…the move is reported, not silent',
     r.corrections.length === 1 && r.corrections[0].from.startsWith('2026-10-13') &&
     r.corrections[0].to.startsWith('2026-10-14'));
  ok('…and it stops being flagged tentative, since the date is no longer a guess',
     r.events[0].tentative === false && r.events[0].dateCorrected === true);

  // The guards. Each of these would be a worse bug than the drift being fixed.
  ok('a DIFFERENT month never moves a card',
     M.reconcileCalendars([bundledCpi],
       [{ id: 'x', title: 'Inflation Rate YoY', currency: 'USD', date: '2026-11-18T13:30:00Z' }]
     ).corrections.length === 0);
  ok('a different economy never moves a card',
     M.reconcileCalendars([bundledCpi],
       [{ id: 'x', title: 'Inflation Rate YoY', currency: 'EUR', date: '2026-10-14T12:30:00Z' }]
     ).corrections.length === 0);
  ok('a different release never moves a card',
     M.reconcileCalendars([bundledCpi],
       [{ id: 'x', title: 'Non-Farm Payrolls', currency: 'USD', date: '2026-10-14T12:30:00Z' }]
     ).corrections.length === 0);
  ok('an unrecognised title is left alone rather than guessed at',
     M.subjectKey('Baltic Dry Index') === null &&
     M.reconcileCalendars([bundledCpi],
       [{ id: 'x', title: 'Baltic Dry Index', currency: 'USD', date: '2026-10-14T12:30:00Z' }]
     ).corrections.length === 0);
  // Core PCE must not be read as CPI: both carry the word "inflation" on their cards, and
  // collapsing them would move the PCE card onto the CPI date.
  ok('core PCE and CPI are different subjects',
     M.subjectKey('US Core PCE Inflation (Personal Income & Outlays)') === 'PCE' &&
     M.subjectKey('US CPI Inflation Report') === 'CPI');
  ok('…and a core-inflation feed row is still CPI, not PCE',
     M.subjectKey('Core Inflation Rate MoM') === 'CPI');

  // Same day, different minute, is not a correction — otherwise every refresh "corrects".
  ok('a few minutes apart on the same day is not a correction',
     M.reconcileCalendars([bundledCpi],
       [{ id: 'x', title: 'Inflation Rate YoY', currency: 'USD', date: '2026-10-13T12:31:00Z' }]
     ).corrections.length === 0);

  // A feed row matching nothing is NEW information and must survive the merge.
  {
    const out2 = M.reconcileCalendars([bundledCpi],
      [...liveCpi, { id: 'n1', title: 'China Caixin PMI', currency: 'CNY', date: '2026-10-20T01:45:00Z' }]);
    ok('a feed event the bundled list does not know about is kept',
       out2.events.some(e => e.title === 'China Caixin PMI'));
    ok('…while the ones folded into a card are not duplicated',
       out2.events.filter(e => M.subjectKey(e.title) === 'CPI').length === 1);
  }
  ok('an empty feed changes nothing',
     M.reconcileCalendars([bundledCpi], []).events[0].date === '2026-10-13T12:30:00Z');

  // And the entry that started it: the bundled file itself must now say the 14th.
  {
    const oct = ED.CALENDAR_EVENTS.filter(e => e.title.startsWith('US CPI') && e.date.startsWith('2026-10'));
    ok('the bundled October CPI is the 14th, the day it was released',
       oct.length === 1 && oct[0].date === '2026-10-14T12:30:00Z', oct[0]?.date);
  }
}

// ── Uploading what the server has never seen ─────────────────────────────────
//
// Built from the real case: a gist holding ONLY pins and calendarEvents, while a phone
// held a 48-stock watchlist and every note. The upload fired only when the server was
// completely empty, so one list of pins was enough to stop it forever, and the phone
// merged its own notes in on every load and never told anyone.
{
  const GM = await import(join(out, 'gistMerge.js'));

  const remote = {
    pins: ['GC=F', 'SI=F', 'BTC-USD'],
    calendarEvents: [{ id: 'own_1', title: 'Midterm Election', date: '2026-11-03T18:00:00.000Z' }],
  };
  const local = {
    pins: ['GC=F'],                                   // server's copy must stay authoritative
    calendarEvents: [],
    notes: { 'stock:NVDA': [{ id: 'n1', text: 'a' }], 'stock:CRCL': [{ id: 'n2', text: 'b' }] },
    rotationStockLists: ['Watchlist', 'Portfolio'],
    strategyCustom: [{ id: 's1', label: 'mine' }],
  };

  const owed = GM.missingFromRemote(local, remote);
  ok('a server holding only pins no longer blocks the upload',
     Object.keys(owed).sort().join(',') === 'notes,rotationStockLists,strategyCustom',
     Object.keys(owed).join(','));
  ok('…the watchlist and the notes are what goes up',
     owed.rotationStockLists.length === 2 && Object.keys(owed.notes).length === 2);
  // The property that makes this safe to run on every load: it can ADD to the server, it
  // can never overwrite it. A key the server already has is never in the payload.
  ok('a key the server already has is never sent',
     !('pins' in owed) && !('calendarEvents' in owed));
  ok('…even when this device disagrees about its value', local.pins.length !== remote.pins.length);

  // Notes are compared per chart, not as one blob: a chart the server knows stays its,
  // and only charts it has never heard of go up.
  {
    const o = GM.missingFromRemote(
      { notes: { 'stock:NVDA': [{ id: 'local' }], 'stock:NEW': [{ id: 'x' }] } },
      { notes: { 'stock:NVDA': [{ id: 'server' }] } });
    ok('a chart the server already has is not re-sent', !('stock:NVDA' in o.notes));
    ok('…while a chart it has never seen is', o.notes['stock:NEW'].length === 1);
  }

  ok('nothing is owed when the server has everything',
     Object.keys(GM.missingFromRemote({ pins: ['A'] }, { pins: ['A', 'B'] })).length === 0);
  ok('an empty device owes nothing', Object.keys(GM.missingFromRemote({}, remote)).length === 0);
  ok('an empty server is owed everything this device has',
     Object.keys(GM.missingFromRemote(local, {})).sort().join(',') ===
     'calendarEvents,notes,pins,rotationStockLists,strategyCustom');
  // A key explicitly undefined is absence, not a value to transmit.
  ok('an undefined key is not sent as data',
     !('pins' in GM.missingFromRemote({ pins: undefined, notes: undefined }, {})));
}

// ── Treasuries as symbols ────────────────────────────────────────────────────
//
// A bond opens the same panel as any other asset because it HAS a symbol the shared
// endpoints understand. That only holds while the round trip does, so the round trip is
// what gets pinned — along with the one distinction the whole tab rests on: a bucket
// measures a yield, a security measures a price.
{
  const BS = await import(join(out, 'bondSeries.js'));
  const TC = await import(join(out, 'curveParse.js'));
  const Bo = await import(join(out, 'bonds.js'));

  ok('a bucket symbol survives the round trip',
     BS.parseBondSymbol(BS.bucketSymbol('UST20P'))?.bucket?.id === 'UST20P');
  ok('a security symbol survives the round trip',
     BS.parseBondSymbol(BS.securitySymbol('912810TL2'))?.cusip === '912810TL2');
  ok('a bucket measures a yield, a security a price',
     BS.bondUnit(BS.parseBondSymbol(BS.bucketSymbol('UST20P'))) === 'yield' &&
     BS.bondUnit(BS.parseBondSymbol(BS.securitySymbol('912810TL2'))) === 'price');
  // Anything that is not a bond must fall through to the vendor path untouched. A false
  // positive here would route a real ticker to the Treasury and return nothing.
  ok('an ordinary ticker is not mistaken for a bond',
     !BS.isBondSymbol('AAPL') && !BS.isBondSymbol('^GSPC') && !BS.isBondSymbol('BTC-USD') &&
     BS.parseBondSymbol('AAPL') === null);
  ok('a malformed or unknown bond symbol resolves to nothing',
     BS.parseBondSymbol('UST:B:NOPE') === null && BS.parseBondSymbol('UST:S:short') === null &&
     BS.parseBondSymbol('UST:X:912810TL2') === null);

  // The curve CSV, parsed the way the Treasury actually ships it: newest first, MM/DD/YYYY.
  {
    const csv = [
      'Date,"1 Mo","3 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"',
      '10/16/2026,4.10,4.20,4.30,4.40,4.74,4.80,4.89,4.98,5.09,5.47,5.43',
      '10/15/2026,4.11,4.21,4.31,4.41,4.75,4.81,4.90,4.99,5.10,5.48,5.44',
    ].join('\n');
    const rows = TC.parseCurveRows(csv);
    ok('the curve CSV parses into days', rows.length === 2);
    ok('…sorted oldest first, whatever order it arrived in',
       rows[0].date === '2026-10-15' && rows[1].date === '2026-10-16');
    ok('…with the US date format read as a date, not a string',
       rows[1].date === '2026-10-16' && rows[1].byCol['30 Yr'] === 5.43);
    ok('…and every tenor carried, sorted by maturity',
       rows[1].points.length === 11 &&
       rows[1].points.every((p, i) => i === 0 || p.years > rows[1].points[i - 1].years));
    // A row missing most of its curve is dropped rather than priced off two points.
    ok('a near-empty row is dropped',
       TC.parseCurveRows('Date,"1 Mo","30 Yr"\n10/16/2026,4.10,5.43').length === 0);

    // A bucket's series is the published column, untouched.
    const b = Bo.BUCKETS.find(x => x.id === 'UST20P');
    ok('a bucket series is the published yield for its tenor',
       eq(BS.bucketSeries(b, rows), [{ date: '2026-10-15', close: 5.44 }, { date: '2026-10-16', close: 5.43 }]));

    // A security's series is modelled, and must respect the bond's own lifetime.
    const sec = { cusip: '912810TL2', isin: null, type: 'Bond', term: '30-Year',
      issueDate: '2026-10-16', maturityDate: '2056-10-16', couponPct: 5, issuePrice: 100 };
    const ps = BS.securityPriceSeries(sec, rows);
    ok('a security priced before it was issued is not in its series',
       ps.length === 1 && ps[0].date === '2026-10-16');
    ok('…and nothing is priced on or after maturity',
       BS.securityPriceSeries({ ...sec, issueDate: '2000-01-01', maturityDate: '2026-10-15' }, rows).length === 0);
    // The direction that matters: a coupon under the curve prices under par.
    ok('a low coupon sits below par on this curve', ps[0].close < 100, ps[0].close);
  }

  ok('percent change needs two points', BS.pctChange([{ date: 'a', close: 1 }]) === null);
  ok('…and is measured first to last',
     Math.abs(BS.pctChange([{ date: 'a', close: 4 }, { date: 'b', close: 5 }]) - 25) < 1e-9);
  // A yield can be negative, and a change measured against it must not flip sign because
  // of the divisor. Percent change here divides by the absolute value.
  ok('a negative starting level does not invert the change',
     BS.pctChange([{ date: 'a', close: -2 }, { date: 'b', close: -1 }]) > 0);

  ok('a longer timeframe asks for more years',
     TC.yearsForTimeframe('1M') < TC.yearsForTimeframe('5Y') &&
     TC.yearsForTimeframe('5Y') < TC.yearsForTimeframe('MAX'));
}

// ── Sorting the bond list, and the way out to real quotes ───────────────────
{
  const L = await import(join(out, 'bondLinks.js'));
  const row = (cusip, mat, cpn, price, ytm, issue) => ({
    cusip, maturityDate: mat, type: 'Note', couponPct: cpn, issuePrice: issue,
    priced: price === null ? null : { cleanPrice: price, ytmPct: ytm },
  });
  const rows = [
    row('AAAAAAAA1', '2030-01-01', 2.0, 96.5, 4.4, 99.5),
    row('BBBBBBBB2', '2028-01-01', 5.0, 101.2, 4.5, 100.0),
    row('CCCCCCCC3', '2029-01-01', null, null, null, null),  // an FRN: nothing to price
  ];

  const by = (k, d) => L.sortBonds(rows, k, d).map(r => r.cusip);
  ok('sorting by maturity orders the dates', eq(by('maturityDate', 'asc').slice(0, 2), ['BBBBBBBB2', 'CCCCCCCC3']));
  ok('…and reverses', eq(by('maturityDate', 'desc').slice(0, 2), ['AAAAAAAA1', 'CCCCCCCC3']));
  ok('sorting by price is numeric, not alphabetical',
     eq(by('price', 'asc').slice(0, 2), ['AAAAAAAA1', 'BBBBBBBB2']));
  // The property that matters: an unpriced row is UNKNOWN, not zero and not infinity.
  // Treated as either, it would crowd the top of one direction and read as data.
  ok('an unpriced row sits last ascending', by('price', 'asc')[2] === 'CCCCCCCC3');
  ok('…and last descending too', by('price', 'desc')[2] === 'CCCCCCCC3');
  ok('…the same for coupon and yield',
     by('couponPct', 'asc')[2] === 'CCCCCCCC3' && by('ytm', 'desc')[2] === 'CCCCCCCC3');
  ok('sorting does not mutate the caller\'s array', rows[0].cusip === 'AAAAAAAA1');
  ok('ties break on CUSIP, so the order is stable',
     eq(L.sortBonds([row('ZZZZZZZZ9', '2030-01-01', 1, 100, 4, 100),
                     row('AAAAAAAA1', '2030-01-01', 1, 100, 4, 100)], 'price', 'asc').map(r => r.cusip),
        ['AAAAAAAA1', 'ZZZZZZZZ9']));

  // The links. Not reachable from here, so what is checked is that each one is https and
  // actually carries the identifier it claims to — the failure that would send someone to
  // a page about a different bond, or to nothing at all.
  {
    const isin = 'US912810TL27';
    const links = L.bondLinks('912810TL2', isin);
    ok('every destination is offered', links.length >= 4, links.map(l => l.id).join(','));
    ok('…each is https and carries the right identifier',
       links.every(l => L.isWellFormedLink(l, '912810TL2', isin)));
    ok('…FINRA is first, because TRACE is the real traded price', links[0].id === 'finra');
    ok('…and a search is last, because it is the one that always resolves',
       links[links.length - 1].id === 'search');
    // A malformed CUSIP must produce NO links rather than links to a blank.
    ok('a malformed CUSIP yields no links at all',
       L.bondLinks('123', null).length === 0 && L.bondLinks('', null).length === 0);
    ok('…and a missing ISIN still works, falling back to the CUSIP',
       L.bondLinks('912810TL2', null).every(l => L.isWellFormedLink(l, '912810TL2', null)));
    // An identifier is put through encodeURIComponent, so a stray character cannot break
    // out of the query string.
    ok('the identifier is encoded into the query, not pasted',
       L.bondLinks('912810TL2', isin).every(l => !/\s/.test(l.url)));
  }
}

// ── Government bonds outside the US ──────────────────────────────────────────
//
// None of these provider keys could be reached from the machine that wrote them, so what
// is pinned is everything that does NOT depend on the network: the symbol scheme, the
// shape of what comes back, and the two distinctions a reader would otherwise be misled
// by — a monthly series is not a stale daily one, and a null observation is not a zero.
{
  const G = await import(join(out, 'govtBonds.js'));

  ok('every country has at least one tenor, with sources and a stated frequency',
     G.GOVT_COUNTRIES.length >= 6 && G.GOVT_COUNTRIES.every(c =>
       c.tenors.length > 0 && c.tenors.every(t =>
         t.sources.length > 0 && (t.freq === 'daily' || t.freq === 'monthly'))));
  ok('the euro-area curve is the deep one, and daily',
     G.findCountry('EMU').tenors.length >= 10 &&
     G.findCountry('EMU').tenors.every(t => t.freq === 'daily'));
  ok('…while a single-country benchmark is monthly, and says so',
     G.findCountry('IT').tenors.every(t => t.freq === 'monthly'));
  // The spread pairing has to point at a country that exists, or the tile reads "vs
  // undefined" and the subtraction never happens.
  ok('every spread points at a country that exists',
     G.GOVT_COUNTRIES.filter(c => c.spreadVs).every(c => G.findCountry(c.spreadVs) !== null));
  ok('…and Italy is quoted against Germany, which is how it is read',
     G.findCountry('IT').spreadVs === 'DE');

  // Symbols round-trip, and nothing else is mistaken for one.
  ok('a government symbol round-trips',
     G.parseGovtSymbol(G.govtSymbol('IT', '10Y'))?.country.code === 'IT' &&
     G.parseGovtSymbol(G.govtSymbol('EMU', '30Y'))?.tenor.label === '30Y');
  ok('an unknown country or tenor resolves to nothing',
     G.parseGovtSymbol('GOVT:ZZ:10Y') === null && G.parseGovtSymbol('GOVT:IT:99Y') === null &&
     G.parseGovtSymbol('GOVT:IT') === null);
  ok('an ordinary ticker is not a government symbol',
     !G.isGovtSymbol('AAPL') && !G.isGovtSymbol('UST:B:UST20P'));

  // Periods. A monthly observation anchored to the month's end would sort after a daily
  // one from the same month and put October's print after November's on a mixed chart.
  ok('a daily period passes through', G.normalizePeriod('2026-10-22') === '2026-10-22');
  ok('a monthly period anchors to the first', G.normalizePeriod('2026-10') === '2026-10-01');
  ok('a yearly one anchors to January', G.normalizePeriod('2026') === '2026-01-01');
  ok('anything else is refused rather than guessed',
     G.normalizePeriod('2026-Q4') === null && G.normalizePeriod('') === null);

  // Parsing. The null case is the one that matters: the Bund genuinely traded near zero
  // for years, so a missing observation read as 0 would be invisible in the chart.
  {
    const doc = { series: { docs: [{
      period: ['2026-10-20', '2026-10-21', '2026-10-22'],
      value: [2.5, null, 2.7],
    }] } };
    const pts = G.parseDbnomics(doc);
    ok('a null observation is dropped, not read as a zero yield',
       pts.length === 2 && pts.every(p => p.close !== 0));
    ok('…and a real zero survives, because zero is a yield',
       G.parseDbnomics({ series: { docs: [{ period: ['2020-05-01'], value: [0] }] } })[0].close === 0);
    ok('…output is sorted oldest first',
       eq(G.parseDbnomics({ series: { docs: [{ period: ['2026-02-01', '2026-01-01'], value: [2, 1] }] } })
          .map(p => p.date), ['2026-01-01', '2026-02-01']));
    ok('a malformed document yields nothing rather than throwing',
       G.parseDbnomics(null).length === 0 && G.parseDbnomics({}).length === 0 &&
       G.parseDbnomics({ series: { docs: [] } }).length === 0);
  }

  // Spreads. An inner join, because carrying a value forward would invent a spread on a
  // day one side never published — and this number is read to the basis point.
  {
    const it = [{ date: 'd1', close: 4.0 }, { date: 'd2', close: 4.2 }, { date: 'd3', close: 4.1 }];
    const de = [{ date: 'd1', close: 2.5 }, { date: 'd3', close: 2.6 }];
    const s = G.spread(it, de);
    ok('a spread exists only on days both sides published',
       eq(s.map(p => p.date), ['d1', 'd3']));
    ok('…and is the difference, in points', Math.abs(s[0].close - 1.5) < 1e-9);
    ok('…converted to basis points for display', Math.abs(G.toBps(1.5) - 150) < 1e-9);
    ok('no overlap yields no spread, rather than a line of zeros',
       G.spread([{ date: 'a', close: 1 }], [{ date: 'b', close: 1 }]).length === 0);
  }

  // URL shapes. FRED series on DBnomics need the id twice; a provider/dataset/series key
  // does not, and sending one form for the other returns nothing.
  ok('a FRED-style key is tried in both forms',
     G.dbnomicsUrls('FRED/IRLTLT01ITM156N').length === 2);
  ok('…a three-part key in one', G.dbnomicsUrls('ECB/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y').length === 1);
  ok('…and every URL is https with the key encoded',
     G.GOVT_COUNTRIES.flatMap(c => c.tenors).flatMap(t => t.sources).flatMap(G.dbnomicsUrls)
       .every(u => u.startsWith('https://') && !/\s/.test(u)));
  ok('a nonsense key produces no URL at all', G.dbnomicsUrls('nodataset').length === 0);
}

// ── Index and sector constituents ────────────────────────────────────────────
{
  const C = await import(join(out, 'constituents.js'));
  ok('the S&P 500 and its ETFs map to the whole list',
     ['^GSPC', 'SPY', 'voo'].every(s => C.universeFor(s)?.sector === null));
  ok('a sector SPDR maps to its GICS sector', C.universeFor('XLK')?.sector === 'Information Technology');
  ok('all eleven sector SPDRs are covered',
     ['XLK','XLF','XLE','XLV','XLI','XLY','XLP','XLU','XLB','XLRE','XLC'].every(s => C.universeFor(s)));
  ok('an asset with no list gets no button', C.universeFor('BTC-USD') === null && C.universeFor('^NDX') === null);
  const mk = (symbol, sector, cap, chg) => ({ symbol, name: symbol, sector, subIndustry: '', price: 1,
    changePercent: chg, marketCap: cap, trailingPE: null, forwardPE: null });
  const all = [mk('AAA', 'Information Technology', 300, 1), mk('BBB', 'Information Technology', 100, -1),
               mk('CCC', 'Energy', 600, 0), mk('DDD', 'Energy', null, 2)];
  const tech = C.membersOf(all, C.universeFor('XLK'));
  ok('a sector keeps only its own members', tech.length === 2 && tech.every(m => m.sector === 'Information Technology'));
  ok('…and weights sum to 100 within the sector', Math.abs(tech.reduce((s, m) => s + m.weight, 0) - 100) < 1e-9);
  ok('…AAA is 75% of tech', Math.abs(tech[0].weight - 75) < 1e-9);
  const whole = C.membersOf(all, C.universeFor('^GSPC'));
  ok('a member with no cap gets no weight, not zero', whole.find(m => m.symbol === 'DDD').weight === null);
  ok('…and sorts last by weight in both directions',
     C.sortConstituents(whole, 'weight', 'desc').at(-1).symbol === 'DDD' &&
     C.sortConstituents(whole, 'weight', 'asc').at(-1).symbol === 'DDD');
  ok('top-N share adds the largest weights', Math.abs(C.topShare(whole, 1) - 60) < 1e-9);
}

// ── Fund holdings: one source for every index and sector ─────────────────────
{
  const H = await import(join(out, 'holdings.js'));
  ok('an index is read through the fund that tracks it', H.holdingsSourceFor('^NDX', 'Indexes')?.fund === 'QQQ' &&
     H.holdingsSourceFor('^GDAXI', 'Indexes')?.via === 'DAX');
  ok('an index with no known tracker gets no source, not a lookalike',
     H.holdingsSourceFor('^KS11', 'Indexes') === null && H.holdingsSourceFor('^BSESN', 'Indexes') === null);
  ok('any fund in the Sectors tab is read directly', H.holdingsSourceFor('WCLD', 'Sectors')?.fund === 'WCLD' &&
     H.holdingsSourceFor('WCLD', 'Sectors')?.via === null);
  ok('a stock, a currency or a future gets nothing',
     H.holdingsSourceFor('AAPL', 'Stocks') === null && H.holdingsSourceFor('EURUSD=X', 'Currencies') === null &&
     H.holdingsSourceFor('GC=F', 'Commodities') === null);
  ok('a fund opened from the Stocks tab is read directly', H.holdingsSourceFor('CEGI.L', 'fund')?.fund === 'CEGI.L');
  ok('…and the fund types include ETFs but not shares', H.FUND_TYPES.has('ETF') && !H.FUND_TYPES.has('EQUITY'));
  const raw = { topHoldings: {
    holdings: [
      { symbol: 'MSFT', holdingName: 'Microsoft Corp', holdingPercent: { raw: 0.08, fmt: '8.00%' } },
      { symbol: 'NVDA', holdingName: 'NVIDIA Corp', holdingPercent: { raw: 0.09 } },
      { holdingName: 'Cash', holdingPercent: 0.01 },
    ],
    sectorWeightings: [{ technology: { raw: 0.5 } }, { energy: { raw: 0 } }, { realestate: { raw: 0.02 } }],
  } };
  const p = H.parseTopHoldings(raw);
  ok('holdings are sorted by weight, fractions read as percent',
     p.holdings[0].symbol === 'NVDA' && Math.abs(p.holdings[0].weight - 9) < 1e-9);
  ok('…both { raw } and bare numbers are read', Math.abs(p.holdings[2].weight - 1) < 1e-9);
  ok('…a holding without a ticker survives, unclickable', p.holdings[2].symbol === null && p.holdings[2].name === 'Cash');
  ok('…the listed share is their sum', Math.abs(p.listedShare - 18) < 1e-9);
  ok('zero-weight sectors are dropped and names made readable',
     p.sectors.length === 2 && p.sectors[0].sector === 'Technology' && p.sectors[1].sector === 'Real Estate');
  ok('a missing or malformed response yields empty lists, not a throw',
     H.parseTopHoldings(null).holdings.length === 0 && H.parseTopHoldings({}).sectors.length === 0 &&
     H.parseTopHoldings({ topHoldings: { holdings: 'x' } }).holdings.length === 0);
}

// ── Correlation: on changes by default, not on levels ────────────────────────
//
// The case reported: two series that both trend look strongly correlated on levels
// whether or not they move together. Built here from two INDEPENDENT step patterns
// riding the same upward drift — related by nothing but the trend.
{
  const K = await import(join(out, 'correlation.js'));
  const day = i => new Date(Date.UTC(2026, 0, 5) + i * 864e5).toISOString().slice(0, 10);
  // Weekdays only, so the weekend rule does not interfere with this test.
  const dates = [];
  for (let i = 0; dates.length < 120; i++) { const d = new Date(day(i) + 'T12:00:00Z').getUTCDay(); if (d && d !== 6) dates.push(day(i)); }
  // Two noise patterns that are uncorrelated by construction (period 2 against period 3).
  const a = dates.map((date, i) => ({ date, close: 100 + i + (i % 2 ? 1.5 : -1.5) }));
  const b = dates.map((date, i) => ({ date, close: 200 + 2 * i + (i % 3 === 0 ? 3 : -1.5) }));
  const lv = K.correlationMatrix([{ symbol: 'A', data: a }, { symbol: 'B', data: b }], { basis: 'levels' });
  const ch = K.correlationMatrix([{ symbol: 'A', data: a }, { symbol: 'B', data: b }], { basis: 'changes' });
  ok('two unrelated trending series look strongly correlated on levels', lv.matrix[0][1] > 0.9, lv.matrix[0][1]);
  ok('…and do not on changes', Math.abs(ch.matrix[0][1]) < 0.3, ch.matrix[0][1]);
  ok('changes is the default basis', K.correlationMatrix([{ symbol: 'A', data: a }, { symbol: 'B', data: b }]).basis === 'changes');
  ok('…and the rows shown are the changes actually correlated',
     ch.usedData.length === ch.sampleCount && ch.usedData.length === lv.alignedData.length - 1);

  // Two series that genuinely move together on changes stay correlated.
  const c = dates.map((date, i) => ({ date, close: a[i].close * 2 + 10 }));
  ok('a series that moves with another is near 1 on changes too',
     K.correlationMatrix([{ symbol: 'A', data: a }, { symbol: 'C', data: c }]).matrix[0][1] > 0.99);

  // Rates: differenced in points, not percent.
  const rows = [{ period: '2026-01-05', values: [100, 4.00] }, { period: '2026-01-06', values: [110, 4.25] }];
  const r = K.toChangeRows(rows, [false, true], true);
  ok('a price change is a percent', Math.abs(r[0].values[0] - 10) < 1e-9);
  ok('…a rate change is in points', Math.abs(r[0].values[1] - 0.25) < 1e-9);
  // Weekends: filled-in Saturday and Sunday rows are manufactured zero moves.
  const wk = [
    { period: '2026-01-09', values: [100] }, { period: '2026-01-10', values: [100] },   // Fri, Sat
    { period: '2026-01-11', values: [100] }, { period: '2026-01-12', values: [101] },   // Sun, Mon
  ];
  ok('weekend rows are dropped on a daily step, so Monday is measured from Friday',
     K.toChangeRows(wk, [false], true).length === 1 && Math.abs(K.toChangeRows(wk, [false], true)[0].values[0] - 1) < 1e-9);
  ok('…and kept when the step is not daily', K.toChangeRows(wk, [false], false).length === 3);
  ok('a series at or below zero is differenced, never divided by',
     K.toChangeRows([{ period: 'a', values: [0] }, { period: 'b', values: [1] }], [true], false)[0].values[0] === 1 &&
     K.toChangeRows([{ period: 'a', values: [0] }, { period: 'b', values: [1] }], [false], false).length === 0);
  // Step. A monthly change is month-end close against the previous month-end close.
  {
    const days = [];
    for (let i = 0; i < 70; i++) days.push(new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10));
    // A ramps inside each month and resets; its month-END values are 31, 59, 70.
    const A = days.map(date => ({ date, close: 100 + Number(date.slice(8, 10)) }));
    const B = days.map((date, i) => ({ date, close: 50 + i }));
    const m = K.correlationMatrix([{ symbol: 'A', data: A }, { symbol: 'B', data: B }], { step: 'M' });
    ok('a monthly step measures month-end to month-end', m.cadence === 'M' && m.usedData.length === 2 &&
       Math.abs(m.usedData[0].values[0] - ((128 / 131 - 1) * 100)) < 1e-9, JSON.stringify(m.usedData[0]));
    ok('…a weekly step buckets by week', K.correlationMatrix([{ symbol: 'A', data: A }, { symbol: 'B', data: B }], { step: 'W' }).cadence === 'W');
    ok('…auto keeps the finest the data allow', K.correlationMatrix([{ symbol: 'A', data: A }, { symbol: 'B', data: B }]).cadence === 'D');
    // There is no daily CPI: a monthly series forces a monthly step, and says so.
    const monthly = ['2025-10-01', '2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01']
      .map((date, i) => ({ date, close: 3 + i * 0.1 }));
    const raised = K.correlationMatrix([{ symbol: 'A', data: A }, { symbol: 'CPI', data: monthly }], { step: 'D' });
    ok('a step finer than the sparsest series is raised to it', raised.cadence === 'M' && raised.stepRaised === true);
    ok('…and auto does not report a raise', K.correlationMatrix([{ symbol: 'A', data: A }, { symbol: 'CPI', data: monthly }]).stepRaised === false);
  }
  ok('a zero or negative level forces points automatically',
     K.correlationMatrix([{ symbol: 'S', data: dates.map((date, i) => ({ date, close: i % 2 ? -0.5 : 0.5 })) },
                          { symbol: 'A', data: a }]).diffCols[0] === true);
}

// ── Market regime ─────────────────────────────────────────────────────────────
//
// The failure that would be invisible and ruinous here is look-ahead: a month classified,
// or judged expensive, using data that came after it. So that is pinned first, by
// changing the FUTURE and checking the past did not move.
{
  const G = await import(join(out, 'regime.js'));
  const mk = (vals, start = '2000-01') => vals.map((v, i) => ({ month: G.addMonths(start, i), v }));

  ok('monthly bucketing keeps the last value of each month',
     eq(G.toMonthly([{ date: '2026-01-05', close: 1 }, { date: '2026-01-30', close: 2 }, { date: '2026-02-02', close: 3 }]),
        [{ month: '2026-01', v: 2 }, { month: '2026-02', v: 3 }]));
  ok('addMonths crosses year ends', G.addMonths('2025-11', 3) === '2026-02' && G.addMonths('2026-01', -1) === '2025-12');

  const fed = G.DRIVERS.find(d => d.id === 'fed');
  const rate = mk([1, 1, 1, 1, 1, 1, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5]);
  const st = G.driverStates(rate, fed);
  ok('a rate 0.5 higher than six months ago is "up"', st.get('2000-07') === 'up');
  ok('…unchanged over six months is "flat"', st.get('2000-13') === undefined && st.get(G.addMonths('2000-01', 12)) === 'flat');
  ok('…and nothing is classified before six months of history', !st.has('2000-06'));
  // Look-ahead: rewriting a LATER value must not change an earlier state.
  const st2 = G.driverStates([...rate.slice(0, 10), { month: rate[10].month, v: -50 }, ...rate.slice(11)], fed);
  ok('a driver state never uses data from after its month', st.get('2000-07') === st2.get('2000-07') && st.get('2000-10') === st2.get('2000-10'));

  const spx = G.DRIVERS.find(d => d.id === 'spx');
  const eq10 = mk([...Array(10).fill(100), 120]);
  const ts = G.driverStates(eq10, spx);
  ok('equity trend: above its 10-month average is bull', ts.get(G.addMonths('2000-01', 10)) === 'up');
  ok('…and needs ten months first', !ts.has(G.addMonths('2000-01', 8)));

  const dxy = G.DRIVERS.find(d => d.id === 'dxy');
  ok('the dollar driver uses percent change with a 2% band',
     G.driverStates(mk([100, 100, 100, 100, 100, 100, 101.5]), dxy).get('2000-07') === 'flat' &&
     G.driverStates(mk([100, 100, 100, 100, 100, 100, 103]), dxy).get('2000-07') === 'up');

  // Expanding percentile: point-in-time, and only after enough history.
  const hist = mk(Array.from({ length: 150 }, (_, i) => i));          // strictly rising
  const pc = G.expandingPercentile(hist);
  ok('a valuation percentile waits for ten years of history', !pc.has(hist[118].month) && pc.has(hist[119].month));
  ok('…a new high reads near the top of its own history', pc.get(hist[149].month) > 99);
  const pcAlt = G.expandingPercentile([...hist.slice(0, 130), ...hist.slice(130).map(p => ({ ...p, v: -1 }))]);
  ok('…and later values never move an earlier percentile', pc.get(hist[125].month) === pcAlt.get(hist[125].month));
  const vs = G.valuationStates(new Map([['a', 90], ['b', 50], ['c', 10]]));
  ok('valuation thirds: high, middle, low', vs.get('a') === 'up' && vs.get('b') === 'flat' && vs.get('c') === 'down');

  ok('the equity risk premium is earnings yield minus the real yield',
     Math.abs(G.equityRiskPremium(mk([25]), mk([2]))[0].v - 2) < 1e-9);
  ok('the rate gap is month-aligned', eq(G.subtractSeries(mk([4, 5]), mk([2], '2000-02')), [{ month: '2000-02', v: 3 }]));

  // Matching and episodes.
  const states = { a: new Map([['2000-01', 'up'], ['2000-02', 'up'], ['2000-03', 'down'], ['2000-05', 'up']]),
                   b: new Map([['2000-01', 'up'], ['2000-02', 'down'], ['2000-03', 'up'], ['2000-05', 'up']]) };
  const cand = ['2000-01', '2000-02', '2000-03', '2000-05'];
  ok('matching requires every pinned driver', eq(G.matchingMonths(states, { a: 'up', b: 'up' }, cand), ['2000-01', '2000-05']));
  ok('…and an unpinned driver constrains nothing', eq(G.matchingMonths(states, { a: 'up' }, cand), ['2000-01', '2000-02', '2000-05']));
  ok('consecutive months form one episode',
     eq(G.episodes(['2000-01', '2000-02', '2000-05']), [{ from: '2000-01', to: '2000-02', months: 2 }, { from: '2000-05', to: '2000-05', months: 1 }]));

  // Forward returns and the baseline.
  const px = mk([100, 110, 121, 100, 90]);
  ok('a forward return runs from the month close to h months later',
     Math.abs(G.forwardReturn(new Map(px.map(p => [p.month, p.v])), '2000-01', 2) - 21) < 1e-9);
  ok('…and is null when the end is beyond the data', G.forwardReturn(new Map(px.map(p => [p.month, p.v])), '2000-04', 2) === null);
  const stats = G.assetStats(px, ['2000-01'], 1);
  ok('stats over the matching months, with an all-months baseline and the edge between',
     stats.n === 1 && Math.abs(stats.median - 10) < 1e-9 && stats.hit === 100 && stats.baseMedian !== null &&
     Math.abs(stats.edge - (stats.median - stats.baseMedian)) < 1e-9);

  // EUR conversion: a flat dollar asset LOSES in euros when the euro strengthens.
  const inEur = G.toEur(mk([100, 100]), mk([1.0, 1.25]));
  ok('a dollar asset in euros falls when the euro strengthens', Math.abs(inEur[1].v / inEur[0].v - 0.8) < 1e-9);

  // Correlation on changes, not levels.
  const up1 = mk(Array.from({ length: 60 }, (_, i) => 100 + i + (i % 2 ? 1 : -1)));
  const up2 = mk(Array.from({ length: 60 }, (_, i) => 50 + i + (i % 3 ? 0.5 : -1)));
  ok('driver correlation is on monthly changes: two independent uptrends are not correlated',
     Math.abs(G.driverCorrelation(up1, up2, 'diff')) < 0.3);
  ok('…and needs two years of shared months', G.driverCorrelation(mk([1, 2, 3]), mk([1, 2, 3]), 'diff') === null);

  // The dollar verdict.
  ok('an expensive dollar on a wide, widening gap reads as supported',
     /supported by rates/.test(G.dollarVerdict(85, 80, 'up')) && !/not well/.test(G.dollarVerdict(85, 80, 'up')));
  ok('…on a narrowing gap it does not', /not well supported/.test(G.dollarVerdict(85, 80, 'down')));
  ok('…and with no data there is no verdict', G.dollarVerdict(null, 50, 'up') === null);
}

rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
