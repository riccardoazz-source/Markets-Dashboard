export interface QuoteData {
  symbol: string;
  name: string;
  price: number;
  previousClose?: number;
  change: number;
  changePercent: number;
  currency: string;
  trailingPE?: number | null;
  forwardPE?: number | null;
  marketCap?: number | null;
  high52w?: number | null;
  low52w?: number | null;
  fiftyTwoWeekChangePercent?: number | null;
  ytdChangePercent?: number | null;
  mtdChangePercent?: number | null;
  oneMonthChangePercent?: number | null;
  threeMonthChangePercent?: number | null;
  sixMonthChangePercent?: number | null;
  fiveYearChangePercent?: number | null;
  /** Annualized 5-year CAGR (%). Annualized over actual span when <5y of data. */
  fiveYearCagrPercent?: number | null;
  /** True when ≥5y of data backs the CAGR; false → display an asterisk. */
  fiveYearFull?: boolean;
  volume?: number | null;
  /** Trailing annual dividend yield as a decimal (e.g. 0.012 = 1.2%). Present and > 0 when the asset pays dividends. */
  dividendYield?: number | null;
  /** Latest 200-week SMA (cadence-scaled). Null when <~4y of data. */
  sma200w?: number | null;
  /** Latest 200-day SMA (last 200 trading closes). Null when <200 closes available. */
  sma200d?: number | null;
}

export interface HistoricalPoint {
  date: string;
  close: number;
  /** Daily traded volume. Present only when the source reports it — coverage varies
   *  by ticker, so anything reading it must handle its absence. */
  volume?: number;
}

export interface CurrencyRate {
  pair: string;
  from: string;
  to: string;
  rate: number;
  change?: number;
  changePercent?: number;
}

export interface CurrencyHistoricalPoint {
  date: string;
  rate: number;
}

export interface CryptoData {
  id: string;
  symbol: string;
  name: string;
  price: number;
  change24h: number;
  change24hPercent: number;
  change7dPercent?: number;
  change1yPercent?: number | null;
  mtdChangePercent?: number | null;
  oneMonthChangePercent?: number | null;
  threeMonthChangePercent?: number | null;
  sixMonthChangePercent?: number | null;
  ytdChangePercent?: number | null;
  fiveYearChangePercent?: number | null;
  /** Annualized 5-year CAGR (%). Annualized over actual span when <5y of data. */
  fiveYearCagrPercent?: number | null;
  /** True when ≥5y of data backs the CAGR; false → display an asterisk. */
  fiveYearFull?: boolean;
  /** Latest 200-week SMA (cadence-scaled). Null when <~4y of data. */
  sma200w?: number | null;
  /** Latest 200-day SMA (last 200 trading closes). Null when <200 closes available. */
  sma200d?: number | null;
  marketCap: number;
  volume24h: number;
  image?: string;
}

export interface SectorData {
  symbol: string;
  name: string;
  category: string;
  price: number;
  changePercent: number;
  ytdReturn?: number;
  oneMonthReturn?: number | null;
  threeMonthReturn?: number | null;
  sixMonthReturn?: number | null;
  oneYearReturn?: number;
  rank?: number;
}

export interface AssetConfig {
  symbol: string;
  name: string;
  category: string;
  region?: string;
  type: 'index' | 'etf' | 'crypto' | 'commodity' | 'currency' | 'sector' | 'macro';
}

export type Timeframe = '1D' | '1W' | 'MTD' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | '10Y' | 'MAX';

export interface CAGRData {
  timeframe: Timeframe;
  return: number;
  cagr: number;
  startDate: string;
  endDate: string;
  startPrice: number;
  endPrice: number;
}

export interface CompareAsset {
  symbol: string;
  name: string;
  type: string;
  color: string;
  /** Series displayed on the chart (may be normalized) — price-only */
  data: HistoricalPoint[];
  /** Normalized (or absolute) total-return series for the chart second line */
  trData?: HistoricalPoint[];
  /** Raw price series (always absolute, in original units), used for stats */
  rawData?: HistoricalPoint[];
  /** Total-return series (price + reinvested dividends, absolute units) */
  totalReturnData?: HistoricalPoint[];
  cagr?: number;
  totalReturn?: number;
  /** CAGR including reinvested dividends */
  cagrWithDiv?: number;
  /** IRR (annualized) treating dividends as cash distributions */
  irr?: number;
  /** What the IRR is made of — see irrBreakdown in lib/utils. */
  irrParts?: {
    entry: number; exit: number; divSum: number; count: number;
    divPctOfEntry: number; cashMultiple: number; paybackDate: string | null;
    suspect: { date: string; amount: number; price: number }[];
  } | null;
  dividends?: { date: string; amount: number }[];
  /**
   * The asset pays dividends, but none fall inside the window on screen (typically
   * because "Aligned start" trimmed the window past its last ex-date). Lets the card
   * say so instead of silently dropping the total-return line and the IRR.
   */
  divsOutsideWindow?: boolean;
  /** True for synthetic spread series (assetA − assetB) built in Compare. */
  isSpread?: boolean;
}
