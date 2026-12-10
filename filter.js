// True when someone other than `me` reacted to a message `me` wrote.
export const shouldNotify = (event, me) =>
  event.item?.type === 'message' && event.item_user === me && event.user !== me;

// Slack resolves this archive link to the message (ts without the dot).
export const messageLink = ({ channel, ts }) =>
  `https://slack.com/archives/${channel}/p${ts.replace('.', '')}`;
