// The Awin API token from Parameter Store (ADR 0121 point 1):
// `AWIN_TOKEN_PARAMETER` names the SecureString `/cupmark/<stage>/awin-api-token`,
// which the owner creates by hand. Read with decryption at every run (one a
// day, nothing kept), never logged and never part of an error.
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { AwinScanError } from './errors.ts';

export const AWIN_TOKEN_PARAMETER_ENV = 'AWIN_TOKEN_PARAMETER';

/** Exactly the parameter of ADR 0121, so no other project's parameter can be named (CLAUDE.md, invariant 9). */
const PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/awin-api-token$/;
/**
 * Visible ASCII only: anything else must not reach a header, whose error would
 * quote it. Awin's token is a JWT of about a thousand characters; 4096 is the
 * most a standard parameter holds.
 */
const TOKEN = /^[\x21-\x7e]{8,4096}$/;

/** The product feed key of ADR 0122, the same way: it goes into a path, so only letters, digits, `_` and `-`. */
const FEED_KEY_NAME = /^\/cupmark\/(?:dev|prod)\/awin-feed-key$/;
const FEED_KEY = /^[A-Za-z0-9_-]{8,256}$/;
export const AWIN_FEED_KEY_PARAMETER_ENV = 'AWIN_FEED_KEY_PARAMETER';

/**
 * A reader of the feed key; undefined when no parameter is named or it does not
 * exist, which means there are no bags. The key is never part of an error.
 */
export function awinFeedKeyFromParameterStore(parameterName: string | undefined, client: Pick<SSMClient, 'send'>): () => Promise<string | undefined> {
  return async () => {
    if (parameterName === undefined || parameterName === '') return undefined;
    if (!FEED_KEY_NAME.test(parameterName)) throw new AwinScanError('feed_key_unreadable');
    let result;
    try {
      result = await client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw new AwinScanError('feed_key_unreadable');
    }
    const parameter = result.Parameter;
    if (parameter?.Type !== 'SecureString' || parameter.Value === undefined || !FEED_KEY.test(parameter.Value)) throw new AwinScanError('feed_key_invalid');
    return parameter.Value;
  };
}

/** A reader of the token; undefined when the parameter does not exist. */
export function awinTokenFromParameterStore(parameterName: string | undefined, client: Pick<SSMClient, 'send'>): () => Promise<string | undefined> {
  return async () => {
    if (parameterName === undefined || !PARAMETER_NAME.test(parameterName)) throw new AwinScanError('token_unreadable');
    let result;
    try {
      result = await client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw new AwinScanError('token_unreadable');
    }
    const parameter = result.Parameter;
    if (parameter?.Type !== 'SecureString' || parameter.Value === undefined || !TOKEN.test(parameter.Value)) throw new AwinScanError('token_invalid');
    return parameter.Value;
  };
}
