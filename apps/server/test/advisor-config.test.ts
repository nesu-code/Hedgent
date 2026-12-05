import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAdvisorConfig } from '../src/config.js';

const base = { HEDGENT_PUBLIC_ORIGIN: 'http://localhost:3001' };
const full = { ...base, ADVISOR_PAYEE_ID: '0.0.8011510', ADVISOR_PRICE_MICROS: '50000' };

test('advisor config: disabled when no ADVISOR_* key is set', () => {
  assert.equal(resolveAdvisorConfig({}), null);
  assert.equal(resolveAdvisorConfig(base), null);
});

test('advisor config: partial configuration is a boot error', () => {
  assert.throws(() => resolveAdvisorConfig({ ...base, ADVISOR_PAYEE_ID: '0.0.8011510' }), /missing: ADVISOR_PRICE_MICROS/);
  assert.throws(() => resolveAdvisorConfig({ ...base, ADVISOR_PRICE_MICROS: '50000' }), /missing: ADVISOR_PAYEE_ID/);
  assert.throws(() => resolveAdvisorConfig({ ADVISOR_PAYEE_ID: '0.0.8011510', ADVISOR_PRICE_MICROS: '50000' }), /missing: HEDGENT_PUBLIC_ORIGIN/);
  assert.throws(() => resolveAdvisorConfig({ ...base, ADVISOR_MODEL: 'm' }), /missing: ADVISOR_PAYEE_ID, ADVISOR_PRICE_MICROS/);
});

test('advisor config: strict values', () => {
  assert.throws(() => resolveAdvisorConfig({ ...full, ADVISOR_PRICE_MICROS: '0' }), /ADVISOR_PRICE_MICROS/);
  assert.throws(() => resolveAdvisorConfig({ ...full, ADVISOR_PRICE_MICROS: '1.5' }), /ADVISOR_PRICE_MICROS/);
  assert.throws(() => resolveAdvisorConfig({ ...full, ADVISOR_PAYEE_ID: '8011510' }), /ADVISOR_PAYEE_ID/);
  assert.throws(() => resolveAdvisorConfig({ ...full, ADVISOR_PAYEE_ID: '0.0.7162784' }), /facilitator/);
});

test('advisor config: model optional; when set the provider key is required', () => {
  const noModel = resolveAdvisorConfig(full);
  assert.equal(noModel?.model, null);
  assert.equal(noModel?.llm, null);
  assert.equal(noModel?.priceMicros, 50_000n);
  assert.throws(() => resolveAdvisorConfig({ ...full, ADVISOR_MODEL: 'gpt-5-mini' }), /OPENAI_API_KEY/);
  const withModel = resolveAdvisorConfig({ ...full, ADVISOR_MODEL: 'gpt-5-mini', OPENAI_API_KEY: 'k' });
  assert.equal(withModel?.model, 'gpt-5-mini');
  assert.equal(withModel?.llm?.provider, 'openai');
});
