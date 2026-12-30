// Fixed settings of the Cupmark CDK app. Nothing here may name an AWS account:
// the account comes from context or the environment at synth time.

/** Invariant 6: everything runs in Frankfurt. */
export const REGION = 'eu-central-1';

/** Invariant 9: every resource carries this tag. */
export const PROJECT_TAG_KEY = 'project';
export const PROJECT_TAG_VALUE = 'cupmark';

/** Invariant 9: physical names start with this prefix. */
export const NAME_PREFIX = 'cupmark-';

/**
 * ADR 0002: the Cupmark-only CDK bootstrap (stack `CDKToolkit-cupmark`), never the
 * shared `CDKToolkit` (default qualifier `hnb659fds`).
 */
export const BOOTSTRAP_QUALIFIER = 'cupmark';

/**
 * ADR 0002 and scripts/aws/cupmark-cfn-execution-policy.json: CloudFormation may only
 * create roles that carry this customer-managed boundary policy.
 */
export const PERMISSIONS_BOUNDARY_NAME = 'CupmarkBoundary';

export const STAGES = ['dev', 'prod'] as const;
export type StageName = (typeof STAGES)[number];

/** Context key that restricts synthesis to one stage: `cdk synth -c stage=dev`. */
export const STAGE_CONTEXT_KEY = 'stage';

/** Context key for the target account of a stage: `-c cupmark:dev:account=<12 digits>`. */
export function accountContextKey(stage: StageName): string {
  return `cupmark:${stage}:account`;
}

export function isStageName(value: unknown): value is StageName {
  return typeof value === 'string' && (STAGES as readonly string[]).includes(value);
}

/** Physical name of a stack: `cupmark-<stage>-<part>`. */
export function stackName(stage: StageName, part: string): string {
  return `${NAME_PREFIX}${stage}-${part}`;
}

/**
 * Context key of the operator mailbox for the Open Food Facts User-Agent (docs/05,
 * Barcode lookup): `-c cupmark:offContact=<address>`. It becomes the API function's
 * `OFF_CONTACT`. Not a secret, but kept out of the repository: the deploy workflow
 * passes it from the GitHub environment secret `OFF_CONTACT`, which GitHub masks in the
 * public log (ADR 0019).
 */
export const OFF_CONTACT_CONTEXT_KEY = 'cupmark:offContact';

/** Optional: `-c cupmark:offLookupCap=<0..10000>`, the API function's `OFF_LOOKUP_CAP`. */
export const OFF_LOOKUP_CAP_CONTEXT_KEY = 'cupmark:offLookupCap';

/**
 * Deploy mode (ADR 0019): `-c cupmark:deploy=<stage>`, set only by
 * scripts/deploy/deploy-stage.sh. With it, the synth fails unless `-c stage=` names the
 * same stage, `cupmark:<stage>:account` is given, and `cupmark:offContact` is valid.
 * Without it, a synth is "not for deploy": the contact may be missing, and then the API
 * function has no `OFF_CONTACT` (uncached lookups answer 503).
 */
export const DEPLOY_CONTEXT_KEY = 'cupmark:deploy';

/**
 * The backend's own rule for OFF_CONTACT (backend/src/openfoodfacts/client.ts,
 * isValidContact): an e-mail address of at most 254 characters, so no white space,
 * parentheses, quotes or control characters can reach the User-Agent header.
 */
const OFF_CONTACT = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+$/;

export function isValidOffContact(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && OFF_CONTACT.test(value);
}

/** The backend's MAX_LOOKUP_CAP (backend/src/api/config.ts, lookupCapFromEnv). */
export const MAX_OFF_LOOKUP_CAP = 10_000;

/** The cap as the backend accepts it, a plain integer 0..10000 as a string, or undefined. */
export function offLookupCap(value: unknown): string | undefined {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^(?:0|[1-9][0-9]{0,4})$/.test(text)) return undefined;
  return Number(text) <= MAX_OFF_LOOKUP_CAP ? text : undefined;
}

// ---------------------------------------------------------------------------
// Nightly rebuild of the community aggregates (ADR 0035, M3-T9)
// ---------------------------------------------------------------------------

/**
 * Timeout of `cupmark-<stage>-nightly-aggregates`, in seconds. M3-T10 replays a seeded
 * history of 20,000 brews across 200 users with a Lambda-like 512 MB heap and states a
 * time budget of 60 seconds, so 300 seconds leaves at least five times the margin. The
 * handler logs the share of the timeout it used (the scale trigger): when a real run
 * passes about half of it, raise the timeout here (Lambda allows 900) in a pull request,
 * with the measured numbers.
 */
