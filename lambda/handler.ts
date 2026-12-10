// AWS Lambda behind an HTTP API: POST /slack/events
// Lambda has no Bun runtime, so `bun run build:lambda` bundles this into dist/handler.mjs for Node.
import { handleSlackRequest } from '../core.js';

interface HttpApiEvent {
  body?: string;
  isBase64Encoded?: boolean;
  headers?: Record<string, string>;
}

export async function handler(event: HttpApiEvent) {
  // HTTP API may hand over the body base64-encoded; the signature is over the raw bytes.
  const body = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : event.body || '';
  const result = await handleSlackRequest(new Headers(event.headers || {}), body, process.env);
  return { statusCode: result.status, body: result.body };
}
