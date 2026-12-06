/**
 * Registry of the single-asset spot underlyings a v3 manifest can name. One
 * entry per market kind: what it measures, how it is fed, what it pays, and
 * the basis risk that is stated wherever the market is shown. Adding a spot
 * asset is one entry here plus a CLI alias in KIND_ALIASES.
 *
 * Every price is reduced to one positive integer ("micros", micro-USD per
 * unit). The index is 100 * price / baseline price, so the baseline is index
 * 100 for every kind.
 */

export interface SpotSpec {
  /** Plain-language name, used verbatim in evidence and the API. */
  label: string;
  units: string;
  /** Short phrase for the UI: "Pays more if ...". */
  paysMoreIf: string;
  /** Operator-facing source description stored in the manifest (`gpuSku`). */
  sku: string;
  /** Primary source URL stored in the manifest (`gpuSource`, https). */
  sourceUrl: string;
  /** Honest basis risk, repeated in docs and the API. */
  basisRisk: string;
  /** Default +/- band around index 100, in percent. */
  defaultBandPct: number;
  /** Plausible bounds in price units (USD per unit; IDR per USD for usd-idr); anything outside is a parse error. */
  minUsd: number;
  maxUsd: number;
  /** Per-source symbols. Absent for FX kinds (usd-idr), which read currency-rate APIs instead. */
  kraken?: string;
  coingecko?: string;
  /** Absent when the exchange does not list the asset (SAUCE is on neither). */
  coinbase?: string;
  binance?: string;
  /** Hyperliquid coin name in allMids; absent when Hyperliquid does not list the asset (USDT, SAUCE). */
  hyperliquid?: string;
  /** MEXC spot symbol, e.g. SAUCEUSDT (USDT-quoted). */
  mexc?: string;
  /** SaucerSwap token id (0.0.x); its API price is derived from on-chain pools, so it is a DEX source. */
  saucerswap?: string;
  /**
   * Explicit source list, frozen by the label like any other. Absent means the Coinbase/Kraken/Binance/CoinGecko
   * family (plus Hyperliquid), see spot-feed.ts.
   */
  sources?: readonly ('coinbase' | 'kraken' | 'binance' | 'coingecko' | 'hyperliquid' | 'mexc' | 'saucerswap' | 'openerapi' | 'frankfurter' | 'coinbasefx' | 'indodax')[];
  /**
   * Oldest a source's own reported timestamp may be before its answer is refused. Only set for kinds with
   * daily sources (usd-idr): a rate published once a day is routinely 20+ hours old and still current.
   */
  maxSourceAgeSeconds?: number;
  /**
   * Sanity bound: a source further than this many percent from the median of all answers is dropped before the
   * quorum is counted. Only set for thin assets where one source (a DEX pool) could be pushed around.
   */
  maxDeviationPct?: number;
}

const SPOT_BASIS = 'Exchange last-trade prices; Binance quotes USDT, treated as USD, so USDT depeg risk is part of the basis.';
const SOURCES_LABEL = 'Coinbase, Kraken, Binance, CoinGecko';
/** Label frozen into a new manifest; naming Hyperliquid is what opts a market into the fifth source (see spotSourcesFor). */
const sku = (pair: string, unit: string, hl = true) => `${pair} spot per ${unit}: 5-min rolling median of ${SOURCES_LABEL}${hl ? ', Hyperliquid' : ''}`;