export const NIGHTLY_TIMEOUT_SECONDS = 300;

/**
 * Memory of the nightly function, in MB. M3-T10 measures the peak heap of the full job on
 * the 20,000-brew history and fails above its bound, which is what supports this value.
 * Lambda gives CPU in proportion to memory, so more memory also shortens the scan; the
 * cost per run stays a fraction of a cent.
 */
export const NIGHTLY_MEMORY_MB = 512;

/**
 * Parallel Scan segments of the nightly read (M19-T23). Each segment is one sequential Scan
 * of its own slice of the table, with its pages handled as they arrive. More segments read
 * faster and cost the same read units; the table is on demand. The job holds one user's
 * brews per segment at a time, so the brews are never all in memory (it still keeps per-bean
 * accumulators and one small record per counted cup). ADR 0100.
 */
export const NIGHTLY_SCAN_SEGMENTS = 4;

/** Once a day at 02:00 UTC (the weekly export follows at 03:00 on Sundays). */
export const NIGHTLY_SCHEDULE = 'cron(0 2 * * ? *)';
export const NIGHTLY_SCHEDULE_TIMEZONE = 'UTC';
/** The Scheduler starts the run at a random moment within this window after 02:00. */
export const NIGHTLY_FLEXIBLE_WINDOW_MINUTES = 15;
/** At most one retry of a failed invocation (a second failure shows in the logs and the alarm). */
export const NIGHTLY_MAX_RETRY_ATTEMPTS = 1;

/**
 * Period of the missing-run alarm: the schedule fires once a day, so a day plus an hour
 * of slack (the 15 minute window and the run itself) separates "late" from "missing".
 */
export const MISSING_RUN_ALARM_PERIOD_HOURS = 25;
/** Period of the errors alarm: one day, so one failed night raises it once. */
export const ERRORS_ALARM_PERIOD_SECONDS = 86_400;

/**
 * Operational alarms (M19-T10, M19-T11). They exist only while `failureAlarms.enabled` is on
 * (nothing is created by default, in either stage; the prod switch-on is M19-T12).
 * Every alarm looks at 5 minutes; a quiet period is "not breaching".
 */
export const OPS_ALARM_PERIOD_SECONDS = 300;
/** HTTP API 5xx responses within 5 minutes at or above which the API alarm raises (a few failures a day are noise; ten in 5 minutes is an outage). */
export const API_5XX_ALARM_THRESHOLD = 10;
/**
 * HTTP API 4xx responses within 5 minutes at or above which the throttling alarm raises. An HTTP API
 * publishes no 429 metric of its own: throttled requests count as 4xx. The threshold is high on purpose,
 * so ordinary 401, 403, 404 and 409 answers do not raise it; a throttling flood would.
 */
export const API_4XX_ALARM_THRESHOLD = 200;
/** Lambda `Errors` and `Throttles` within 5 minutes at or above which a function's alarm raises. */
export const FUNCTION_ERRORS_ALARM_THRESHOLD = 1;
export const FUNCTION_THROTTLES_ALARM_THRESHOLD = 1;
/** Messages waiting in the analysis dead-letter queue above which its alarm raises ("above 0"). */
export const DEAD_LETTER_ALARM_THRESHOLD = 0;

/** The monthly cost budget (M19-T11): the notification steps in USD of actual cost, the last one is the limit. Pay per use; the first two budgets of an account are free. */
export const BUDGET_NOTIFICATION_STEPS_USD = [10, 25, 50] as const;
export const BUDGET_LIMIT_USD = 50;

/**
 * Optional context for the M4 backend settings (all plain configuration, no secrets;
 * each is validated here with the backend's own rule and left out when not given, so the
 * backend default applies):
 * `-c cupmark:subscriptionProducts=<apple product id>=<plan>,...` (SUBSCRIPTION_PRODUCTS;
 * the default is the placeholder ids until the owner creates the products, M4-T30),
 * `-c cupmark:placementDailyCap=<0..10000>` (PLACEMENT_DAILY_CAP) and
 * `-c cupmark:feedbackDailyLimit=<0..1000>` (FEEDBACK_DAILY_LIMIT).
 */
