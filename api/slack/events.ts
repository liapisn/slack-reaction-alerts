// Vercel: POST /api/slack/events
import { handleSlackRequest } from '../../core.js';
import { redisStore } from '../../store/redis.js';

export async function POST(request: Request): Promise<Response> {
  const { status, body } = await handleSlackRequest(
    request.headers, await request.text(), process.env, redisStore(process.env),
  );
  return new Response(body, { status });
}
