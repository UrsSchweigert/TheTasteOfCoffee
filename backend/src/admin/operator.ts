// Who may call the admin routes (ADR 0048 point 2; M4-T36). The operator pool's
// authorizer (M4-T38) has already checked the signature, the issuer and the
// expiry. This is the one guard every admin route passes through, and it checks
// what the authorizer cannot know about a Lambda's own purpose: the token is an
// access token (`token_use`), it was issued to the operator app client
// (`client_id`), and its subject is an opaque id. A token of the app's pool has
// the app client's id and fails; so does an id token, a token of any other
// client and an event without an authorizer context. The operator's id is the
// token's subject and nothing else; it is never read from the body, path or query.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { OpaqueIdSchema } from '../generated/admin.ts';

/** The environment variable with the operator app client id (set by M4-T38). */
export const OPERATOR_CLIENT_ENV = 'OPERATOR_CLIENT_ID';

/** The operator's id (the token's `sub`), or undefined when the caller is not an operator of `clientId`. Absent `clientId` refuses everyone. */
export function operatorFromEvent(event: APIGatewayProxyEventV2WithJWTAuthorizer, clientId: string | undefined): string | undefined {
  if (clientId === undefined || clientId === '') return undefined;
  // The optional chain guards against an event that did not pass the authorizer,
  // even though the type says the context is always there.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const claims: Record<string, unknown> | undefined = event.requestContext?.authorizer?.jwt?.claims;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (claims === undefined) return undefined;
  if (claims.token_use !== 'access' || claims.client_id !== clientId) return undefined;
  const sub = OpaqueIdSchema.safeParse(claims.sub);
  return sub.success ? sub.data : undefined;
}
