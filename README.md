# slack-reaction-alerts

Slack never sends a push notification when someone reacts to your message. This app
listens for `reaction_added` and DMs you "@Maria reacted :fire: to “Lunch at 1?”", which
Slack *does* push to your phone. It can quote the message and show its image
([optional](#quoting-the-message-optional)).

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
2. **Settings → Environment Variables** (Production, mark them Sensitive):
   `SLACK_SIGNING_SECRET` (Slack app → **Basic Information → App Credentials**),
   `SLACK_BOT_TOKEN`, `SLACK_USER_ID`. Tip: paste your `.env` into the first Key field.
3. Deploy, then do [Point Slack at the URL](#point-slack-at-the-url) with
   `https://<your-project>.vercel.app/api/slack/events`.

If the project has Vercel Authentication on production, Slack gets a login page and the URL
won't verify: keep protection to preview deployments only.

## 3. AWS Lambda

Slack calls `POST /slack/events` on an HTTP API in front of
[`lambda/handler.ts`](lambda/handler.ts). Lambda has no Bun runtime, so `bun build` bundles
it into one Node file (`dist/handler.mjs`), deployed with Serverless Framework v3
([`serverless.yml`](serverless.yml)), which reads the secrets from your `.env`.

1. Fill `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN` and `SLACK_USER_ID` in `.env`.
2. With AWS credentials in your shell:

   ```bash
   bun run deploy:lambda --region eu-north-1
   ```

   (Any region works; the default is `us-east-1`.) It prints the endpoint.
3. Do [Point Slack at the URL](#point-slack-at-the-url) with that endpoint, e.g.
   `https://abc123.execute-api.eu-north-1.amazonaws.com/slack/events`.

Secrets end up as Lambda environment variables (encrypted at rest). To change one, edit
`.env` and deploy again.

## Point Slack at the URL

For Vercel and Lambda, in the Slack app:

1. **Socket Mode** → off.
2. **Event Subscriptions** → **Enable Events** on → paste the URL into **Request URL**. It
   should show **Verified**. `reaction_added` stays under *events on behalf of users*.
3. **Save Changes**, and reinstall if Slack asks.

Slack sends events to one place at a time: Socket Mode on means the local version, off means
the request URL. If the URL won't verify, the signing secret is almost always the culprit.

## Quoting the message (optional)

By default the DM only links to the message. To also quote it (up to 150 characters) and
show its image if it's a photo, the app reads the message with the author's own token,
since the bot isn't a member of their channels.

1. The manifest already asks for the user scopes this needs: `channels:history`,
   `groups:history`, `im:history`, `mpim:history`. If your app was created from an older
   manifest, add them under **OAuth & Permissions → User Token Scopes** and reinstall.
2. Copy each person's **User OAuth Token** (`xoxp-…`, shown on **Install App** after they
   install) into `SLACK_USER_TOKENS`: `U111=xoxp-…,U222=xoxp-…`.

What to know before turning it on:
- Those scopes let the app read every conversation the person is in. It only ever reads
  the one message that got the reaction, but the tokens are as sensitive as a password:
  keep them in the env vars/secrets, never in the repo.
- People without a token in the list still get alerts, just without the quote.
- Slack only renders the image if the bot can see the file; if it can't, the DM is sent
  without the image.

## Adding people

1. Add their member ID to `SLACK_USER_ID`, comma-separated: `U111,U222,U333`.
   Then restart (local), redeploy (Vercel), or deploy again (Lambda).
2. They install the app for themselves, or Slack never sends the app their reactions:
   add them under **Collaborators** in the Slack app, then they open it and click
   **Install App → Install to workspace**.

Each person only gets alerts for their own messages. To stop, they mute the DM or remove
the app from their account, and you take them off the list.

## Files

- `core.ts`: the filter, the DM, Slack signature checks, and the Events API handler.
- `index.ts`: local (Socket Mode, uses `@slack/bolt`).
- `api/slack/events.ts`: Vercel entry point.
- `lambda/handler.ts` + `serverless.yml`: Lambda entry point and deploy config.
- `manifest.yml`: the Slack app definition.
- `bun test` and `bun run typecheck`: run in GitHub Actions on every push, along with a
  Lambda bundle build.
