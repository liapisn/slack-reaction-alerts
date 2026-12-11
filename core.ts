// Shared by all three ways of running this: local (index.ts), Vercel (api/) and Lambda (lambda/).
// Imports use `.js` specifiers: Bun maps them to the .ts files, and so does Vercel's build.
import crypto from 'node:crypto';

export interface ReactionEvent {
  type: string;
  user: string;
  reaction: string;
  item_user: string;
  item: { type: string; channel: string; ts: string };
}

// Loose on purpose: Slack's payloads and Bolt's event types differ in shape.
type MaybeReaction = {
  type?: string;
  user?: string;
  item_user?: string;
  item?: { type?: string };
} | undefined;

export type Env = Record<string, string | undefined>;

// Where the HTTP versions keep who turned alerts on, with their user token. Someone with a
// record gets alerts (with quotes); the static SLACK_USER_ID / SLACK_USER_TOKENS still work too.
export interface TokenStore {
  get(userId: string): Promise<{ token: string } | undefined>;
  put(userId: string, token: string): Promise<void>;
  delete(userId: string): Promise<void>;
}

// Slack member IDs; anything else is refused before it reaches a store key or SSM path.
export const isMemberId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Z0-9]+$/.test(id);

// SLACK_USER_ID can list several people, comma-separated.
export const parseUserIds = (value: string | undefined): string[] =>
  String(value || '').split(',').map((id) => id.trim()).filter(Boolean);

// True when someone reacted to a message written by one of `userIds`, other than themselves.
export const shouldNotify = (event: MaybeReaction, userIds: string[]): boolean =>
  event?.type === 'reaction_added' &&
  event.item?.type === 'message' &&
  userIds.includes(event.item_user ?? '') &&
  event.user !== event.item_user;

// A message permalink (ts without the dot). Pass the workspace's own URL: phones open those
// in the Slack app, while slack.com/archives links open the browser. Thread replies also need
// thread_ts and cid to open inside their thread.
export const messageLink = (
  { channel, ts }: { channel: string; ts: string },
  workspaceUrl = 'https://slack.com/',
  threadTs?: string,
): string =>
  `${workspaceUrl}archives/${channel}/p${ts.replace('.', '')}` +
  (threadTs && threadTs !== ts ? `?thread_ts=${threadTs}&cid=${channel}` : '');

// SLACK_USER_TOKENS maps people to their own user tokens: `U111=xoxp-…,U222=xoxp-…`.
// Optional: with a token the DM quotes the message; without one it just links to it.
export const parseUserTokens = (value: string | undefined): Record<string, string> =>
  Object.fromEntries(
    String(value || '').split(',')
      .map((pair) => pair.split('=').map((part) => part.trim()))
      .filter(([id, token]) => id && token),
  );

export interface SlackMessage {
  ts: string;
  thread_ts?: string;
  text?: string;
  files?: { id: string; name?: string; mimetype?: string }[];
}

// Reads the reacted-to message with the author's own token: the bot isn't in their channels.
// conversations.replies finds both top-level messages and thread replies by ts.
export async function fetchMessage(
  userToken: string,
  channel: string,
  ts: string,
): Promise<SlackMessage | undefined> {
  const params = new URLSearchParams({
    channel, ts, oldest: ts, latest: ts, inclusive: 'true', limit: '2',
  });
  const res = await fetch(`https://slack.com/api/conversations.replies?${params}`, {
    headers: { authorization: `Bearer ${userToken}` },
  });
  const result = (await res.json()) as { ok: boolean; error?: string; messages?: SlackMessage[] };
  if (!result.ok) {
    console.error('conversations.replies failed:', result.error);
    return undefined;
  }
  return result.messages?.find((message) => message.ts === ts);
}

const MAX_QUOTE = 150;
const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

// What the DM shows of the message: up to 150 characters of its text, and its first image.
export function describeMessage(message: SlackMessage | undefined) {
  const text = message?.text?.trim().replace(/\s+/g, ' ') ?? '';
  const files = message?.files ?? [];
  const image = files.find((file) => file.mimetype?.startsWith('image/'));
  return {
    quote: text ? truncate(text, MAX_QUOTE) : '',
    image,
    // What to call it in the notification when there's no text to quote.
    noun: image ? 'photo' : files.length ? 'file' : 'message',
  };
}

