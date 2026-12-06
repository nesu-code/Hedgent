// The web app has no test runner of its own; its display helpers are pure, so they are checked here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Market } from '../../web/src/lib/api.js';
import { bestMultiple, fmtMultiple, fmtPayout, isLongShot, isThreshold, askPrice, marketTicker } from '../../web/src/lib/market.js';
import { breakEvenLevel, bandRule, formatPrice, marketQuestion, payoutSentence, rangeLine, referenceLabel, priceOf } from '../../web/src/lib/price.js';
import { buttonFor, chipFor, sideLabels, sideSubtitle } from '../../web/src/lib/sides.js';

function market(over: { threshold?: boolean; lowerE6: string; upperE6: string; baseline: number; current: number; kind?: 'btc-usd' | 'sauce-usd' | 'usd-idr'; unit?: string }): Market {
  const baselineMicros = String(Math.round(over.baseline * 1e6));
  const idx = (over.current / over.baseline) * 100;
  return {
    address: '0x0000000000000000000000000000000000000001', seriesId: 's', longToken: '0x01', shortToken: '0x02', maker: '', expiry: 2_000_000_000,
    settlementDeadline: 2_000_001_000, lowerE6: over.lowerE6, upperE6: over.upperE6, status: 'open', hashscanUrl: '',
    index: { indexE6: String(Math.round(idx * 1e6)), observedAt: 1, mode: 'live', evidenceHash: '0x' },
    fairMicros: null, payouts: null,
    underlying: {
      kind: over.kind ?? 'btc-usd', label: 'BTC/USD', paysMoreIf: '', basisRisk: '', mode: 'live', priceSku: '', priceSource: '', priceUnits: '',
      baselinePriceMicros: baselineMicros,
      ...(over.threshold ? { threshold: { strikeMicros: baselineMicros } } : {}),
      price: { unit: over.unit ?? 'USD', label: 'BTC/USD', baseline: over.baseline, current: over.current, lower: (over.baseline * Number(over.lowerE6)) / 1e8, upper: (over.baseline * Number(over.upperE6)) / 1e8, decimals: 0 },
    },
  } as Market;
}

const tail = market({ lowerE6: '98000000', upperE6: '140000000', baseline: 44_000, current: 44_000 });
const threshold = market({ threshold: true, lowerE6: '99500000', upperE6: '100500000', baseline: 44_000, current: 43_900 });
const NOW = 1_999_000_000;

test('multiples: formatting for long shots, floored so the best case is never overstated', () => {
  assert.equal(bestMultiple(0.0476 * 1.02), 20.5);
  assert.equal(fmtMultiple(2), '2x');
  assert.equal(fmtMultiple(4.2), '4.2x');
  assert.equal(fmtMultiple(20.6), '20x');
  assert.equal(fmtMultiple(5000), '1,000x+');
  assert.equal(fmtPayout(206.7), '$206');
  assert.equal(fmtPayout(12.34), '$12.34');
  assert.equal(isLongShot(0.2), true); // exactly 5x
  assert.equal(isLongShot(0.21), false);
  assert.equal(isLongShot(0.5), false);
  assert.equal(isLongShot(null), false);
});

test('tail market: the Rises claim is the long shot, the question stays a plain "higher" question', () => {
  const rises = askPrice(tail, 'LONG');
  const falls = askPrice(tail, 'SHORT');
  assert.ok(rises !== null && falls !== null);
  assert.ok(Math.abs(rises - (2 / 42) * 1.02) < 1e-6);
  assert.equal(isLongShot(rises), true);
  assert.equal(isLongShot(falls), false);
  assert.equal(fmtMultiple(bestMultiple(rises)), '20x');
  assert.equal(marketQuestion(tail, NOW), `Will BTC be higher in ${marketQuestion(tail, NOW).match(/in (.+)\?/)![1]}?`);
  assert.match(rangeLine(tail), /^Pays out between \$43,120 and \$61,600$/);
  assert.equal(buttonFor(tail, 'LONG'), '▲ Up');
  assert.equal(isThreshold(tail), false);
});