export const SUBSCRIPTION_PRODUCTS_CONTEXT_KEY = 'cupmark:subscriptionProducts';
export const PLACEMENT_DAILY_CAP_CONTEXT_KEY = 'cupmark:placementDailyCap';
export const FEEDBACK_DAILY_LIMIT_CONTEXT_KEY = 'cupmark:feedbackDailyLimit';

/** The backend's APPLE_ENVIRONMENTS value is `Sandbox` or `Sandbox,Production`. */
export type AppleEnvironments = 'Sandbox' | 'Sandbox,Production';

/** Settings that differ between stages and change only through a pull request. */
export interface StageSettings {
  /**
   * ADR 0035, Addendum 2: failure alarms only from more than 100 users. When `enabled` is
   * false the stack creates no alarm and no SNS topic. Turn it on in a pull request when
   * `users_seen` in the nightly log line (or the Cognito console) shows more than 100 users.
   */
  readonly failureAlarms: { readonly enabled: boolean };
  /**
   * Whether the nightly schedule is ENABLED. `prod` stays disabled until the owner enables
   * it (the first prod deploy is not part of M3). While it is disabled the missing-run
   * alarm does not exist either, since it would fire every day.
   */
  readonly nightlyScheduleEnabled: boolean;
  /**
   * APPLE_ENVIRONMENTS: the App Store environments the stage accepts. `dev` never takes
   * Production transactions. `prod` takes both: TestFlight and App Review purchases are
   * Sandbox, real ones Production (docs/05 Subscriptions).
   */
  readonly appleEnvironments: AppleEnvironments;
  /** PICTURE_DAILY_CAP: CoffeeDB picture copies per account and day. Set on dev only (1000, for testing); unset means the backend default 200. */
  readonly pictureDailyCap?: string;
  /** LOOK_REPORT_DAILY_CAP: look reports (PUT .../look_result) per account and day, the API function only. Set on dev only (1000, for testing); unset means the backend default 30 (ADR 0095 addendum, M7-T156). */
  readonly lookReportDailyCap?: string;
  /** DAILY_JOB_CALL_CAP: the source calls a day of the "New today" job and the Highlight candidates (ADR 0073 point 3.6, M7-T156), the API function only. Set on dev only (40, for testing); unset means the backend default 10. */
  readonly dailyJobCallCap?: string;
  /**
   * The Overpass host of the nearby shops lookup (ADR 0088 addendum 5 point 4, M11-T34): a bare
   * host name, or '' for none (the lookup then answers available false even with the switch on).
   * Overridden by `-c cupmark:overpassHost=<host>` (an empty value means none). The main instance
   * overpass-api.de is not used: its operator discourages apps and commercial use.
   */
  readonly overpassHost?: string;
  /**
   * brewKeyLayout (ADR 0103, M19-T77): where the API function writes a brew, `v1` (`BREW#<brewedAt>#<id>` plus a pointer item) or `v2`
   * (`BREW#<id>`). `v2` on dev since 2026-12-16 (owner go-ahead), `v1` on prod until the owner approves the prod steps of the ADR; every reader reads both layouts. Turning it on
   * is a deploy (dev: the lead; prod: a deploy the owner approves). Passed to the API function as BREW_KEY_LAYOUT.
   */
  readonly brewKeyLayout?: BrewKeyLayout;
  /**
   * COFFEEDB_HOURLY_BUDGET (ADR 0093 point 14, M12-T58): the shared CoffeeDB source calls per UTC hour and stage, an integer
   * 1 to 9000 (the backend's own range; anything else falls back to 800 there). Passed to the API function, the only one that
   * runs the lookup. A setting, not a resource: no cost.
   */
  readonly coffeeDbHourlyBudget?: number;
  /** The daily Awin scan and the deals it publishes (ADR 0121). */
  readonly awin: AwinSettings;
}

export interface AwinMerchantSetting {
  /** Awin's advertiser id. */
  readonly id: number;
  /** The shop hosts a deal link of this merchant may point to. */
  readonly hosts: readonly string[];
}

