import bolt from '@slack/bolt';
import { shouldNotify, messageLink } from './filter.js';

const { SLACK_BOT_TOKEN, SLACK_APP_TOKEN, SLACK_USER_ID } = process.env;
if (!SLACK_BOT_TOKEN || !SLACK_APP_TOKEN || !SLACK_USER_ID) {
  throw new Error('Set SLACK_BOT_TOKEN, SLACK_APP_TOKEN and SLACK_USER_ID');
}

const app = new bolt.App({ token: SLACK_BOT_TOKEN, appToken: SLACK_APP_TOKEN, socketMode: true });

// reaction_added arrives as a user event, so it covers every conversation SLACK_USER_ID is in.
app.event('reaction_added', async ({ event, client, logger }) => {
  if (!shouldNotify(event, SLACK_USER_ID)) return;
  try {
    // Posting to a user ID lands in the app's DM, which Slack pushes to mobile.
    await client.chat.postMessage({
      channel: SLACK_USER_ID,
      text: `<@${event.user}> reacted :${event.reaction}: to your message`,
      blocks: [{
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `<@${event.user}> reacted :${event.reaction}: to <${messageLink(event.item)}|your message>`,
        },
      }],
      unfurl_links: false,
    });
  } catch (err) {
    logger.error('Failed to send reaction alert', err);
  }
});

await app.start();
console.log('Reaction alerts running');
