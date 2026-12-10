import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { shouldNotify, messageLink } from './filter.js';
import { isFromSlack } from './api/slack/events.js';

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

test('accepts only fresh requests signed with the secret', () => {
  const secret = 'shh';
  const body = '{"type":"event_callback"}';
  const ts = '1700000000';
  const sig = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex');
  const headers = (t, s) => new Headers({ 'x-slack-request-timestamp': t, 'x-slack-signature': s });

  assert.equal(isFromSlack(headers(ts, sig), body, secret, 1700000010), true);
  assert.equal(isFromSlack(headers(ts, sig), body + ' ', secret, 1700000010), false);
  assert.equal(isFromSlack(headers(ts, sig), body, 'wrong', 1700000010), false);
  assert.equal(isFromSlack(headers(ts, sig), body, secret, 1700001000), false);
  assert.equal(isFromSlack(new Headers({ 'x-slack-signature': sig }), body, secret, 1700000010), false);
});
