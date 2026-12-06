import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bandWidthIndexPoints, exposureKey, exposureSide, loadExposures, parseExposures, remainingUnits, scenario, targetUnits } from '../src/agent/exposure.js';

const good = { id: 'gpu-bill', label: 'GPU bill', valueUsd: 1000, hurtsWhen: 'up', hedgeRatioPct: 50, kind: 'gpu' };

test('parse accepts a valid profile', () => {
  assert.deepEqual(parseExposures([good]), [good]);
});

test('parse rejects unknown keys, duplicates, bad numbers and bad enums', () => {
  assert.throws(() => parseExposures({}), /array/);
  assert.throws(() => parseExposures([{ ...good, extra: 1 }]), /unknown keys/);
  assert.throws(() => parseExposures([good, good]), /duplicate id/);
  assert.throws(() => parseExposures([{ ...good, valueUsd: 0 }]), /valueUsd/);
  assert.throws(() => parseExposures([{ ...good, valueUsd: Infinity }]), /valueUsd/);
  assert.throws(() => parseExposures([{ ...good, valueUsd: '5' }]), /valueUsd/);
  assert.throws(() => parseExposures([{ ...good, hedgeRatioPct: 0 }]), /hedgeRatioPct/);
  assert.throws(() => parseExposures([{ ...good, hedgeRatioPct: 101 }]), /hedgeRatioPct/);
  assert.throws(() => parseExposures([{ ...good, hurtsWhen: 'sideways' }]), /hurtsWhen/);
  assert.throws(() => parseExposures([{ ...good, kind: '' }]), /kind/);
  const { label: _label, ...noLabel } = good;
  assert.throws(() => parseExposures([noLabel]), /label/);
});

test('loadExposures: missing file is not configured; invalid file throws', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'exposures-'));
  assert.equal(loadExposures({ HEDGENT_EXPOSURES_FILE: path.join(dir, 'none.json') }), null);
  const file = path.join(dir, 'e.json');
  writeFileSync(file, JSON.stringify([good]));
  assert.deepEqual(loadExposures({ HEDGENT_EXPOSURES_FILE: file }), [good]);
  writeFileSync(file, '[{"id":"x"}]');
  assert.throws(() => loadExposures({ HEDGENT_EXPOSURES_FILE: file }));
});

test('side: a cost that rises with the index is LONG, an asset that falls is SHORT', () => {
  assert.equal(exposureSide({ hurtsWhen: 'up' }), 'LONG');
  assert.equal(exposureSide({ hurtsWhen: 'down' }), 'SHORT');
});

test('sizing: band 75-125 is 0.5 claim per $1 hedged', () => {
  const width = bandWidthIndexPoints(75_000_000n, 125_000_000n);
  assert.equal(width, 50);
  assert.equal(targetUnits({ valueUsd: 1000, hedgeRatioPct: 100 }, width), 500);
  assert.equal(targetUnits({ valueUsd: 1000, hedgeRatioPct: 50 }, width), 250);
  assert.equal(targetUnits({ valueUsd: 99.9, hedgeRatioPct: 10 }, width), 4, 'floors');
  assert.equal(targetUnits({ valueUsd: 1, hedgeRatioPct: 1 }, width), 0);
});

test('remaining never goes negative', () => {
  assert.equal(remainingUnits(250, 100), 150);
  assert.equal(remainingUnits(250, 250), 0);
  assert.equal(remainingUnits(250, 900), 0);
});

const band = { lowerE6: 75_000_000n, upperE6: 125_000_000n, indexE6: 100_000_000n };

test('scenario: LONG hedge for a cost that rises, inside the band', () => {
  // +10 points = +0.2 payout per claim; 250 claims => $50 against a $100 loss.
  const s = scenario({ valueUsd: 1000, hurtsWhen: 'up' }, band, 250);
  assert.deepEqual(s, { label: 'Simulation, not a result', shiftPct: 10, exposureChangeUsd: -100, hedgePayoutUsd: 50, netUsd: -50 });
});

test('scenario: SHORT hedge for an asset that falls', () => {
  const s = scenario({ valueUsd: 1000, hurtsWhen: 'down' }, band, 250);
  assert.deepEqual(s, { label: 'Simulation, not a result', shiftPct: -10, exposureChangeUsd: -100, hedgePayoutUsd: 50, netUsd: -50 });
});

test('scenario: payout is clamped at the band edge, null without hedged units', () => {
  const nearTop = { ...band, indexE6: 120_000_000n };
  // LONG pays 0.9 at 120 and 1.0 at the clamp (130 -> 1.0): only +0.1 per claim.
  const s = scenario({ valueUsd: 1000, hurtsWhen: 'up' }, nearTop, 100);
  assert.equal(s?.hedgePayoutUsd, 10);
  assert.equal(scenario({ valueUsd: 1000, hurtsWhen: 'up' }, band, 0), null);
});

test('polymarket exposures need a slug; other kinds refuse one; the match key includes the slug', () => {
  const pm = { id: 'pm-yes', label: 'YES on a Polymarket market', valueUsd: 300, hurtsWhen: 'down', hedgeRatioPct: 50, kind: 'polymarket', slug: 'will-satoshi-move-any-bitcoin-in-2026' };
  assert.deepEqual(parseExposures([pm]), [pm]);
  assert.equal(exposureSide(pm as never), 'SHORT');
  assert.equal(exposureKey(pm as never), 'polymarket:will-satoshi-move-any-bitcoin-in-2026');
  assert.equal(exposureKey(good as never), 'gpu');
  const { slug: _slug, ...noSlug } = pm;
  assert.throws(() => parseExposures([noSlug]), /needs "slug"/);
  assert.throws(() => parseExposures([{ ...pm, slug: 'Bad Slug' }]), /needs "slug"/);
  assert.throws(() => parseExposures([{ ...good, slug: 'x' }]), /slug is only for kind polymarket/);
});
