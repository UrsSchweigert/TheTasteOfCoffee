import { App } from 'aws-cdk-lib';
import type { AppProps } from 'aws-cdk-lib';
import {
  DEPLOY_CONTEXT_KEY,
  OFF_CONTACT_CONTEXT_KEY,
  OFF_LOOKUP_CAP_CONTEXT_KEY,
  FEEDBACK_DAILY_LIMIT_CONTEXT_KEY,
  PLACEMENT_DAILY_CAP_CONTEXT_KEY,
  SUBSCRIPTION_PRODUCTS_CONTEXT_KEY,
  STAGE_CONTEXT_KEY,
  STAGES,
  accountContextKey,
  isStageName,
  isValidOffContact,
  offLookupCap,
} from './config.ts';
import type { StageName } from './config.ts';
import { CupmarkGitHubOidcStack, githubOidcImportMode, githubOidcProviderMode } from './github-oidc.ts';
import { CupmarkStage } from './stage.ts';
import {
  SITE_CERTIFICATE_ARN_CONTEXT_KEY,
  SITE_CUSTOM_DOMAIN_STAGE,
  SITE_DOMAIN_CONTEXT_KEY,
  isApexDomain,
  isSiteCertificateArn,
} from './site.ts';
import type { SiteCustomDomain } from './site.ts';
import type { BackendSettings, OpenFoodFactsSettings } from './api.ts';

export interface BuildAppOptions {
  /** Passed to `new App()`. Tests set `context` and `outdir` here. */
  readonly appProps?: AppProps;
  /** Stands in for `process.env`; only `CDK_DEFAULT_ACCOUNT` is read. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface CupmarkApp {
  readonly app: App;
  readonly stages: readonly CupmarkStage[];
  /**
   * `cupmark-github-oidc` (M1-T9), only when no stage is selected. `-c stage=<name>`
   * leaves it out, so a stage deploy can never select it by accident.
   */
  readonly githubOidc: CupmarkGitHubOidcStack | undefined;
}

const ACCOUNT_ID = /^\d{12}$/;

/** The stages to synthesise: both, or the one named by `-c stage=<dev|prod>`. */
export function selectedStages(app: App): readonly StageName[] {
  const value: unknown = app.node.tryGetContext(STAGE_CONTEXT_KEY);
  if (value === undefined) return STAGES;
  if (!isStageName(value)) {
    throw new Error(`Context "${STAGE_CONTEXT_KEY}" must be one of ${STAGES.join(', ')}; got ${JSON.stringify(value)}`);
  }
  return [value];
}

/**
 * The account of a stage: context `cupmark:<stage>:account`, else `CDK_DEFAULT_ACCOUNT`
 * (set by the CDK CLI from the current credentials), else none. With none, the stack is
 * account-agnostic and synth works offline without credentials.
 */
export function stageAccount(
  app: App,
  stage: StageName,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const fromContext: unknown = app.node.tryGetContext(accountContextKey(stage));
  const account = fromContext ?? env.CDK_DEFAULT_ACCOUNT;
  if (account === undefined || account === '') return undefined;
  if (typeof account !== 'string' || !ACCOUNT_ID.test(account)) {
    throw new Error(`Account for stage ${stage} must be 12 digits; got ${JSON.stringify(account)}`);
  }
  return account;
}

/** A context value, with an empty string treated as not given. */
function contextString(app: App, key: string): unknown {
  const value: unknown = app.node.tryGetContext(key);
  return value === '' ? undefined : value;
}

/**
 * The API function's Open Food Facts settings from context (ADR 0019). A value that is
 * given must be valid, or the synth fails; a missing one is left out of the environment.
 * The contact is never echoed in an error: it is kept out of the repository and logs.
 */
