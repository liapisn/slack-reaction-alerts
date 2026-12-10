// AWS Lambda behind an HTTP API:
//   POST /slack/events     Slack's Events API
//   GET  /slack/install    turn alerts on
//   GET  /slack/uninstall  turn alerts off
// Lambda has no Bun runtime, so `bun run build:lambda` bundles this into dist/handler.mjs for Node.
import { handleSlackRequest } from '../core.js';
import { handleInstall } from '../install.js';
import { ssmStore } from '../store/ssm.js';

interface HttpApiEvent {
  rawPath?: string;
  rawQueryString?: string;
  body?: string;
  isBase64Encoded?: boolean;
  headers?: Record<string, string>;
  requestContext?: { domainName?: string };
}

const store = ssmStore(process.env.TOKENS_SSM_PREFIX);

export async function handler(event: HttpApiEvent) {
  const path = event.rawPath ?? '';
  if (path.endsWith('/install') || path.endsWith('/uninstall')) {
    const result = await handleInstall(
      new URLSearchParams(event.rawQueryString ?? ''),
      `https://${event.requestContext?.domainName}/slack`,
      path.endsWith('/uninstall') ? 'off' : 'on',
      process.env,
      store,
    );
    return { statusCode: result.status, headers: result.headers, body: result.body };
  }

  // HTTP API may hand over the body base64-encoded; the signature is over the raw bytes.
  const body = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : event.body || '';
  const result = await handleSlackRequest(new Headers(event.headers || {}), body, process.env, store);
  return { statusCode: result.status, body: result.body };
}
