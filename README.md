# slack-reaction-alerts

Slack never sends a push notification when someone reacts to your message. This app
listens for `reaction_added` on your behalf and DMs you
"@Maria reacted :fire: to your message", which Slack pushes to your phone.

It uses Socket Mode, so it needs no public URL: run it on any always-on machine.

## Setup (once per person)

1. https://api.slack.com/apps → **Create New App** → **From a manifest** → pick the
   workspace → paste [`manifest.yml`](manifest.yml).
2. **Basic Information → App-Level Tokens** → generate one with `connections:write`.
   That's `SLACK_APP_TOKEN`.
3. **Install App** → install to the workspace (an admin may need to approve it).
   Copy the **Bot User OAuth Token** as `SLACK_BOT_TOKEN`. The user token isn't needed
   at runtime: installing is what subscribes the app to your reactions.
4. Your member ID (profile → ⋮ → **Copy member ID**) is `SLACK_USER_ID`.
5. `cp .env.example .env`, fill it in, then:

   ```bash
   npm install
   npm start
   ```

6. On your phone: Slack → **Preferences → Notifications** → set mobile notifications to
   send **even when you're active on desktop**, or Slack holds them back while you're at
   your computer.

Each person installs their own copy: the app only watches the user who installed it.

## Rolling it out to everyone

Today it's a one-person setup: one app, running on one laptop, watching the one
`SLACK_USER_ID`. To make it something anyone at the company can switch on:

**1. One shared app instead of one app per person.**
Keep the single "Reaction Alerts" app. Each person authorizes it for themselves
through Slack's OAuth (a "Turn on reaction alerts" link). That grants the user-level
`reactions:read` permission for *them*. The bot token stays the same for everyone.

**2. Remember who opted in.**
Once several people have authorized it, Slack sends a reaction event whenever *any*
of them can see the reaction. The app must DM only `item_user`, and only if that person
opted in, or it would DM people who never installed it. So it needs a small store
of opted-in user IDs:

- Add the ID in the OAuth callback (after exchanging the code with `oauth.v2.access`).
  The user token itself never has to be stored, because nothing calls the API with it.
- Remove it on the `tokens_revoked` event, which Slack sends when someone removes the
  app from their account. That's the off switch. Muting the DM also works.

**3. Host it on Vercel (HTTP events instead of Socket Mode).**
Socket Mode keeps a WebSocket open, which serverless can't do, so switch to the
Events API:

- In the manifest, set `socket_mode_enabled: false` and add
  `event_subscriptions.request_url: https://<app>.vercel.app/api/slack/events`, plus
  `tokens_revoked` under `bot_events` and
  `oauth_config.redirect_urls: [https://<app>.vercel.app/api/slack/oauth]`.
- `api/slack/events`: check the `X-Slack-Signature` header with the signing secret,
  answer the one-time `url_verification` challenge, ignore retries
  (`X-Slack-Retry-Num`), run `shouldNotify` and post the DM. Slack needs a reply
  within 3 seconds, and one `chat.postMessage` fits easily.
- `api/slack/oauth`: exchange the code, save the user ID, redirect to the app's DM.
- Storage: Upstash Redis from the Vercel Marketplace (one set of user IDs) is plenty.
- Env vars: `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`,
  `SLACK_CLIENT_SECRET`, plus the Redis URL/token. `SLACK_APP_TOKEN` and
  `SLACK_USER_ID` go away.

**4. Before launch.**

- A workspace admin approves the app once, so people don't each have to request it.
- Regenerate the bot token and app token that were used during the laptop test.
- Post the opt-in link somewhere people will find it, with the one-line tip about
  mobile notifications (step 6 above).

## Notes

- Only reactions by other people on messages you wrote trigger a DM. Removed reactions
  are ignored.
- `npm test` covers the filter and the message link.
