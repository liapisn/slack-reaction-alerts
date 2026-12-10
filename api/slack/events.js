// Vercel: POST /api/slack/events
import { handleSlackRequest } from '../../core.js';

export async function POST(request) {
  const { status, body } = await handleSlackRequest(request.headers, await request.text(), process.env);
  return new Response(body, { status });
}
