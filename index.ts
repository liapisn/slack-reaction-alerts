// Local: Socket Mode, so no public URL is needed. `bun start` (Bun loads .env itself).
import { App } from '@slack/bolt';
import { shouldNotify, alertMessage, parseUserIds, type ReactionEvent } from './core.js';

const { SLACK_BOT_TOKEN, SLACK_APP_TOKEN, SLACK_USER_ID } = process.env;
if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN || !SLACK_USER_ID) {
  throw new Error('Set SLACK_BOT_TOKEN, SLACK_APP_TOKEN and SLACK_USER_ID');
}
const userIds = parseUserIds(SLACK_USER_ID);

const app = new App({ token: SLACK_BOT_TOKEN, appToken: SLACK_APP_TOKEN, socketMode: true });

// reaction_added arrives as a user event: it covers every conversation the installers are in.
app.event('reaction_added', async ({ event, client, logger }) => {
  if (!shouldNotify(event, userIds)) return;
  try {
    await client.chat.postMessage(alertMessage(event as ReactionEvent));
  } catch (err) {
    logger.error('Failed to send reaction alert', err);
  }
});

await app.start();
console.log('Reaction alerts running');
