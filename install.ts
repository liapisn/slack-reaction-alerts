// Self-serve on/off links for the HTTP versions (Vercel and Lambda):
//   <base>/install    sends the person through Slack's approval screen, then saves their token
//   <base>/uninstall  same screen (that's how we learn who they are), then forgets them
// Slack always comes back to <base>/install with a code; the signed `state` says which one.
import { callSlack, hmac, isMemberId, safeEqual, type Env, type TokenStore } from './core.js';

export type Action = 'on' | 'off';

// reactions:read for the alerts; the *:history scopes let the DM quote the message.
export const USER_SCOPES = 'reactions:read,channels:history,groups:history,im:history,mpim:history';

const STATE_MAX_AGE_SECONDS = 10 * 60;

// Signed so a callback can only finish a flow this app started, and expires after 10 minutes.
export const signState = (action: Action, secret: string, now = Date.now() / 1000) => {
  const payload = `${action}.${Math.floor(now)}`;
  return `${payload}.${hmac(secret, payload)}`;
};

export function readState(state: string | null, secret: string, now = Date.now() / 1000) {
  const [action, ts, signature] = String(state ?? '').split('.');
  if (action !== 'on' && action !== 'off') return null;
  // Written as !(<=) so a missing or non-numeric timestamp counts as expired.
  if (!(Math.abs(now - Number(ts)) <= STATE_MAX_AGE_SECONDS)) return null;
  return safeEqual(signature ?? '', hmac(secret, `${action}.${ts}`)) ? (action as Action) : null;
}

export interface HttpResult {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

const page = (status: number, message: string): HttpResult => ({
  status,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body:
    '<!doctype html><meta name="viewport" content="width=device-width">' +
    '<title>Reaction alerts</title>' +
    `<p style="font:18px system-ui;margin:3em auto;max-width:28em;padding:0 1em">${message}</p>`,
});

/**
 * @param base   public URL the routes live under, e.g. https://app.vercel.app/api/slack
 * @param action 'on' for /install, 'off' for /uninstall (ignored once Slack sends a code)
 */
export async function handleInstall(
  query: URLSearchParams,
  base: string,
  action: Action,
  env: Env,
  store: TokenStore | undefined,
): Promise<HttpResult> {
  const secret = env.SLACK_SIGNING_SECRET;
  if (!store || !secret || !env.SLACK_CLIENT_ID || !env.SLACK_CLIENT_SECRET) {
    return page(503, 'Reaction alerts sign-up isn’t set up here yet (missing storage or Slack credentials).');
  }
  const redirectUri = `${base}/install`;
  const code = query.get('code');

  if (!code) {
    if (query.get('error')) return page(200, 'Nothing changed: the request was cancelled in Slack.');
    const params = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      user_scope: USER_SCOPES,
      redirect_uri: redirectUri,
      state: signState(action, secret),
    });
    return {
      status: 302,
      headers: { location: `https://slack.com/oauth/v2/authorize?${params}` },
      body: '',
    };
  }

  const confirmed = readState(query.get('state'), secret);
  if (!confirmed) return page(400, 'This link has expired. Please open the original link again.');

  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  const result = (await res.json()) as {
    ok: boolean;
    error?: string;
    authed_user?: { id?: string; access_token?: string };
  };
  const userId = result.authed_user?.id;
  const userToken = result.authed_user?.access_token;
  if (!result.ok || !isMemberId(userId) || !userToken) {
    console.error('oauth.v2.access failed:', result.error);
    return page(502, 'Slack didn’t confirm the sign-in. Please try again.');
  }

  if (confirmed === 'on') {
    await store.put(userId, userToken);
    await callSlack('chat.postMessage', env.SLACK_BOT_TOKEN ?? '', {
      channel: userId,
      text:
        'Reaction alerts are on 🔔 You’ll get a message here whenever someone reacts to one ' +
        'of yours.\nTip: in Slack → Preferences → Notifications, let mobile notifications ' +
        'through even when you’re active on desktop.\n' +
        `To stop: <${base}/uninstall|turn off reaction alerts>.`,
    });
    return page(200, 'Reaction alerts are on ✅ Check your Slack DMs. You can close this tab.');
  }

  await store.delete(userId);
  // Revoking the token Slack just issued also removes the app from their account.
  await callSlack('auth.revoke', userToken);
  return page(200, 'Reaction alerts are off. You can close this tab.');
}