/** Public settings of the deals (no secret: the API token is a SecureString read by the scan function only). */
export interface AwinSettings {
  /** AWIN_PUBLISHER_ID of the scan; '' means the scan calls nothing. */
  readonly publisherId: string;
  /** AWIN_MERCHANTS of the scan and the API function. A new merchant needs a reviewed change here. */
  readonly merchants: readonly AwinMerchantSetting[];
  /** AWIN_FEED_ID of the scan: the merchant's product feed for the deal bags (ADR 0122); '' means no bags. */
  readonly feedId: string;
  /** AWIN_PICTURE_HOSTS of the scan: the hosts a bag picture may be downloaded from. A new host needs a reviewed change here. */
  readonly pictureHosts: readonly string[];
  /** Whether the scan's schedule is ENABLED. */
  readonly scanScheduleEnabled: boolean;
  /** GO_DAILY_CAP: counted redirects per deal and UTC day; the redirect still works past it. */
  readonly goDailyCap: string;
}

/** The range the backend accepts for COFFEEDB_HOURLY_BUDGET (backend/src/coffeedb/lookup.ts). */
export const MIN_COFFEEDB_HOURLY_BUDGET = 1;
export const MAX_COFFEEDB_HOURLY_BUDGET = 9000;

export type BrewKeyLayout = 'v1' | 'v2';

/**
 * The per-user write rate limit of the API function (M19-T28). Off by default in both stages: no
 * counter write and no cost until a pull request turns `enabled` on for a stage. `perMinute` is the
 * limit of write requests per user and UTC minute (the backend accepts 1 to 10000).
 */
export interface WriteRateLimitSettings {
  readonly enabled: boolean;
  readonly perMinute: number;
}
export const WRITE_RATE_LIMIT: Readonly<Record<StageName, WriteRateLimitSettings>> = {
  dev: { enabled: false, perMinute: 120 },
  prod: { enabled: false, perMinute: 120 },
};

/** Context key that overrides StageSettings.overpassHost. */
export const OVERPASS_HOST_CONTEXT_KEY = 'cupmark:overpassHost';
/** The default instance: overpass.openstreetmap.fr (OpenStreetMap France, EU), checked 2026-12-10. It replaced overpass.private.coffee (Vienna), whose database was missing on 2026-12-10 and which answered HTTP 200 with an HTML error page (ADR 0088 addendum 7). */
export const DEFAULT_OVERPASS_HOST = 'overpass.openstreetmap.fr';

export const STAGE_SETTINGS: Readonly<Record<StageName, StageSettings>> = {
  dev: { failureAlarms: { enabled: false }, nightlyScheduleEnabled: true, appleEnvironments: 'Sandbox', pictureDailyCap: '1000', lookReportDailyCap: '1000', dailyJobCallCap: '40', overpassHost: DEFAULT_OVERPASS_HOST, brewKeyLayout: 'v2', coffeeDbHourlyBudget: 800, awin: { publisherId: '3187858', merchants: [{ id: 16916, hosts: ['www.roastmarket.de'] }], feedId: '118039', pictureHosts: ['s.roastmarket.de'], scanScheduleEnabled: true, goDailyCap: '1000' } },
  prod: { failureAlarms: { enabled: false }, nightlyScheduleEnabled: false, appleEnvironments: 'Sandbox,Production', overpassHost: DEFAULT_OVERPASS_HOST, brewKeyLayout: 'v1', coffeeDbHourlyBudget: 800, awin: { publisherId: '', merchants: [], feedId: '', pictureHosts: [], scanScheduleEnabled: false, goDailyCap: '1000' } },
};

// Daily Highlight list (ADR 0095, M7-T146)
/** Once a day at 00:10 UTC, shortly after the UTC day changes (the list is stable for the UTC day). */
export const HIGHLIGHT_DAILY_SCHEDULE = 'cron(10 0 * * ? *)';
export const HIGHLIGHT_DAILY_MEMORY_MB = 256;
export const HIGHLIGHT_DAILY_TIMEOUT_SECONDS = 120;

// Daily Awin scan (ADR 0121)
/** Once a day at 04:30 UTC, after the other night jobs. */
export const AWIN_SCAN_SCHEDULE = 'cron(30 4 * * ? *)';
/** The product feed is up to 30 MB unpacked, and the pictures are held while they are copied (ADR 0122). */
export const AWIN_SCAN_MEMORY_MB = 512;
/** At most 5 Awin calls of 10 s each, the feed (30 s), up to 36 pictures (6 at a time, 5 s each) and the writes. */
export const AWIN_SCAN_TIMEOUT_SECONDS = 180;
/** Requests to GET /go within 5 minutes at or above which its alarm raises (flag-gated like the other alarms). */
export const GO_REQUESTS_ALARM_THRESHOLD = 300;
