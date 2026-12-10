import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldNotify, messageLink } from './filter.js';

const ME = 'U_ME';
const item = { type: 'message', channel: 'C1', ts: '1700000000.123456' };

test('notifies when someone else reacts to my message', () => {
  assert.equal(shouldNotify({ user: 'U_OTHER', item_user: ME, item }, ME), true);
});

test('ignores my own reactions, others\' messages and files', () => {
  assert.equal(shouldNotify({ user: ME, item_user: ME, item }, ME), false);
  assert.equal(shouldNotify({ user: 'U_OTHER', item_user: 'U_X', item }, ME), false);
  assert.equal(shouldNotify({ user: 'U_OTHER', item_user: ME, item: { type: 'file' } }, ME), false);
});

test('builds the archive link', () => {
  assert.equal(messageLink(item), 'https://slack.com/archives/C1/p1700000000123456');
});
