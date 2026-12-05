import assert from 'node:assert/strict';
import test from 'node:test';
import { zeroOnRevert } from '../src/market/positions.js';

const token = '0x0000000000000000000000000000000000068cda';
const owner = '0x0000000000000000000000000000000000000001';

test('a reverted balanceOf (unassociated HTS token) reads as zero', async () => {
  const reverted = Object.assign(new Error('x'), { name: 'ContractFunctionExecutionError', shortMessage: 'The contract function "balanceOf" reverted with the following signature' });
  assert.equal(await zeroOnRevert(async () => { throw reverted; })(token, owner), 0n);
});

test('a real balance passes through and transport errors still propagate', async () => {
  assert.equal(await zeroOnRevert(async () => 42n)(token, owner), 42n);
  const network = Object.assign(new Error('fetch failed'), { name: 'HttpRequestError', shortMessage: 'HTTP request failed' });
  await assert.rejects(() => zeroOnRevert(async () => { throw network; })(token, owner), /fetch failed/);
  const otherContractError = Object.assign(new Error('x'), { name: 'ContractFunctionExecutionError', shortMessage: 'The contract function returned no data' });
  await assert.rejects(() => zeroOnRevert(async () => { throw otherContractError; })(token, owner));
});
