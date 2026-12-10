// Shared by all three ways of running this: local (index.js), Vercel (api/) and Lambda (lambda/).
import crypto from 'node:crypto';

// SLACK_USER_ID can list several people, comma-separated.
export const parseUserIds = (value) =>
  String(value || '').split(',').map((id) => id.trim()).filter(Boolean);

// True when someone reacted to a message written by one of `userIds`, other than themselves.
export const shouldNotify = (event, userIds) =>
  event?.type === 'reaction_added' &&
  event.item?.type === 'message' &&
  userIds.includes(event.item_user) &&
  event.user !== event.item_user;

// Slack resolves this archive link to the message (ts without the dot).
export const messageLink = ({ channel, ts }) =>
  `https://slack.com/archives/${channel}/p${ts.replace('.', '')}`;

// The DM to the message's author. Posting to a user ID lands in the app's DM, which Slack
// pushes to mobile; `text` is what the notification shows.
export const alertMessage = (event) => {
  const who = `<@${event.user}> reacted :${event.reaction}:`;
  return {
    channel: event.item_user,
    text: `${who} to your message`,
    blocks: [{
      type: 'section',
      text: { type: 'mrkdwn', text: `${who} to <${messageLink(event.item)}|your message>` },
    }],
    unfurl_links: false,
  };
};

// Slack signs `v0:<timestamp>:<raw body>` with the app's signing secret.
export function isFromSlack(headers, body, secret, now = Date.now() / 1000) {
  const ts = headers.get('x-slack-request-timestamp');
  const signature = headers.get('x-slack-signature') ?? '';
  // Written as !(<=) so a missing or non-numeric timestamp is rejected too.
  if (!(Math.abs(now - Number(ts)) <= 5 * 60)) return false;
  const expected = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex');
  return signature.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

// One Events API request, for the HTTP versions (Vercel and Lambda). Returns { status, body }.
export async function handleSlackRequest(headers, body, env) {
  if (!isFromSlack(headers, body, env.SLACK_SIGNING_SECRET)) {
    return { status: 401, body: 'invalid signature' };
  }
  const payload = JSON.parse(body);
  // Slack accepts the challenge echoed back as plain text.
  if (payload.type === 'url_verification') return { status: 200, body: payload.challenge };
  // A retry means Slack didn't see our first reply in time; that attempt already sent the DM.
  if (headers.get('x-slack-retry-num')) return { status: 200, body: 'ok' };

  if (shouldNotify(payload.event, parseUserIds(env.SLACK_USER_ID))) {
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.SLACK_BOT_TOKEN}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(alertMessage(payload.event)),
    });
    const result = await res.json();
    if (!result.ok) console.error('chat.postMessage failed:', result.error);
  }
  return { status: 200, body: 'ok' };
}
