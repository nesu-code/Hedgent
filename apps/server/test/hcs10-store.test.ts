import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openState } from '../src/state/db.js';
import { getHcs10, hcs10Uid, initHcs10Store, listHcs10, saveHcs10Step } from '../src/agent/hcs10-store.js';

test('hcs10 steps resume and never overwrite a completed step', () => {
  const db = openState(':memory:');
  initHcs10Store(db);
  assert.equal(getHcs10(db, '0.0.5'), null);
  saveHcs10Step(db, '0.0.5', { inboundTopicId: '0.0.10', outboundTopicId: '0.0.9' });
  saveHcs10Step(db, '0.0.5', { inboundTopicId: '0.0.99', registryRef: 'uaid:x' });
  const rec = getHcs10(db, '0.0.5');
  assert.equal(rec?.inboundTopicId, '0.0.10');
  assert.equal(rec?.registryRef, 'uaid:x');
  assert.equal(hcs10Uid(rec), '0.0.10@0.0.5');
  assert.equal(hcs10Uid(null), undefined);
  assert.equal(listHcs10(db).length, 1);
});
