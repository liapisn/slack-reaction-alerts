import { test } from 'bun:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  shouldNotify, messageLink, parseUserIds, parseUserTokens, isFromSlack, handleSlackRequest,
  alertMessage, describeMessage,
} from './core.js';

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

test('builds the archive link, on the workspace domain when known', () => {
  assert.equal(messageLink(item), 'https://slack.com/archives/C1/p1700000000123456');
  assert.equal(messageLink(item, 'https://acme.slack.com/'),
    'https://acme.slack.com/archives/C1/p1700000000123456');
  // Thread replies open in their thread; a parent's own thread_ts adds nothing.
  assert.equal(messageLink(item, 'https://acme.slack.com/', '1699999999.000100'),
    'https://acme.slack.com/archives/C1/p1700000000123456?thread_ts=1699999999.000100&cid=C1');
  assert.equal(messageLink(item, 'https://acme.slack.com/', item.ts),
    'https://acme.slack.com/archives/C1/p1700000000123456');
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

test('parses per-user tokens', () => {
  assert.deepEqual(parseUserTokens(' U1=xoxp-a , U2=xoxp-b,bad,=x '), { U1: 'xoxp-a', U2: 'xoxp-b' });
  assert.deepEqual(parseUserTokens(undefined), {});
});

const event = {
  type: 'reaction_added', user: 'U_OTHER', reaction: 'fire', item_user: ME, item,
};

test('quotes the message text, shortened', () => {
  const long = 'word '.repeat(60);
  const alert = alertMessage(event, { ts: item.ts, text: `Lunch\n at   1?` });
  assert.equal(alert.text, '<@U_OTHER> reacted :fire: to “Lunch at 1?”');
  assert.deepEqual(alert.blocks[1], { type: 'section', text: { type: 'mrkdwn', text: '> Lunch at 1?' } });
  assert.ok(describeMessage({ ts: item.ts, text: long }).quote.length <= 150);
  assert.ok(describeMessage({ ts: item.ts, text: long }).quote.endsWith('…'));
});

test('shows the first image and calls it a photo', () => {
  const photo = { ts: item.ts, files: [
    { id: 'F_DOC', name: 'notes.pdf', mimetype: 'application/pdf' },
    { id: 'F_IMG', name: 'team.png', mimetype: 'image/png' },
  ] };
  const alert = alertMessage(event, photo);
  assert.equal(alert.text, '<@U_OTHER> reacted :fire: to your photo');
  assert.deepEqual(alert.blocks.at(-1), { type: 'image', slack_file: { id: 'F_IMG' }, alt_text: 'team.png' });
});

test('falls back to a plain link without the message', () => {
  const alert = alertMessage(event);
  assert.equal(alert.text, '<@U_OTHER> reacted :fire: to your message');
  assert.equal(alert.blocks.length, 1);
  assert.equal(describeMessage({ ts: item.ts, files: [{ id: 'F1', mimetype: 'application/pdf' }] }).noun, 'file');
});
