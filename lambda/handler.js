// AWS Lambda behind an HTTP API: POST /slack/events
import { handleSlackRequest } from '../core.js';

export async function handler(event) {
  // HTTP API may hand over the body base64-encoded; the signature is over the raw bytes.
  const body = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : event.body || '';
  const result = await handleSlackRequest(new Headers(event.headers || {}), body, process.env);
  return { statusCode: result.status, body: result.body };
}
