// The CoffeeDB API key from Parameter Store (M7-T5; ADR 0053 point 4, as ADR
// 0013; ADR 0067). `COFFEEDB_KEY_PARAMETER` names the SecureString
// `/cupmark/<stage>/coffeedb-api-key`, which the owner creates by hand. Since
// ADR 0067 the API function reads it, through the lookup service (lookup.ts)
// and only while the switch is on. It is read with decryption and kept in
// memory only; it is never logged, never part of an error and never in the
// repository.
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { CoffeeDbConfigurationError } from './errors.ts';

export const COFFEEDB_KEY_PARAMETER_ENV = 'COFFEEDB_KEY_PARAMETER';

/** Exactly the parameters of ADR 0053, so no other project's parameter can be named (CLAUDE.md, invariant 9). */
const PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/coffeedb-api-key$/;
const API_KEY = /^cdb_live_[0-9a-f]{64}$/;

/**
 * A loader for the key. A success is cached for the life of the function
 * instance, and concurrent calls share one read. A failure rejects with
 * CoffeeDbConfigurationError and is not cached here: the lookup service
 * remembers it for a minute (lookup.ts), then reads again.
 */
export function coffeeDbKeyFromParameterStore(parameterName: string | undefined, client: Pick<SSMClient, 'send'>): () => Promise<string> {
  let cached: Promise<string> | undefined;

  const read = async (): Promise<string> => {
    if (parameterName === undefined || !PARAMETER_NAME.test(parameterName)) {
      throw new CoffeeDbConfigurationError('parameter_name');
    }
    let result;
    try {
      result = await client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    } catch {
      // No cause: the SDK error is not needed, and nothing from it may be logged.
      throw new CoffeeDbConfigurationError('unreadable');
    }
    const parameter = result.Parameter;
    if (parameter?.Type !== 'SecureString') throw new CoffeeDbConfigurationError('not_secure_string');
    const value = parameter.Value;
    // The value as stored: no trimming, a key with anything around it is malformed.
    if (value === undefined || !API_KEY.test(value)) throw new CoffeeDbConfigurationError('malformed_key');
    return value;
  };

  return () => {
    cached ??= read().catch((error: unknown) => {
      cached = undefined;
      throw error;
    });
    return cached;
  };
}
