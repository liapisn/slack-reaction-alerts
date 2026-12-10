# slack-reaction-alerts

Slack never sends a push notification when someone reacts to your message. This app
listens for `reaction_added` and DMs you "@Maria reacted :fire: to “Lunch at 1?”", which
Slack *does* push to your phone. It can quote the message and show its image
([how](#adding-people)).

Written in TypeScript and run with [Bun](https://bun.sh), which runs `.ts` directly: no
build step locally. There are three ways to run it, all sharing the same logic in
[`core.ts`](core.ts):

| | Runs on | Needs | Best for |
|---|---|---|---|
| [Local](#1-local) | your machine (`bun start`) | Bun | trying it out |
| [Vercel](#2-vercel) | a Vercel function | a Vercel account | always on, deploys on push |
| [AWS Lambda](#3-aws-lambda) | Lambda + HTTP API | AWS credentials | always on, inside AWS |

All of them cost nothing at this volume (one tiny call per reaction).

## Create the Slack app (all versions)

1. https://api.slack.com/apps → **Create New App** → **From a manifest** → pick the
   workspace → paste [`manifest.yml`](manifest.yml).
2. **Install App** → **Install to workspace** → **Allow** (an admin may need to approve).
   Copy the **Bot User OAuth Token** (`xoxb-…`) as `SLACK_BOT_TOKEN`. You can ignore the
   User OAuth Token: installing is what subscribes the app to *your* reactions.
3. Your member ID (Slack profile → ⋮ → **Copy member ID**) is `SLACK_USER_ID`.
4. `cp .env.example .env` and fill in what your version needs (the file says which).
5. On your phone: Slack → **Preferences → Notifications** → let mobile notifications
   through **even when you're active on desktop**, or Slack holds them back while you're at
   your computer.

## 1. Local

Uses Socket Mode: the app opens its own connection to Slack, so no public URL is needed.
It only runs while your machine is awake.

1. Slack app → **Basic Information → App-Level Tokens** → generate one with
   `connections:write` (any name). That's `SLACK_APP_TOKEN`.
2. Make sure **Socket Mode** is on (the manifest turns it on).
3. Run it:

   ```bash
   bun install
   bun start
   ```

   Bun loads `.env` by itself.

## 2. Vercel

Slack calls `POST /api/slack/events` ([`api/slack/events.ts`](api/slack/events.ts)) for
each reaction. Vercel compiles the TypeScript itself and installs with Bun because of
`bun.lock`.

1. Import the repo in Vercel (**Add New → Project**). No build settings needed.
2. **Storage → Upstash → Redis** (Vercel Marketplace, free tier) and connect it to the
   project. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you; it's where people
   who sign up are kept, with their tokens.
3. **Settings → Environment Variables** (Production, mark them Sensitive):
   `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` (all three under Slack
   app → **Basic Information → App Credentials**) and `SLACK_BOT_TOKEN`. Tip: paste your
   `.env` into the first Key field.
4. Deploy, then do [Point Slack at the URL](#point-slack-at-the-url) with
   `https://<your-project>.vercel.app/api/slack`.

If the project has Vercel Authentication on production, Slack gets a login page and the URL
won't verify: keep protection to preview deployments only.

## 3. AWS Lambda

Slack calls `POST /slack/events` on an HTTP API in front of
[`lambda/handler.ts`](lambda/handler.ts). Lambda has no Bun runtime, so `bun build` bundles
it into one Node file (`dist/handler.mjs`), deployed with Serverless Framework v3
([`serverless.yml`](serverless.yml)), which reads the secrets from your `.env`.

1. Fill `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and
   `SLACK_BOT_TOKEN` in `.env`.
2. With AWS credentials in your shell:

   ```bash
   bun run deploy:lambda --region eu-north-1
   ```

   (Any region works; the default is `us-east-1`.) It prints the endpoints.
3. Do [Point Slack at the URL](#point-slack-at-the-url) with the base of those endpoints,
   e.g. `https://abc123.execute-api.eu-north-1.amazonaws.com/slack`.

The app's secrets end up as Lambda environment variables (encrypted at rest); to change one,
edit `.env` and deploy again. People who sign up are kept in SSM Parameter Store, one
SecureString each under `/slack-reaction-alerts/<stage>/users/`.

## Point Slack at the URL

For Vercel and Lambda, with `<base>` being the URL from your deploy (it ends in `/slack`
on Lambda and `/api/slack` on Vercel), in the Slack app:

1. **Socket Mode** → off.
2. **Event Subscriptions** → **Enable Events** on → **Request URL**: `<base>/events`. It
   should show **Verified**. `reaction_added` stays under *events on behalf of users*, and
   `tokens_revoked` under *bot events*.
3. **OAuth & Permissions → Redirect URLs** → add `<base>/install`.
4. **Save Changes**, and reinstall if Slack asks.
5. Share `<base>/install`: that's the sign-up link (see below).

Slack sends events to one place at a time: Socket Mode on means the local version, off means
the request URL. If the URL won't verify, the signing secret is almost always the culprit.

## Adding people

### Vercel and Lambda: a sign-up link

Share `<base>/install`. Each person opens it and clicks **Allow** in Slack; the app saves
their token and DMs them a welcome message. Nothing for you to edit.

- **Turning it off:** the "turn off" link in that DM (`<base>/uninstall`) forgets them and
  removes the app from their account. Removing the app in Slack does the same, via
  `tokens_revoked`. Muting the DM works as a pause.
- **The DM quotes the message** (up to 150 characters) and shows its image if it's a photo.
  The app reads that one message with the person's own token, because the bot isn't in
  their channels; that's why the sign-up asks for the `*:history` scopes.
- `SLACK_USER_ID` / `SLACK_USER_TOKENS` still work alongside the link, if you set them.

### Local: a list you edit

1. Add their member ID to `SLACK_USER_ID`, comma-separated: `U111,U222,U333`, and restart.
2. They install the app for themselves, or Slack never sends the app their reactions:
   add them under **Collaborators** in the Slack app, then they open it and click
   **Install App → Install to workspace**.
3. Optional, for quotes: copy their **User OAuth Token** (`xoxp-…`, shown on
   **Install App** after they install) into `SLACK_USER_TOKENS`: `U111=xoxp-…,U222=xoxp-…`.

The local version can't offer the sign-up link: Slack only sends people back to an `https`
address, which your machine doesn't have without a tunnel.

### About the stored tokens

The `*:history` scopes let a token read every conversation its owner is in. The app only
ever reads the one message that got a reaction, but treat the tokens like passwords: they
live in Upstash (Vercel), SSM SecureStrings (Lambda) or your `.env` (local), never in the
repo. Slack only renders the image if the bot can see the file; if it can't, the DM goes
out without it.

## Files

- `core.ts`: the filter, the DM, Slack signature checks, and the Events API handler.
- `install.ts`: the sign-up and turn-off links (Slack OAuth).
- `store/redis.ts`, `store/ssm.ts`: where signed-up people's tokens live on Vercel and Lambda.
- `index.ts`: local (Socket Mode, uses `@slack/bolt`).
- `api/slack/*.ts`: Vercel entry points (`events`, `install`, `uninstall`).
- `lambda/handler.ts` + `serverless.yml`: Lambda entry point (all three routes) and deploy config.
- `manifest.yml`: the Slack app definition.
- `bun test` and `bun run typecheck`: run in GitHub Actions on every push, along with a
  Lambda bundle build.
