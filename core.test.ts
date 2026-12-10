import { test } from 'bun:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { shouldNotify, messageLink, parseUserIds, isFromSlack, handleSlackRequest } from './core.js';

const ME = 'U_ME';
const item = { type: 'message', channel: 'C1', ts: '1700000000.123456' };
const reaction = (user: string, itemUser: string, it: { type: string } = item) =>
  ({ type: 'reaction_added', user, item_user: itemUser, item: it });

test('notifies when someone else reacts to a listed user\'s message', () => {
  assert.equal(shouldNotify(reaction('U_OTHER', ME), [ME]), true);
  assert.equal(shouldNotify(reaction('U_OTHER', 'U_TWO'), [ME, 'U_TWO']), true);
});

test('ignores own reactions, unlisted authors and files', () => {
  assert.equal(shouldNotify(reaction(ME, ME), [ME]), false);
  assert.equal(shouldNotify(reaction('U_OTHER', 'U_X'), [ME]), false);
  assert.equal(shouldNotify(reaction('U_OTHER', ME, { type: 'file' }), [ME]), false);
});

test('parses a comma-separated user list', () => {
  assert.deepEqual(parseUserIds(' U1, U2 ,,U3 '), ['U1', 'U2', 'U3']);
  assert.deepEqual(parseUserIds(undefined), []);
});

test('builds the archive link', () => {
  assert.equal(messageLink(item), 'https://slack.com/archives/C1/p1700000000123456');
});

const secret = 'shh';
const sign = (ts: string, body: string, key = secret) =>
  'v0=' + crypto.createHmac('sha256', key).update(`v0:${ts}:${body}`).digest('hex');
const headers = (ts: string, sig: string) =>
  new Headers({ 'x-slack-request-timestamp': ts, 'x-slack-signature': sig });

test('accepts only fresh requests signed with the secret', () => {
  const body = '{"type":"event_callback"}';
  const ts = '1700000000';
  const sig = sign(ts, body);
  assert.equal(isFromSlack(headers(ts, sig), body, secret, 1700000010), true);
  assert.equal(isFromSlack(headers(ts, sig), body + ' ', secret, 1700000010), false);
  assert.equal(isFromSlack(headers(ts, sig), body, 'wrong', 1700000010), false);
  assert.equal(isFromSlack(headers(ts, sig), body, secret, 1700001000), false);
  assert.equal(isFromSlack(new Headers({ 'x-slack-signature': sig }), body, secret, 1700000010), false);
  // A missing secret must not validate a request signed with an empty key.
  assert.equal(isFromSlack(headers(ts, sign(ts, body, '')), body, undefined, 1700000010), false);
  assert.equal(isFromSlack(headers(ts, sign(ts, body, '')), body, '', 1700000010), false);
});

test('answers the URL check and rejects unsigned requests', async () => {
  const body = '{"type":"url_verification","challenge":"abc"}';
  const ts = String(Math.floor(Date.now() / 1000));
  const env = { SLACK_SIGNING_SECRET: secret };
  assert.deepEqual(await handleSlackRequest(headers(ts, sign(ts, body)), body, env),
    { status: 200, body: 'abc' });
  assert.equal((await handleSlackRequest(headers(ts, 'v0=nope'), body, env)).status, 401);
});
