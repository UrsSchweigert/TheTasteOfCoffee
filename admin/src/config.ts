// The page's configuration of one stage: the operator pool's client, pool and sign-in
// address. Not secret (the client has no secret, ADR 0048). The deploy step of the page
// (M11-T17) writes it as `config.json` next to the page from the stack outputs
// OperatorClientId, OperatorUserPoolId, OperatorHostedDomain and AdminApiUrl.

export interface PageConfig {
  readonly clientId: string;
  readonly userPoolId: string;
  /** `https://cupmark-<stage>-operator.auth.eu-central-1.amazoncognito.com` */
  readonly signInDomain: string;
  /** `https://<id>.execute-api.eu-central-1.amazonaws.com`: the admin API (stack output AdminApiUrl, no trailing slash). */
  readonly apiUrl: string;
}

const CLIENT_ID = /^[a-z0-9]{10,40}$/;
const POOL_ID = /^eu-central-1_[A-Za-z0-9]{6,20}$/;
const API_URL = /^https:\/\/[a-z0-9]{6,20}\.execute-api\.eu-central-1\.amazonaws\.com$/;
const SIGN_IN_DOMAIN = /^https:\/\/cupmark-(dev|prod)-operator\.auth\.eu-central-1\.amazoncognito\.com$/;

export function parseConfig(value: unknown): PageConfig | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { clientId, userPoolId, signInDomain, apiUrl } = value as Record<string, unknown>;
  if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) return undefined;
  if (typeof userPoolId !== 'string' || !POOL_ID.test(userPoolId)) return undefined;
  if (typeof signInDomain !== 'string' || !SIGN_IN_DOMAIN.test(signInDomain)) return undefined;
  if (typeof apiUrl !== 'string' || !API_URL.test(apiUrl)) return undefined;
  return { clientId, userPoolId, signInDomain, apiUrl };
}

export async function loadConfig(fetchFn: typeof fetch): Promise<PageConfig | undefined> {
  try {
    const response = await fetchFn('config.json', { cache: 'no-store' });
    if (!response.ok) return undefined;
    return parseConfig(await response.json());
  } catch {
    return undefined;
  }
}