export function openFoodFactsSettings(app: App): OpenFoodFactsSettings {
  const contact = contextString(app, OFF_CONTACT_CONTEXT_KEY);
  if (contact !== undefined && !isValidOffContact(contact)) {
    throw new Error(`Context "${OFF_CONTACT_CONTEXT_KEY}" must be an e-mail address (the backend's OFF_CONTACT rule)`);
  }
  const capValue = contextString(app, OFF_LOOKUP_CAP_CONTEXT_KEY);
  const lookupCap = capValue === undefined ? undefined : offLookupCap(capValue);
  if (capValue !== undefined && lookupCap === undefined) {
    throw new Error(`Context "${OFF_LOOKUP_CAP_CONTEXT_KEY}" must be an integer from 0 to 10000; got ${JSON.stringify(capValue)}`);
  }
  return { contact, lookupCap };
}

/**
 * Shape only: `<apple product id>=<snake_case plan>`. The plan ids are defined once, in
 * the contract (API_ENUMS.subscription_product); the backend validates them (a bad one
 * makes the subscription routes 503), so infra keeps no copy of the list.
 */
const PRODUCT_ENTRY = /^[A-Za-z0-9._-]{1,100}=[a-z][a-z_]{0,40}$/;

function plainInteger(value: unknown, maxDigits: number, max: number): string | undefined {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !new RegExp(`^(?:0|[1-9][0-9]{0,${String(maxDigits - 1)}})$`).test(text)) return undefined;
  return Number(text) <= max ? text : undefined;
}

/**
 * The M4 settings of the API function from context. Given values must be valid, or the
 * synth fails (the backend would answer 503 for the route); missing ones are left out.
 */
export function backendSettings(app: App): BackendSettings {
  const products = contextString(app, SUBSCRIPTION_PRODUCTS_CONTEXT_KEY);
  if (products !== undefined) {
    const entries = typeof products === 'string' ? products.split(',') : [];
    const ids = entries.map((e) => e.split('=')[0]);
    if (entries.length === 0 || !entries.every((e) => PRODUCT_ENTRY.test(e)) || new Set(ids).size !== ids.length) {
      throw new Error(
        `Context "${SUBSCRIPTION_PRODUCTS_CONTEXT_KEY}" must be <apple product id>=<plan id>, comma-separated, without duplicates`,
      );
    }
  }
  const capValue = contextString(app, PLACEMENT_DAILY_CAP_CONTEXT_KEY);
  const placementDailyCap = capValue === undefined ? undefined : plainInteger(capValue, 5, 10_000);
  if (capValue !== undefined && placementDailyCap === undefined) {
    throw new Error(`Context "${PLACEMENT_DAILY_CAP_CONTEXT_KEY}" must be an integer from 0 to 10000`);
  }
  const limitValue = contextString(app, FEEDBACK_DAILY_LIMIT_CONTEXT_KEY);
  const feedbackDailyLimit = limitValue === undefined ? undefined : plainInteger(limitValue, 4, 1_000);
  if (limitValue !== undefined && feedbackDailyLimit === undefined) {
    throw new Error(`Context "${FEEDBACK_DAILY_LIMIT_CONTEXT_KEY}" must be an integer from 0 to 1000`);
  }
  return { subscriptionProducts: products as string | undefined, placementDailyCap, feedbackDailyLimit };
}

/**
 * Deploy mode (`-c cupmark:deploy=<stage>`, ADR 0019). Undefined when not set. When set,
 * the synth is for a deploy of exactly that stage, so everything a deploy needs must be
 * there: the same `-c stage=`, the account from context, and a valid contact.
 */
export function checkDeployMode(app: App, settings: OpenFoodFactsSettings): StageName | undefined {
  const value = contextString(app, DEPLOY_CONTEXT_KEY);
  if (value === undefined) return undefined;
  if (!isStageName(value)) {
    throw new Error(`Context "${DEPLOY_CONTEXT_KEY}" must be one of ${STAGES.join(', ')}; got ${JSON.stringify(value)}`);
  }
  if (app.node.tryGetContext(STAGE_CONTEXT_KEY) !== value) {
    throw new Error(`Deploy mode for ${value} needs -c ${STAGE_CONTEXT_KEY}=${value}`);
  }
  if (contextString(app, accountContextKey(value)) === undefined) {
    throw new Error(`Deploy mode for ${value} needs -c ${accountContextKey(value)}=<account id>`);
  }
  if (settings.contact === undefined) {
    throw new Error(
      `Deploy mode for ${value} needs -c ${OFF_CONTACT_CONTEXT_KEY}=<operator mailbox> (the GitHub environment secret OFF_CONTACT)`,
    );
  }
  return value;
}