test('threshold market: Yes/No wording, strike line and question', () => {
  assert.equal(isThreshold(threshold), true);
  assert.equal(marketQuestion(threshold, NOW), 'Will BTC end above $44,000?');
  assert.equal(marketQuestion({ ...threshold, status: 'settled' }, NOW), 'Did BTC end above $44,000?');
  assert.equal(buttonFor(threshold, 'LONG'), 'Yes');
  assert.equal(buttonFor(threshold, 'SHORT'), 'No');
  assert.equal(chipFor(threshold, 'LONG'), 'Yes');
  assert.equal(chipFor(tail, 'LONG'), 'Rises');
  assert.deepEqual(sideLabels(threshold), { LONG: 'Yes, BTC ends above $44,000', SHORT: 'No, BTC ends at or below $44,000' });
  assert.equal(rangeLine(threshold), 'Strike $44,000. Yes pays $1 at $44,220 or more and $0 at $43,780 or less');
  assert.match(payoutSentence(threshold, 'LONG'), /BTC will end ABOVE \$44,000/);
  assert.match(payoutSentence(threshold, 'SHORT'), /BTC will end AT OR BELOW \$44,000/);
  assert.match(bandRule(threshold), /^Yes pays \$0 if BTC ends at or below \$43,780, \$1 at or above \$44,220.*No pays the rest\.$/);
  assert.equal(referenceLabel(threshold, priceOf(threshold)!), 'Strike $44,000');
  assert.equal(referenceLabel(tail, priceOf(tail)!), 'Open $44,000');
  // spot $43,900 is inside the window: Yes fair is between 0 and 1, not pinned
  const yes = askPrice(threshold, 'LONG')!;
  assert.ok(yes > 0.25 && yes < 0.35, `Yes ask ${yes}`);
});

test('SAUCE ticker', () => {
  const sauce = market({ kind: 'sauce-usd', lowerE6: '75000000', upperE6: '125000000', baseline: 0.0075, current: 0.0075 });
  assert.equal(marketTicker(sauce), 'SAUCE');
});

test('USD/IDR: Rp prices with separators, rupiah wording, plain Up/Down subtitles', () => {
  const idr = market({ kind: 'usd-idr', unit: 'IDR per USD', lowerE6: '95000000', upperE6: '111000000', baseline: 18_400, current: 18_413 });
  const info = priceOf(idr)!;
  assert.equal(formatPrice(info, 18_413), 'Rp 18,413');
  assert.equal(formatPrice(info, 20_424), 'Rp 20,424');
  assert.equal(marketTicker(idr), 'USD/IDR');
  assert.equal(marketQuestion(idr, 2_000_000_000 - 6 * 86_400), 'Will the rupiah be weaker in 6 days? (USD/IDR above Rp 18,400)');
  assert.match(payoutSentence(idr, 'LONG'), /the rupiah will be WEAKER.* Rp 20,424 or more, each claim pays \$1/);
  assert.match(payoutSentence(idr, 'SHORT'), /the rupiah will be STRONGER/);
  assert.match(bandRule(idr), /Rises pays \$0 if USD\/IDR ends at or below Rp 17,480, \$1 at or above Rp 20,424/);
  assert.deepEqual(sideLabels(idr), { LONG: 'Up', SHORT: 'Down' });
  assert.equal(buttonFor(idr, 'LONG'), '▲ Up');
  assert.equal(sideSubtitle(idr, 'LONG'), 'Rupiah weaker');
  assert.equal(sideSubtitle(idr, 'SHORT'), 'Rupiah stronger');
  assert.equal(sideSubtitle(tail, 'LONG'), null);
  // break-even is printed as a rupiah level, not dollars
  assert.equal(breakEvenLevel(idr, 'LONG', 0.3125), 'Rp 18,400');
});
