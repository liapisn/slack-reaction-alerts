import { test, afterEach } from 'bun:test';
import assert from 'node:assert/strict';
import { hmac, handleSlackRequest, type TokenStore } from './core.js';
import { handleInstall, readState, signState, USER_SCOPES } from './install.js';

const secret = 'shh';
const env = {
  SLACK_SIGNING_SECRET: secret,
  SLACK_BOT_TOKEN: 'xoxb-bot',
  SLACK_CLIENT_ID: '123.456',
  SLACK_CLIENT_SECRET: 'client-secret',
};
const base = 'https://example.com/slack';

const memoryStore = () => {
  const tokens = new Map<string, string>();
  const store: TokenStore = {
    async get(id) {
      const token = tokens.get(id);
      return token === undefined ? undefined : { token };
    },
    async put(id, token) { tokens.set(id, token); },
    async delete(id) { tokens.delete(id); },
  };
  return { tokens, store };
};

// Records every Slack call and answers from `replies` by API method name.
const realFetch = globalThis.fetch;
let calls: { method: string; auth: string; body: string }[] = [];
function mockSlack(replies: Record<string, object>) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = new URL(String(input)).pathname.replace('/api/', '');
    const headers = new Headers(init?.headers);
    calls.push({ method, auth: headers.get('authorization') ?? '', body: String(init?.body ?? '') });
    return Response.json(replies[method] ?? { ok: true });
  }) as typeof fetch;
}
afterEach(() => { globalThis.fetch = realFetch; });

test('state is signed, tied to its action, and expires', () => {
  const now = 1700000000;
  const state = signState('on', secret, now);
  assert.equal(readState(state, secret, now + 60), 'on');
  assert.equal(readState(state.replace('on.', 'off.'), secret, now + 60), null);
  assert.equal(readState(state, 'other-secret', now + 60), null);
  assert.equal(readState(state, secret, now + 11 * 60), null);
  assert.equal(readState(null, secret, now), null);
});

test('the links send people to Slack with the right scopes and action', async () => {
  const { store } = memoryStore();
  for (const action of ['on', 'off'] as const) {
    const result = await handleInstall(new URLSearchParams(), base, action, env, store);
    assert.equal(result.status, 302);
    const location = new URL(result.headers!.location!);
    assert.equal(location.origin + location.pathname, 'https://slack.com/oauth/v2/authorize');
    assert.equal(location.searchParams.get('user_scope'), USER_SCOPES);
    assert.equal(location.searchParams.get('redirect_uri'), `${base}/install`);
    assert.equal(readState(location.searchParams.get('state'), secret), action);
  }
});

test('refuses to run without storage or credentials', async () => {
  const result = await handleInstall(new URLSearchParams(), base, 'on', env, undefined);
  assert.equal(result.status, 503);
});

test('turning on saves the token and sends the welcome DM', async () => {
  const { tokens, store } = memoryStore();
  mockSlack({ 'oauth.v2.access': { ok: true, authed_user: { id: 'U1', access_token: 'xoxp-1' } } });
  const query = new URLSearchParams({ code: 'c', state: signState('on', secret) });
  const result = await handleInstall(query, base, 'on', env, store);

  assert.equal(result.status, 200);
  assert.equal(tokens.get('U1'), 'xoxp-1');
  const welcome = calls.find((call) => call.method === 'chat.postMessage')!;
  assert.equal(JSON.parse(welcome.body).channel, 'U1');
  assert.ok(welcome.body.includes(`${base}/uninstall`));
});

test('turning off forgets the person and revokes the token', async () => {
  const { tokens, store } = memoryStore();
  tokens.set('U1', 'xoxp-old');
  mockSlack({ 'oauth.v2.access': { ok: true, authed_user: { id: 'U1', access_token: 'xoxp-1' } } });
  const query = new URLSearchParams({ code: 'c', state: signState('off', secret) });
  const result = await handleInstall(query, base, 'on', env, store);

  assert.equal(result.status, 200);
  assert.equal(tokens.has('U1'), false);
  assert.deepEqual(calls.map((call) => [call.method, call.auth]).slice(-1), [['auth.revoke', 'Bearer xoxp-1']]);
});

test('an expired or forged state is rejected before talking to Slack', async () => {
  const { store } = memoryStore();
  mockSlack({});
  const query = new URLSearchParams({ code: 'c', state: 'on.1.forged' });
  assert.equal((await handleInstall(query, base, 'on', env, store)).status, 400);
  assert.equal(calls.length, 0);
});

const signed = (payload: object) => {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = new Headers({
    'x-slack-request-timestamp': ts,
    'x-slack-signature': 'v0=' + hmac(secret, `v0:${ts}:${body}`),
  });
  return { headers, body };
};

test('tokens_revoked forgets the people listed', async () => {
  const { tokens, store } = memoryStore();
  tokens.set('U1', 'xoxp-1');
  tokens.set('U2', 'xoxp-2');
  const { headers, body } = signed({
    type: 'event_callback',
    event: { type: 'tokens_revoked', tokens: { oauth: ['U1', '../bad'] } },
  });
  await handleSlackRequest(headers, body, env, store);
  assert.deepEqual([...tokens.keys()], ['U2']);
});

test('someone who signed up gets alerts quoting their message', async () => {
  const { tokens, store } = memoryStore();
  tokens.set('U1', 'xoxp-1');
  mockSlack({
    'conversations.replies': { ok: true, messages: [{ ts: '1.2', text: 'Lunch at 1?' }] },
    'auth.test': { ok: true, url: 'https://acme.slack.com/' },
  });
  const { headers, body } = signed({
    type: 'event_callback',
    event: {
      type: 'reaction_added', user: 'U2', reaction: 'fire', item_user: 'U1',
      item: { type: 'message', channel: 'C1', ts: '1.2' },
    },
  });
  await handleSlackRequest(headers, body, env, store);

  // auth.test (for the workspace URL) is cached after the first call, so leave it out.
  const slackCalls = calls.filter((call) => call.method !== 'auth.test');
  assert.deepEqual(slackCalls.map((call) => [call.method, call.auth]), [
    ['conversations.replies', 'Bearer xoxp-1'],
    ['chat.postMessage', 'Bearer xoxb-bot'],
  ]);
  const dm = JSON.parse(slackCalls[1]!.body);
  assert.equal(dm.text, '<@U2> reacted :fire: to “Lunch at 1?”');
  // Links on the workspace's own domain open the Slack app on phones.
  assert.ok(dm.blocks[0].text.text.includes('<https://acme.slack.com/archives/C1/p12|'));
});

test('someone who never signed up gets nothing', async () => {
  const { store } = memoryStore();
  mockSlack({});
  const { headers, body } = signed({
    type: 'event_callback',
    event: {
      type: 'reaction_added', user: 'U2', reaction: 'fire', item_user: 'U9',
      item: { type: 'message', channel: 'C1', ts: '1.2' },
    },
  });
  await handleSlackRequest(headers, body, env, store);
  assert.equal(calls.length, 0);
});
