// Vercel: GET /api/slack/uninstall — the "turn off" link in the welcome DM.
import { handleInstall } from '../../install.js';
import { redisStore } from '../../store/redis.js';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const result = await handleInstall(
    url.searchParams, `${url.origin}/api/slack`, 'off', process.env, redisStore(process.env),
  );
  return new Response(result.body, { status: result.status, headers: result.headers });
}