export const UNDERLYINGS = {
  'hbar-usd': {
    label: 'HBAR/USD', units: 'micro-usd-per-hbar', paysMoreIf: 'HBAR/USD rises',
    sku: sku('HBAR/USD', 'HBAR'),
    sourceUrl: 'https://api.coinbase.com/v2/prices/HBAR-USD/spot', defaultBandPct: 25, minUsd: 0.005, maxUsd: 2,
    coinbase: 'HBAR-USD', kraken: 'HBARUSD', binance: 'HBARUSDT', coingecko: 'hedera-hashgraph', hyperliquid: 'HBAR',
    basisRisk: `${SPOT_BASIS} HBAR/USD only roughly proxies an agent's gas exposure: fees are fixed in USD and paid in HBAR.`,
  },
  'btc-usd': {
    label: 'BTC/USD', units: 'micro-usd-per-btc', paysMoreIf: 'BTC/USD rises',
    sku: sku('BTC/USD', 'BTC'),
    sourceUrl: 'https://api.coinbase.com/v2/prices/BTC-USD/spot', defaultBandPct: 15, minUsd: 1_000, maxUsd: 10_000_000,
    coinbase: 'BTC-USD', kraken: 'XBTUSD', binance: 'BTCUSDT', coingecko: 'bitcoin', hyperliquid: 'BTC',
    basisRisk: SPOT_BASIS,
  },
  'eth-usd': {
    label: 'ETH/USD', units: 'micro-usd-per-eth', paysMoreIf: 'ETH/USD rises',
    sku: sku('ETH/USD', 'ETH'),
    sourceUrl: 'https://api.coinbase.com/v2/prices/ETH-USD/spot', defaultBandPct: 20, minUsd: 50, maxUsd: 1_000_000,
    coinbase: 'ETH-USD', kraken: 'ETHUSD', binance: 'ETHUSDT', coingecko: 'ethereum', hyperliquid: 'ETH',
    basisRisk: SPOT_BASIS,
  },
  'usdt-usd': {
    label: 'USDT/USD, the Tether stablecoin price in dollars', units: 'micro-usd-per-usdt',
    paysMoreIf: 'USDT trades higher against the dollar than when the market opened',
    sku: sku('USDT/USD', 'USDT', false),
    sourceUrl: 'https://api.coinbase.com/v2/prices/USDT-USD/spot', defaultBandPct: 3, minUsd: 0.5, maxUsd: 1.5,
    coinbase: 'USDT-USD', kraken: 'USDTUSD', binance: 'USDTUSD', coingecko: 'tether',
    basisRisk: 'Exchange last-trade prices of USDT against USD (Binance via its USDTUSD pair). The index is relative to the price at market open, not to exactly $1: a stablecoin that opens at $0.9987 starts at index 100. It tracks de-pegging, but trades on thin dollar books can print wide spikes; the 5-minute median damps single prints.',
  },
  'usdc-usd': {
    label: 'USDC/USD, the Circle stablecoin price in dollars', units: 'micro-usd-per-usdc',
    paysMoreIf: 'USDC trades higher against the dollar than when the market opened',
    sku: sku('USDC/USD', 'USDC', false),
    sourceUrl: 'https://api.kraken.com/0/public/Ticker?pair=USDCUSD', defaultBandPct: 3, minUsd: 0.5, maxUsd: 1.5,
    coinbase: 'USDC-USD', kraken: 'USDCUSD', binance: 'USDCUSD', coingecko: 'usd-coin',
    basisRisk: 'Exchange last-trade prices of USDC against USD (Kraken, Binance USDCUSD, CoinGecko). Coinbase quotes USDC at a fixed 1:1 conversion, so it adds no depeg signal: a real depeg must show on the other three for the median to move. The index is relative to the price at market open, not to exactly $1. USDC is about 99% of the stablecoins on Hedera, which is why this market exists.',
  },
  'paxg-usd': {
    label: 'PAXG/USD, tokenized gold, a proxy for the gold price', units: 'micro-usd-per-paxg',
    paysMoreIf: 'gold (via PAXG/USD) rises',
    sku: `PAXG/USD, tokenized gold, a proxy for the gold price: 5-min rolling median of ${SOURCES_LABEL}, Hyperliquid`,
    sourceUrl: 'https://api.coinbase.com/v2/prices/PAXG-USD/spot', defaultBandPct: 5, minUsd: 200, maxUsd: 100_000,
    coinbase: 'PAXG-USD', kraken: 'PAXGUSD', binance: 'PAXGUSDT', coingecko: 'pax-gold', hyperliquid: 'PAXG',
    basisRisk: `${SPOT_BASIS} PAXG is a token backed by one fine troy ounce of gold, not the gold spot or futures price: it can trade at a premium or discount to it, and it keeps trading when gold markets are shut.`,
  },
  'sauce-usd': {
    label: 'SAUCE/USD, the SaucerSwap token on Hedera', units: 'micro-usd-per-sauce', paysMoreIf: 'SAUCE/USD rises',
    sku: 'SAUCE/USD per SAUCE: 5-min median of Kraken, MEXC, CoinGecko, SaucerSwap; 3 of 4, 10% outlier cut',
    sourceUrl: 'https://api.kraken.com/0/public/Ticker?pair=SAUCEUSD', defaultBandPct: 25, minUsd: 0.0005, maxUsd: 1,
    kraken: 'SAUCEUSD', coingecko: 'saucerswap', mexc: 'SAUCEUSDT', saucerswap: '0.0.731861',
    sources: ['kraken', 'mexc', 'coingecko', 'saucerswap'], maxDeviationPct: 10,
    basisRisk: 'A thin oracle next to BTC: SAUCE trades about $0.2M a day. Four sources (Kraken, MEXC, CoinGecko and the SaucerSwap API) must give three usable prices after any source more than 10% from the median is dropped. SaucerSwap is derived from on-chain DEX pools, which can be pushed around with enough capital (the oracle-manipulation lesson), and CoinGecko aggregates venues that include it, so the sources are not fully independent. MEXC quotes USDT, treated as USD. Wide moves are normal for a small-cap token.',
  },
  'usd-idr': {
    label: 'USD/IDR, the Indonesian rupiah per US dollar', units: 'micro-idr-per-usd',
    paysMoreIf: 'USD/IDR rises, so the rupiah is weaker',
    sku: 'USD/IDR per 1 USD: 5-min median of open.er-api, Frankfurter, Coinbase FX, Indodax; 3 of 4, 2% cut',
    sourceUrl: 'https://open.er-api.com/v6/latest/USD', defaultBandPct: 10, minUsd: 5_000, maxUsd: 60_000,
    sources: ['openerapi', 'frankfurter', 'coinbasefx', 'indodax'], maxDeviationPct: 2, maxSourceAgeSeconds: 4 * 86_400,
    basisRisk: 'Four sources of different freshness: open.er-api.com and Frankfurter (ECB reference rates) publish about once a day, Coinbase exchange-rates and Indodax (USDT/IDR, a crypto venue, USDT treated as USD so a USDT depeg is part of the basis and it can sit slightly above the official rate) move continuously. Three of four must remain after any source more than 2% from the median is dropped. The index is smooth and hard to push, but slow: an intraday move may not show until the daily sources update. Daily sources may be up to 4 days old (ECB weekends and holidays) and still count. This is a spot index of the rupiah against the dollar, not a bank forward or the rate your bank gives you.',
  },
} as const satisfies Record<string, SpotSpec>;

