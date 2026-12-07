import {test} from 'node:test';import assert from 'node:assert/strict';import {inviteFrom,pinUsable} from './activar-pin.mjs';
test('exactly one code and one properly shaped token',()=>{
 const secret='f'.repeat(64);
 assert.deepEqual(inviteFrom('#code=TEST&invite='+secret),{code:'TEST',invite:secret});
 assert.equal(inviteFrom('#code=TEST&code=OTHER&invite='+secret),null);
 assert.equal(inviteFrom('#code=TEST&invite=bad'),null);
});
test('PINs must match, be six digits and not be obvious',()=>{
 assert.equal(pinUsable('902518','902518'),true);
 assert.equal(pinUsable('902518','902519'),false);
 assert.equal(pinUsable('111111','111111'),false);
 assert.equal(pinUsable('123456','123456'),false);
});
