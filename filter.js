// True when someone other than `me` reacted to a message `me` wrote.
export const shouldNotify = (event, me) =>
  event.item?.type === 'message' && event.item_user === me && event.user !== me;

// Slack resolves this archive link to the message (ts without the dot).
export const messageLink = ({ channel, ts }) =>
  `https://slack.com/archives/${channel}/p${ts.replace('.', '')}`;

// The DM sent to `me`; `text` is what shows in the push notification.
export const alertMessage = (event, me) => ({
  channel: me,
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