export type UnderlyingKind = keyof typeof UNDERLYINGS;

export const UNDERLYING_KINDS = Object.keys(UNDERLYINGS) as UnderlyingKind[];

export const isUnderlyingKind = (v: unknown): v is UnderlyingKind => typeof v === 'string' && Object.hasOwn(UNDERLYINGS, v);

export const underlyingSpec = (k: UnderlyingKind): SpotSpec => UNDERLYINGS[k];

/** CLI `--kind` aliases (`--kind btc` selects `btc-usd`). */
export const KIND_ALIASES: Record<string, UnderlyingKind> = {
  hbar: 'hbar-usd', btc: 'btc-usd', eth: 'eth-usd', gold: 'paxg-usd', 'usdt-peg': 'usdt-usd', 'usdc-peg': 'usdc-usd', sauce: 'sauce-usd', 'usd-idr': 'usd-idr',
};

/**
 * The odds of one Polymarket market (see polymarket.ts). Not a spot asset: it has no exchange symbols,
 * so it lives beside the registry instead of in it. The market it names (slug, token id, title) is
 * frozen per market in the manifest's `polymarket` block. Prices are micro-probability: 1_000_000 = a
 * 100% chance, and the index is 100 * p / p0 like every other kind.
 */
export const POLYMARKET_KIND = 'polymarket' as const;

export const POLYMARKET_SPEC = {
  units: 'micro-probability',
  paysMoreIf: 'the Polymarket odds rise',
  basisRisk: 'Settles on the Polymarket YES odds at expiry, NOT on how the event finally resolves: a hedge pays on the odds moving, so a position held to resolution can still win or lose differently. Two sources only (Polymarket Gamma outcomePrices and the CLOB midpoint), both run by Polymarket and reading the same market, so they catch a bad parse or a thin book but not Polymarket itself being wrong or manipulated. Thin markets can move several points on small trades; the 5-minute median damps single prints. A resolved or pinned market is refused, so a market whose event resolves before expiry may fail to settle.',
} as const;
