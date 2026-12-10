// AWS Lambda: one SSM SecureString per person who turned alerts on, holding their token.
// The AWS SDK ships with the Lambda Node runtime, so the bundle leaves it out.
import {
  SSMClient,
  GetParameterCommand,
  PutParameterCommand,
  DeleteParameterCommand,
} from '@aws-sdk/client-ssm';
import type { TokenStore } from '../core.js';

const isNotFound = (e: unknown) => (e as { name?: string })?.name === 'ParameterNotFound';

// Returns undefined when no prefix is configured; the app then falls back to SLACK_USER_ID.
export function ssmStore(prefix: string | undefined): TokenStore | undefined {
  if (!prefix) return undefined;
  const ssm = new SSMClient({});
  const name = (userId: string) => `${prefix}/${userId}`;

  return {
    async get(userId) {
      try {
        const result = await ssm.send(
          new GetParameterCommand({ Name: name(userId), WithDecryption: true }),
        );
        return result.Parameter?.Value ? { token: result.Parameter.Value } : undefined;
      } catch (e) {
        if (isNotFound(e)) return undefined;
        throw e;
      }
    },
    async put(userId, token) {
      await ssm.send(new PutParameterCommand({
        Name: name(userId), Value: token, Type: 'SecureString', Overwrite: true,
      }));
    },
    async delete(userId) {
      try {
        await ssm.send(new DeleteParameterCommand({ Name: name(userId) }));
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
  };
}
