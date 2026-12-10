// Vercel endpoint for Slack's Events API (the HTTP alternative to index.js's Socket Mode).
import crypto from 'node:crypto';
import { shouldNotify, alertMessage } from '../../filter.js';

const MAX_AGE_SECONDS = 5 * 60;

// Slack signs `v0:<timestamp>:<raw body>` with the app's signing secret.
export function isFromSlack(headers, body, secret, now = Date.now() / 1000) {
  const ts = headers.get('x-slack-request-timestamp');
  const signature = headers.get('x-slack-signature') ?? '';
  // Written as !(<=) so a missing or non-numeric timestamp is rejected too.
  if (!(Math.abs(now - Number(ts)) <= MAX_AGE_SECONDS)) return false;
  const expected = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex');
  return signature.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export async function POST(request) {
  const { SLACK_SIGNING_SECRET, SLACK_BOT_TOKEN, SLACK_USER_ID } = process.env;
  const body = await request.text();
  if (!isFromSlack(request.headers, body, SLACK_SIGNING_SECRET)) {
    return new Response('invalid signature', { status: 401 });
  }

  const payload = JSON.parse(body);
  if (payload.type === 'url_verification') return Response.json({ challenge: payload.challenge });
  // A retry means Slack didn't see our first reply in time; that attempt already sent the DM.
  if (request.headers.get('x-slack-retry-num')) return new Response('ok');

  const { event } = payload;
  if (event?.type === 'reaction_added' && shouldNotify(event, SLACK_USER_ID)) {
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { authorization: `Bearer ${SLACK_BOT_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify(alertMessage(event, SLACK_USER_ID)),
    });
    const result = await res.json();
    if (!result.ok) console.error('chat.postMessage failed:', result.error);
  }
  return new Response('ok');
}
