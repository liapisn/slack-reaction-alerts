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

## Notes

- Only reactions by other people on messages you wrote trigger a DM. Removed reactions
  are ignored.
- `npm test` covers the filter and the message link.
