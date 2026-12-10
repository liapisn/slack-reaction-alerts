// Vercel: GET /api/slack/install — the link people open to turn alerts on.
import { handleInstall } from '../../install.js';
import { redisStore } from '../../store/redis.js';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const result = await handleInstall(
    url.searchParams, `${url.origin}/api/slack`, 'on', process.env, redisStore(process.env),
  );
  return new Response(result.body, { status: result.status, headers: result.headers });
}
