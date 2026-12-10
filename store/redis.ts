// Vercel: people who turned alerts on, and their tokens, in Upstash Redis (one hash).
// Uses Upstash's REST API with fetch, so there's no client library to install.
import type { Env, TokenStore } from '../core.js';

const KEY = 'slack-reaction-alerts:tokens';

// Returns undefined when Redis isn't set up; the app then falls back to SLACK_USER_ID.
export function redisStore(env: Env): TokenStore | undefined {
  // The Vercel Marketplace integration sets the KV_* names; Upstash's own docs use UPSTASH_*.
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (!url || !token) return undefined;

  const run = async (command: string[]) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(command),
    });
    const data = (await res.json()) as { result?: unknown; error?: string };
    if (data.error) throw new Error(`Redis ${command[0]} failed: ${data.error}`);
    return data.result;
  };

  return {
    async get(userId) {
      const result = await run(['HGET', KEY, userId]);
      return typeof result === 'string' ? { token: result } : undefined;
    },
    async put(userId, userToken) {
      await run(['HSET', KEY, userId, userToken]);
    },
    async delete(userId) {
      await run(['HDEL', KEY, userId]);
    },
  };
}