/**
 * The prod site's names and certificate (M18-T7, ADR 0094 addendum 2), from the contexts
 * `cupmark:siteDomain` and `cupmark:siteCertificateArn`. Neither: undefined (the default domain
 * only). Otherwise the synth fails unless both are given, the synth is for `-c stage=prod` only,
 * the domain is a lower-case apex and the ARN is an ACM certificate in us-east-1 of the prod
 * account. The values are never echoed in an error: they are kept out of the repo and the logs.
 */
export function siteCustomDomain(
  app: App,
  stages: readonly StageName[],
  env: Readonly<Record<string, string | undefined>>,
): SiteCustomDomain | undefined {
  const domainName = contextString(app, SITE_DOMAIN_CONTEXT_KEY);
  const certificateArn = contextString(app, SITE_CERTIFICATE_ARN_CONTEXT_KEY);
  if (domainName === undefined && certificateArn === undefined) return undefined;
  const both = `-c ${SITE_DOMAIN_CONTEXT_KEY} and -c ${SITE_CERTIFICATE_ARN_CONTEXT_KEY}`;
  if (domainName === undefined || certificateArn === undefined) {
    throw new Error(`The site's domain needs both ${both} (the prod environment secrets SITE_DOMAIN and SITE_CERTIFICATE_ARN), or neither`);
  }
  if (stages.length !== 1 || stages[0] !== SITE_CUSTOM_DOMAIN_STAGE) {
    throw new Error(`${both} are for -c ${STAGE_CONTEXT_KEY}=${SITE_CUSTOM_DOMAIN_STAGE} only; dev never gets a domain`);
  }
  if (!isApexDomain(domainName)) {
    throw new Error(`Context "${SITE_DOMAIN_CONTEXT_KEY}" must be a lower-case apex domain (no scheme, no www., no dot at the end)`);
  }
  const account = stageAccount(app, SITE_CUSTOM_DOMAIN_STAGE, env);
  if (account === undefined) {
    throw new Error(`Context "${SITE_CERTIFICATE_ARN_CONTEXT_KEY}" needs the ${SITE_CUSTOM_DOMAIN_STAGE} account (-c ${accountContextKey(SITE_CUSTOM_DOMAIN_STAGE)}=<account id>)`);
  }
  if (!isSiteCertificateArn(certificateArn, account)) {
    throw new Error(
      `Context "${SITE_CERTIFICATE_ARN_CONTEXT_KEY}" must be arn:aws:acm:us-east-1:<the ${SITE_CUSTOM_DOMAIN_STAGE} account>:certificate/<uuid>`,
    );
  }
  return { domainName, certificateArn };
}

export function buildApp(options: BuildAppOptions = {}): CupmarkApp {
  // analyticsReporting false: no AWS::CDK::Metadata resource (library usage telemetry).
  const app = new App({ analyticsReporting: false, ...options.appProps });
  const env = options.env ?? process.env;
  const openFoodFacts = openFoodFactsSettings(app);
  checkDeployMode(app, openFoodFacts);
  const backend = backendSettings(app);
  const selected = selectedStages(app);
  const site = siteCustomDomain(app, selected, env);
  const stages = selected.map(
    (stage) =>
      new CupmarkStage(app, {
        stage,
        account: stageAccount(app, stage, env),
        openFoodFacts,
        backend,
        siteCustomDomain: stage === SITE_CUSTOM_DOMAIN_STAGE ? site : undefined,
      }),
  );
  const githubOidc =
    app.node.tryGetContext(STAGE_CONTEXT_KEY) === undefined
      ? new CupmarkGitHubOidcStack(app, { providerMode: githubOidcProviderMode(app), importMode: githubOidcImportMode(app) })
      : undefined;
  return { app, stages, githubOidc };
}