// The DM to the message's author. Posting to a user ID lands in the app's DM, which Slack
// pushes to mobile; `text` is what the notification shows.
export const alertMessage = (event: ReactionEvent, message?: SlackMessage, workspaceUrl?: string) => {
  const who = `<@${event.user}> reacted :${event.reaction}:`;
  const { quote, image, noun } = describeMessage(message);
  const link = messageLink(event.item, workspaceUrl, message?.thread_ts);
  const blocks: object[] = [{
    type: 'section',
    text: { type: 'mrkdwn', text: `${who} to <${link}|your ${noun}>` },
  }];
  if (quote) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `> ${quote}` } });
  if (image) {
    blocks.push({ type: 'image', slack_file: { id: image.id }, alt_text: image.name || 'image' });
  }
  return {
    channel: event.item_user,
    text: quote ? `${who} to “${truncate(quote, 80)}”` : `${who} to your ${noun}`,
    blocks,
    unfurl_links: false,
  };
};

export async function callSlack(method: string, token: string, body: object = {}) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { ok: boolean; error?: string };
}

// Sends the DM, quoting the message when the author's token is available.
// The workspace's own URL, e.g. https://acme.slack.com/, from auth.test (no scope needed).
// Cached for the life of the process; undefined (so slack.com links) if the call fails.
let workspaceUrl: string | undefined;
async function getWorkspaceUrl(botToken: string) {
  if (!workspaceUrl) {
    const result = (await callSlack('auth.test', botToken)) as { ok: boolean; url?: string };
    if (result.ok && result.url) workspaceUrl = result.url.replace(/\/?$/, '/');
  }
  return workspaceUrl;
}

export async function sendAlert(botToken: string, event: ReactionEvent, userToken?: string) {
  const message = userToken
    ? await fetchMessage(userToken, event.item.channel, event.item.ts)
    : undefined;
  const alert = alertMessage(event, message, await getWorkspaceUrl(botToken));
  let result = await callSlack('chat.postMessage', botToken, alert);
  // Slack refuses an image block it can't render (e.g. a file the bot can't see): send without it.
  if (!result.ok && result.error === 'invalid_blocks') {
    result = await callSlack('chat.postMessage', botToken, {
      ...alert,
      blocks: alert.blocks.filter((block) => (block as { type: string }).type !== 'image'),
    });
  }
  if (!result.ok) console.error('chat.postMessage failed:', result.error);
}

export const hmac = (secret: string, data: string) =>
  crypto.createHmac('sha256', secret).update(data).digest('hex');

export const safeEqual = (a: string, b: string) =>
  a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Slack signs `v0:<timestamp>:<raw body>` with the app's signing secret.
export function isFromSlack(
  headers: Headers,
  body: string,
  secret: string | undefined,
  now = Date.now() / 1000,
): boolean {
  // An unset secret must never validate anything.
  if (!secret) return false;
  const ts = headers.get('x-slack-request-timestamp');
  const signature = headers.get('x-slack-signature') ?? '';
  // Written as !(<=) so a missing or non-numeric timestamp is rejected too.
  if (!(Math.abs(now - Number(ts)) <= 5 * 60)) return false;
  return safeEqual(signature, 'v0=' + hmac(secret, `v0:${ts}:${body}`));
}

// One Events API request, for the HTTP versions (Vercel and Lambda).
export async function handleSlackRequest(
  headers: Headers,
  body: string,
  env: Env,
  store?: TokenStore,
): Promise<{ status: number; body: string }> {
  if (!isFromSlack(headers, body, env.SLACK_SIGNING_SECRET)) {
    return { status: 401, body: 'invalid signature' };
  }
  const payload = JSON.parse(body);
  // Slack accepts the challenge echoed back as plain text.
  if (payload.type === 'url_verification') return { status: 200, body: String(payload.challenge) };
  // Sent when someone removes the app from their account: forget them. Safe to retry.
  if (payload.event?.type === 'tokens_revoked') {
    const revoked: unknown[] = payload.event.tokens?.oauth ?? [];
    if (store) await Promise.all(revoked.filter(isMemberId).map((id) => store.delete(id)));
    return { status: 200, body: 'ok' };
  }

  // A retry means Slack didn't see our first reply in time; that attempt already sent the DM.
  if (headers.get('x-slack-retry-num')) return { status: 200, body: 'ok' };

  const event = payload.event as ReactionEvent;
  const author = event?.item_user;
  const record = store && isMemberId(author) ? await lookup(store, author) : undefined;
  const userIds = parseUserIds(env.SLACK_USER_ID).concat(record ? [author] : []);
  if (shouldNotify(event, userIds)) {
    const userToken = record?.token ?? parseUserTokens(env.SLACK_USER_TOKENS)[author];
    await sendAlert(env.SLACK_BOT_TOKEN ?? '', event, userToken);
  }
  return { status: 200, body: 'ok' };
}

// A store outage shouldn't stop alerts for people in the static list.
async function lookup(store: TokenStore, userId: string) {
  try {
    return await store.get(userId);
  } catch (e) {
    console.error('Token store lookup failed:', e);
    return undefined;
  }
}
