// Checks of contracts/openapi.yaml. Like lib/vocabulary.mjs, every check is a
// pure function that returns a list of problem strings (empty means ok), so
// tests can feed broken in-memory documents to the same code that guards the
// real file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import { CONTRACTS_DIR, FILES_SINCE, collectIds, isExactStep, listVersions, loadI18n, loadVocabulary, mergeIdLists } from './vocabulary.mjs';

export const OPENAPI_FILE = join(CONTRACTS_DIR, 'openapi.yaml');

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'];
const STRING_FORMATS = ['date', 'date-time'];
const SCHEMA_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array'];
const JSON_MEDIA_TYPE = 'application/json';
const CSV_MEDIA_TYPE = 'text/csv';
const JPEG_MEDIA_TYPE = 'image/jpeg';
const WEBP_MEDIA_TYPE = 'image/webp';
/**
 * Response bodies that are not JSON: the CSV export and the stored copy of a
 * catalogue image (ADR 0011) or catalogue picture (ADR 0072, jpeg or webp). Each must be exactly
 * `{ type: string, contentMediaType: <the media type> }`, and only in a
 * response; request bodies are JSON only.
 */
export const RAW_RESPONSE_MEDIA_TYPES = [CSV_MEDIA_TYPE, JPEG_MEDIA_TYPE, WEBP_MEDIA_TYPE];
const SCHEMAS_PREFIX = '#/components/schemas/';

/** Extension keywords that bind a schema to the vocabulary. See README.md. */
export const VOCABULARY_KEYWORDS = [
  'x-vocabulary',
  'x-vocabulary-range',
  'x-vocabulary-scale',
  'x-vocabulary-keys',
  'x-vocabulary-max-items',
  'x-vocabulary-version',
  'x-i18n-languages',
];

/**
 * The two documented exceptions to "no free text" and "bearer token on every
 * route". Both are listed here and nowhere else; see README.md, "Exceptions".
 *
 * 1. Response-only free text from Open Food Facts (ADR 0005) and from
 *    CoffeeDB (ADR 0053 point 3). A string without enum, pattern or format is
 *    allowed only with `x-free-text-from: <source>` naming one of
 *    FREE_TEXT_SOURCES, `readOnly: true` and a `maxLength` of 1 to
 *    FREE_TEXT_MAX_LENGTH, and only where no request body or parameter can
 *    reach it, through any number of `$ref`s. Both sources follow the same
 *    rules.
 * 2. The health route (ADR 0007). Exactly the operations in
 *    UNAUTHENTICATED_ROUTES declare `security: []`; they take no parameters
 *    and no body, their path has no other operation, and they return the
 *    schema named there. That schema is exactly
 *    `{ type: object, additionalProperties: false, required: [status],
 *    properties: { status } }`, and `status` is a string enum tagged
 *    `x-health-status: true` holding only HEALTH_STATUS_VALUES.
 */
export const FREE_TEXT_KEYWORD = 'x-free-text-from';
// `curated` since 0.23.0 (ADR 0060, ADR 0069): a published curated entry's
// name and maker, typed by an admin or a trusted contributor and published by
// an admin. Only on the fields of CURATED_PUBLISHED_TEXT (checkCuratedText).
// `tutorial` since 0.34.0 (M10-T12, ADR 0092): a tutorial step text the operator wrote on the admin page.
// Only on TUTORIAL_TEXT (checkTutorialTexts).
// `model_generated` since 0.35.0 (M15-T4, ADR 0078 addendum section 4): the AI coach's answer text, written by
// the model on the server. Only on COACH_TEXT (checkCoachText), at most COACH_TEXT_MAX_LENGTH characters.
// `operator` since 0.48.0 (M12-T5, ADR 0084, ADR 0081 point i; the fourth exception of invariant 1): text the
// operator wrote on the admin page and the server returns, the coupon code of an offer (fixed pattern) and, from
// the tasks that add them, the title and short text of an editorial list and a curated deal's texts. Only on the
// schemas of OPERATOR_TEXT (checkOperatorText).
// `sealed_memory` since 0.54.0 (ADR 0115): the encrypted block of a brew step's earlier questions and answers.
// Only on the response field of BREW_MEMORY (checkBrewMemory).
export const FREE_TEXT_SOURCES = ['open_food_facts', 'coffeedb', 'curated', 'tutorial', 'model_generated', 'operator', 'sealed_memory', 'awin'];
export const OPERATOR_SOURCE = 'operator';
/**
 * The operator text of the app contract (response only, `x-free-text-from: operator`, readOnly): component string
 * schemas with their exact limits. A schema with a `pattern` is the one kind of response-only text that carries
 * one (the coupon code), and the pattern must be exactly the one named here. checkOperatorText fails if the marker
 * sits anywhere else or a field differs from this table; findRequestFreeText fails if a request reaches one.
 */
export const OPERATOR_TEXT = [
  { schema: 'OfferCode', minLength: 4, maxLength: 20, pattern: '^[A-Z0-9]{4,20}$' },
  // Since 0.50.0 (M12-T30, ADR 0084): an editorial list's title and blurb, no pattern.
  { schema: 'ListTitle', minLength: 1, maxLength: 60 },
  { schema: 'ListBlurb', minLength: 1, maxLength: 140 },
];
/**
 * Awin's deal text (`x-free-text-from: awin`, readOnly; the eighth exception of invariant 1, ADR 0121, since 0.59.0):
 * the merchant's own words, read by the daily scan. Same shape rules as OPERATOR_TEXT, in the app and the admin
 * contract (checkAwinText). Nobody types it and no request reaches it.
 */
export const AWIN_SOURCE = 'awin';
export const AWIN_TEXT = [
  { schema: 'DealShopName', minLength: 1, maxLength: 40 },
  { schema: 'DealTitle', minLength: 1, maxLength: 120 },
  { schema: 'DealShortText', minLength: 1, maxLength: 500 },
  { schema: 'AwinCode', minLength: 4, maxLength: 20, pattern: '^[A-Z0-9]{4,20}$' },
];
/**
 * The product name and brand of a deal's bag (ADR 0122, since 0.60.0): the same exception and marker, from the
 * merchant's Awin product feed. In the app contract only; the admin page shows no bags.
 */
export const AWIN_BAG_TEXT = [
  { schema: 'DealProductName', minLength: 1, maxLength: 100 },
  { schema: 'DealBrandName', minLength: 1, maxLength: 40 },
];
/** The pinned field of operator or Awin text at this pointer, if the source is one of the two. */
const markedTextField = (source, pointer) => {
  const table = source === OPERATOR_SOURCE ? OPERATOR_TEXT : source === AWIN_SOURCE ? AWIN_TEXT : [];
  return table.find((f) => `${SCHEMAS_PREFIX}${f.schema}` === pointer);
};
export const FREE_TEXT_MAX_LENGTH = 200;
/** The limit of the coach's answer text (ADR 0078 point 6 and the addendum, section 4). */
export const COACH_TEXT_MAX_LENGTH = 600;
/**
 * The one response-only text longer than FREE_TEXT_MAX_LENGTH (since 0.28.0,
 * ADR 0076): the roaster's description of one catalogue coffee. Everything
 * else about response-only text applies; checkRoasterDescription also pins
 * where it may sit.
 */
export const LONG_FREE_TEXT = { schema: 'CatalogueCoffeeDetail', property: 'roaster_description', source: 'coffeedb', maxLength: 2000, route: '/catalogue_coffees/{catalogue_coffee_id}' };
const LONG_FREE_TEXT_POINTER = `#/components/schemas/${LONG_FREE_TEXT.schema}/properties/${LONG_FREE_TEXT.property}`;
const COACH_TEXT_POINTER = '#/components/schemas/CoachAnswerText';
/**
 * Response-only values that are not free text (ADR 0053 point 3): a roaster's
 * country code is served so the app can show the system's localised region
 * name, but a request names a roaster country only by its server-generated
 * `country_id`. A property of the key's name (after snake_case) must be
 * exactly a `$ref` to the named schema; findRequestFreeText fails if any
 * request reaches that schema, a property of that name or a parameter of that
 * name. `readOnly` stays reserved for free text, so the generators are
 * unchanged; the lint is what keeps the value out of requests.
 *
 * Since 0.22.0 (M7-T72, ADR 0067): a bean's `catalogue_coffee` (the kept id
 * and name of the coffee it was made from, read-only) and every
 * `coffeedb_url` (the credit link, built by the server for each answer and
 * not stored). The admin contract passes its own table (lib/admin.mjs).
 */
export const RESPONSE_ONLY_FIELDS = {
  country_code: 'CountryCode',
  catalogue_coffee: 'BeanCatalogueCoffee',
  coffeedb_url: 'CoffeeDbUrl',
  // Since 0.23.0 (ADR 0069): the published curated entry of a bean.
  curated: 'BeanCurated',
  // Since 0.23.0 (ADR 0069 point 7): the curated revision a shelf entry is answered with.
  curated_revision: 'CuratedRevision',
};
/**
 * 3. Feedback free text: the feedback message (ADR 0043, CLAUDE.md
 *    invariant 1), in the request of POST /feedback and, since 0.16.0, in the
 *    caller's own CSV export only (the `message` column of the `feedback` item
 *    type, marked on the text/csv media type, CSV_EXPORT.freeText). A string
 *    without enum, pattern or format is allowed only with `x-free-text:
 *    feedback`, a `maxLength` of FEEDBACK_MAX_LENGTH, and only in the one field
 *    FEEDBACK_FIELD names, which only the request body of POST /feedback may
 *    reach. checkFeedbackText fails if the marker sits anywhere else, on a
 *    second field, or in anything a response reaches. The one response place
 *    is the media type object of the export, which names its column; no other
 *    response, and no schema, returns a message.
 */
export const FEEDBACK_KEYWORD = 'x-free-text';
export const FEEDBACK_MARKER = 'feedback';
export const FEEDBACK_MAX_LENGTH = 1000;
export const FEEDBACK_FIELD = { schema: 'FeedbackRequest', property: 'message', method: 'post', route: '/feedback' };
const FEEDBACK_POINTER = `#/components/schemas/${FEEDBACK_FIELD.schema}/properties/${FEEDBACK_FIELD.property}`;
/**
 * 4. Curated text a trusted contributor types (ADR 0060, ADR 0069, since
 *    0.23.0): the product name and the maker, request-only. Each is a
 *    component string schema marked `x-free-text: curated` with its exact
 *    `maxLength` (CURATED_TYPED_TEXT); only the request body of
 *    CURATED_SUBMISSION reaches them, and no response does (checkCuratedText).
 *    What an admin publishes comes back to users only as response-only text
 *    with `x-free-text-from: curated`, on the fields of CURATED_PUBLISHED_TEXT.
 */
export const CURATED_MARKER = 'curated';
export const CURATED_TYPED_TEXT = [
  { schema: 'CuratedName', maxLength: 80 },
  { schema: 'CuratedMakerName', maxLength: 60 },
];
export const CURATED_SUBMISSION = { method: 'post', route: '/contributions', schema: 'ContributionInput', fields: { name: 'CuratedName', maker: 'CuratedMakerName' } };
export const CURATED_PUBLISHED_TEXT = [
  { schema: 'BeanCurated', property: 'name', maxLength: 80 },
  { schema: 'BeanCurated', property: 'maker', maxLength: 60 },
  { schema: 'CuratedMaker', property: 'name', maxLength: 60 },
];
/**
 * 5b. The typed brew question (ADR 0109, the tenth free-text exception, since 0.47.0): the required `question` of
 *    CoachBrewStepRequest, request only, never kept. Marked `x-free-text: brew_question`, 1 to 300 code points, and
 *    unlike the other typed text it carries a pattern (BREW_QUESTION.pattern, pinned here) that refuses control
 *    characters, line separators, bidirectional override characters and edge white space, which the other
 *    pattern rules (no negated class, no unbounded quantifier) would forbid. checkBrewQuestion fails if the marker
 *    sits anywhere else, the field differs from this table, or anything but the request body of POST /coach/brew_steps
 *    reaches it.
 */
export const BREW_QUESTION_MARKER = 'brew_question';
const BREW_QUESTION_REFUSED = '\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069';
export const BREW_QUESTION = {
  schema: 'CoachBrewStepRequest',
  property: 'question',
  maxLength: 300,
  route: '/coach/brew_steps',
  method: 'post',
  pattern: `^[^\\s${BREW_QUESTION_REFUSED}](?:[^${BREW_QUESTION_REFUSED}]*[^\\s${BREW_QUESTION_REFUSED}])?$`,
};
const BREW_QUESTION_POINTER = `#/components/schemas/${BREW_QUESTION.schema}/properties/${BREW_QUESTION.property}`;
/**
 * 5c. The sealed memory of a brew step (ADR 0115, part of the tenth exception, since 0.54.0): the optional `memory`
 *    of CoachBrewStepRequest (`x-free-text: brew_memory`) and of CoachBrewStep (`x-free-text-from: sealed_memory`,
 *    readOnly). Ciphertext in base64url that only the server makes and opens, not typed text. checkBrewMemory fails
 *    if a marker sits anywhere else, a field differs from this table, or anything but the body and the 200 answer of
 *    POST /coach/brew_steps reaches it.
 */
export const BREW_MEMORY_MARKER = 'brew_memory';
export const BREW_MEMORY_SOURCE = 'sealed_memory';
export const BREW_MEMORY = {
  request: 'CoachBrewStepRequest',
  response: 'CoachBrewStep',
  property: 'memory',
  maxLength: 12000,
  pattern: '^[A-Za-z0-9_-]+$',
  route: '/coach/brew_steps',
  method: 'post',
};
const BREW_MEMORY_REQUEST_POINTER = `#/components/schemas/${BREW_MEMORY.request}/properties/${BREW_MEMORY.property}`;
const BREW_MEMORY_RESPONSE_POINTER = `#/components/schemas/${BREW_MEMORY.response}/properties/${BREW_MEMORY.property}`;
/**
 * 5d. The reason of a coach rating (ADR 0117, the eleventh exception, since 0.56.0): the optional `reason` of
 *    CoachRatingRequest, request only. Its pattern refuses control characters except newline, line separators and
 *    bidirectional controls; the server trims and checks it like a feedback message. checkCoachRating fails if the
 *    marker sits anywhere else, the field or the condition (no reason with `helpful`) differs, or anything but the
 *    request body of POST /coach/ratings reaches it.
 */
export const COACH_REASON_MARKER = 'coach_rating_reason';
const COACH_REASON_REFUSED = '\\u0000-\\u0009\\u000B-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069';
export const COACH_REASON = {
  schema: 'CoachRatingRequest',
  property: 'reason',
  maxLength: 300,
  route: '/coach/ratings',
  method: 'post',
  pattern: `^[^${COACH_REASON_REFUSED}]*$`,
};
const COACH_REASON_POINTER = `#/components/schemas/${COACH_REASON.schema}/properties/${COACH_REASON.property}`;
/**
 * The one `not` that is more than `required`: a reason is refused together with `rating: helpful`. Pinned by exact
 * value and place; lintSchemas allows no other.
 */
export const PINNED_CONDITIONS = {
  [`#/components/schemas/${COACH_REASON.schema}/not`]: { required: [COACH_REASON.property], properties: { rating: { enum: ['helpful'] } } },
};
/**
 * Where `x-free-text: <marker>` may sit in a document, with the marker and the
 * exact maxLength: the feedback message and the two typed curated fields.
 * lintSchemas takes this table; the admin contract passes its own.
 */
export const TYPED_TEXT_FIELDS = {
  [FEEDBACK_POINTER]: { marker: FEEDBACK_MARKER, maxLength: FEEDBACK_MAX_LENGTH, label: 'feedback text' },
  [BREW_QUESTION_POINTER]: { marker: BREW_QUESTION_MARKER, maxLength: BREW_QUESTION.maxLength, label: 'brew question', pattern: BREW_QUESTION.pattern },
  [BREW_MEMORY_REQUEST_POINTER]: { marker: BREW_MEMORY_MARKER, maxLength: BREW_MEMORY.maxLength, label: 'brew memory', pattern: BREW_MEMORY.pattern },
  [COACH_REASON_POINTER]: { marker: COACH_REASON_MARKER, maxLength: COACH_REASON.maxLength, label: 'coach rating reason', pattern: COACH_REASON.pattern },
  ...Object.fromEntries(CURATED_TYPED_TEXT.map(({ schema, maxLength }) => [`${SCHEMAS_PREFIX}${schema}`, { marker: CURATED_MARKER, maxLength, label: 'curated text' }])),
};
export const HEALTH_STATUS_KEYWORD = 'x-health-status';
export const HEALTH_STATUS_VALUES = ['ok'];
/** The one property of the health body. */
export const HEALTH_STATUS_PROPERTY = 'status';
/**
 * Operations without the bearer token. `kind: health` is GET /health. `kind:
 * signed_payload` is POST /apple/notifications (ADR 0046): Apple, not a user,
 * calls it, and the signature is the check. It has a required JSON body that
 * is exactly one property, `property`, whose schema is `bodyProperty`
 * (a string bounded by pattern and maxLength); it answers `codes` and its 200
 * has no body. Nothing else may be unauthenticated.
 */
export const UNAUTHENTICATED_ROUTES = [
  { method: 'get', route: '/health', kind: 'health', schema: 'HealthStatus', codes: ['200', '429'], decision: 'docs/decisions/0007-unauthenticated-health-route.md' },
  {
    method: 'post', route: '/apple/notifications', kind: 'signed_payload', schema: 'AppleNotificationRequest',
    property: 'signedPayload', bodyProperty: 'SignedNotification', codes: ['200', '400', '429'],
    decision: 'docs/decisions/0046-paid-tier-entitlement-and-subscription-design.md',
  },
  // Since 0.48.0 (M12-T5, ADR 0081 point g): the counted redirect. No body in, no body out; the one path parameter is
  // the placement id; the 302 names exactly the headers in `headers` (no Set-Cookie); the target is never a schema.
  {
    method: 'get', route: '/go/{placement_id}', kind: 'redirect', pathParameter: 'placement_id',
    parameter: 'PlacementIdPath', codes: ['302', '404', '429'], headers: ['Cache-Control', 'Location'],
    decision: 'docs/decisions/0081-affiliate-and-roaster-offers.md',
  },
];
const healthRoutes = () => UNAUTHENTICATED_ROUTES.filter((r) => r.kind === 'health');

/**
 * The closed lists that belong to the protocol of the paid tier (ADR 0046),
 * not to the coffee vocabulary: they are never picked in a form and have no
 * versions or labels. An enum may carry `x-api-enum: <name>` instead of
 * `x-vocabulary` and must then equal API_ENUMS[name] (ids and order); every
 * entry must be used by a schema. Ids are lowercase snake_case, stable, never
 * reused. Adding an id is a contract change in this file and in
 * openapi.yaml; removing or renaming one is breaking and needs an ADR.
 */
export const API_ENUM_KEYWORD = 'x-api-enum';
export const API_ENUMS = {
  entitlement_state: ['trial', 'subscribed', 'expired', 'free'],
  subscription_product: ['explore_annual', 'explore_monthly'],
  subscription_source: ['apple_transaction'],
  subscription_environment: ['sandbox', 'production'],
  community_status: ['ok', 'overall_only', 'not_enough_ratings', 'not_available'],
  // The headline numbers of the caller's own shelf beans (M4-T46, ADR 0098): the community statuses plus locked.
  shelf_community_status: ['ok', 'overall_only', 'not_enough_ratings', 'not_available', 'locked'],
  // Whether a phone's bag look worked (ADR 0095 addendum).
  highlight_quality: ['good', 'poor'],
  // How a roaster reached a bean (ADR 0053 points 2 and 6): the operator's
  // confirmed brand link, or the catalogue coffee the bean was created from.
  roaster_link_source: ['operator', 'catalogue'],
  // Whether a scanned product looks like coffee (M2-T111), from Open Food Facts category tags.
  looks_like_coffee: ['yes', 'no', 'unknown'],
  ranking_status: ['ok', 'not_available'],
  // Whether the server holds imported roasters to pick from (ADR 0053 points 7 and 12).
  pick_list_status: ['ok', 'not_available'],
  top_recipes_status: ['ok', 'not_enough_ratings', 'not_available'],
  // The review state of a trusted contributor's submission (ADR 0069 point 5).
  contribution_state: ['pending', 'accepted', 'rejected'],
  // The AI coach (M15-T4, ADR 0078). The topic of an answer (addendum section 6).
  coach_topic: ['preparation', 'process', 'tasting', 'not_coffee'],
  // The coach rating (M22-T25, ADR 0117): where the conversation was and how it was rated.
  // The shops whose product list is read for the offer on a bag (M12-T105, ADR 0127).
  offer_shop: ['roastmarket'],
  coach_surface: ['brew_guide', 'explain', 'shop'],
  coach_rating: ['helpful', 'not_helpful'],
  // Why a coach request got no answer. One code each; none says which global reason applied (addendum section 5).
  coach_error_code: ['not_entitled', 'no_consent', 'busy', 'short_window_limit', 'day_limit', 'allowance_used_up', 'not_available', 'unusable_answer', 'brew_cap_reached'],
  consent_error_code: ['consent_required'],
  // The change ids of contracts/reference/dialin.v1.json; test/coach.test.mjs pins this list to that file.
  dialin_change: ['grind_finer', 'grind_coarser', 'water_hotter', 'water_cooler', 'time_longer', 'time_shorter', 'dose_more', 'dose_less'],
  // Which way a criterion was rated off, the direction ids of dialin.v1.json (pinned the same way).
  dialin_direction: ['too_high', 'too_low'],
};

/**
 * The only string schemas that carry a signed App Store payload (ADR 0046):
 * a compact JWS bounded by an anchored pattern and a maxLength, so not free
 * text. A test pins this list: a new such string is a new decision.
 */
export const SIGNED_STRING_SCHEMAS = ['SignedTransaction', 'SignedNotification'];

/** Every extension keyword a schema may carry. */
export const EXTENSION_KEYWORDS = [...VOCABULARY_KEYWORDS, FREE_TEXT_KEYWORD, FEEDBACK_KEYWORD, HEALTH_STATUS_KEYWORD, API_ENUM_KEYWORD];

/**
 * Lists of the vocabulary that no API schema binds, with the reason. Every
 * other list of the latest published version must be bound by an
 * `x-vocabulary` enum or `x-vocabulary-keys`, so publishing a version with a
 * new list fails until the API carries it.
 */
export const UNBOUND_LISTS = {
  roaster_radii: 'device-local Settings choice for the nearby search (M2-T73); never sent to the API',
  coffee_shop_radii: 'device-local Settings choice for the nearby search (M2-T73); never sent to the API',
};

/**
 * Names that would let a client say who the user is. The user id comes from
 * the token only (CLAUDE.md, invariant 3). A name is normalised to
 * snake_case (camelCase split, `-` and `.` as `_`) and fails if it equals one
 * of IDENTITY_NAMES or contains one of IDENTITY_TOKENS as a whole token, so
 * `cognito_sub` and `ownerId` fail but `subscription` does not.
 */
export const IDENTITY_NAMES = [
  'userid', 'ownerid', 'subject', 'account_id', 'cognito_id', 'apple_id', 'identity_id',
];
export const IDENTITY_TOKENS = ['user', 'users', 'owner', 'owners', 'sub', 'uid'];

/** `ownerId` -> `owner_id`, `userID` -> `user_id`, `cognito-sub` -> `cognito_sub`. */
export function toSnakeCase(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[-.\s]+/g, '_');
}

/** True if the name would let a client name a user. */
export function isIdentityName(name) {
  const snake = toSnakeCase(name);
  if (IDENTITY_NAMES.includes(snake)) return true;
  return snake.split('_').some((token) => IDENTITY_TOKENS.includes(token));
}

/**
 * Keywords a schema may use. Anything else fails, so no keyword can carry an
 * unchecked subschema (prefixItems, contains, if/then/else,
 * dependentSchemas, propertyNames, unevaluated*) or a loose shape
 * (patternProperties, allOf, const, exclusive bounds).
 */
export const SCHEMA_KEYWORDS = [
  '$ref', 'description', 'title', 'default', 'readOnly',
  'type', 'enum', 'pattern', 'format', 'contentMediaType', 'minLength', 'maxLength',
  'minimum', 'maximum', 'multipleOf',
  'properties', 'required', 'additionalProperties', 'dependentRequired',
  'items', 'minItems', 'maxItems', 'uniqueItems',
  'oneOf', 'anyOf', 'not',
  ...EXTENSION_KEYWORDS,
];

/** Parses YAML strictly: duplicate keys and other errors throw. */
export function parseOpenApi(text) {
  return parse(text, { uniqueKeys: true, prettyErrors: true, strict: true });
}

export function loadOpenApi(file = OPENAPI_FILE) {
  return parseOpenApi(readFileSync(file, 'utf8'));
}

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const pointer = (path) => '#/' + path.map((p) => String(p).replaceAll('~', '~0').replaceAll('/', '~1')).join('/');

/** Resolves a local `#/...` reference, or returns undefined. */
export function resolveRef(doc, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  let node = doc;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (!isMap(node) && !Array.isArray(node)) return undefined;
    if (!Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node;
}

/**
 * Every schema root in the document: each entry of components.schemas and
 * every `schema` property anywhere else (parameters, request bodies,
 * responses, headers). `inOperationResponse` is true only for the body of a
 * response of an operation under `paths`
 * (`paths.<route>.<method>.responses.<code>.content.<type>.schema`): not
 * `components.responses`, not a callback (whose responses come from the
 * client), not a webhook. `mediaType` is set when the root sits in a
 * `content` map.
 */
export function schemaRoots(doc) {
  const roots = [];
  for (const [name, schema] of Object.entries(doc?.components?.schemas ?? {})) {
    roots.push({ schema, path: ['components', 'schemas', name] });
  }
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => walk(child, [...path, index]));
      return;
    }
    if (!isMap(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if (path.length === 2 && path[0] === 'components' && path[1] === 'schemas') continue;
      if (key === 'schema') {
        const mediaType = path.length >= 2 && path[path.length - 2] === 'content' ? path[path.length - 1] : undefined;
        const full = [...path, key];
        const inOperationResponse =
          full.length === 8 && full[0] === 'paths' && HTTP_METHODS.includes(full[2]) && full[3] === 'responses' && full[5] === 'content';
        roots.push({ schema: child, path: full, mediaType, inOperationResponse });
        continue;
      }
      walk(child, [...path, key]);
    }
  };
  walk(doc, []);
  return roots;
}

/**
 * Calls `visit(schema, path, context)` for every schema node: the roots and
 * everything nested in properties, items, oneOf, anyOf and not. A `$ref` is
 * followed (once per target) so referenced schemas are visited even if they
 * are not in components.schemas. `context.inNot` is true below `not`, where a
 * schema is a constraint rather than a shape.
 */
export function forEachSchema(doc, visit) {
  const seenRefs = new Set();
  const walk = (schema, path, context) => {
    visit(schema, path, context);
    if (!isMap(schema)) return;
    if (typeof schema.$ref === 'string' && !seenRefs.has(schema.$ref)) {
      seenRefs.add(schema.$ref);
      const target = resolveRef(doc, schema.$ref);
      if (target !== undefined) walk(target, [schema.$ref], { ...context, mediaType: undefined, inOperationResponse: false, inNot: false });
    }
    if (isMap(schema.properties)) {
      for (const [name, child] of Object.entries(schema.properties)) walk(child, [...path, 'properties', name], { ...context, mediaType: undefined, inOperationResponse: false });
    }
    if (schema.items !== undefined) walk(schema.items, [...path, 'items'], { ...context, mediaType: undefined, inOperationResponse: false });
    for (const key of ['oneOf', 'anyOf', 'allOf']) {
      if (Array.isArray(schema[key])) schema[key].forEach((child, i) => walk(child, [...path, key, i], { ...context, mediaType: undefined, inOperationResponse: false }));
    }
    if (schema.not !== undefined) walk(schema.not, [...path, 'not'], { ...context, mediaType: undefined, inOperationResponse: false, inNot: true });
  };
  for (const root of schemaRoots(doc)) {
    // Roots in components.schemas are walked under their $ref name, so a
    // reference to them is not walked a second time.
    const isComponent = root.path[0] === 'components' && root.path[1] === 'schemas' && root.path.length === 3;
    if (isComponent) {
      const ref = SCHEMAS_PREFIX + root.path[2];
      if (seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      walk(root.schema, [ref], { inNot: false });
    } else {
      walk(root.schema, root.path, { inNot: false, mediaType: root.mediaType, inOperationResponse: root.inOperationResponse });
    }
  }
}

const isAnchored = (pattern) => pattern.startsWith('^') && pattern.endsWith('$') && !pattern.endsWith('\\$');
const WIDE_ESCAPES = ['S', 's', 'W', 'w', 'D', 'P', 'p'];

/**
 * Problems with a string pattern beyond anchoring. A pattern must name its
 * characters and its length: no `.`, no wide escape (`\S`, `\s`, `\w`,
 * `\W`, `\D`, `\p{...}`, `\P{...}`), no negated class `[^...]`, and no
 * unbounded quantifier (`*`, `+`, `{n,}`). It must also compile.
 */
export function patternProblems(pattern) {
  const problems = [];
  try {
    new RegExp(pattern, 'u');
  } catch {
    return [`pattern ${pattern} is not a valid regular expression`];
  }
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '\\') {
      const next = pattern[i + 1];
      if (WIDE_ESCAPES.includes(next)) problems.push(`pattern ${pattern} uses the wide class \\${next}`);
      i += 1;
      continue;
    }
    if (inClass) {
      if (char === ']') inClass = false;
      continue;
    }
    if (char === '[') {
      inClass = true;
      if (pattern[i + 1] === '^') problems.push(`pattern ${pattern} uses a negated class [^...]`);
      continue;
    }
    if (char === '.') problems.push(`pattern ${pattern} uses the wide class .`);
    if (char === '*' || char === '+') problems.push(`pattern ${pattern} has the unbounded quantifier ${char}`);
    if (char === '{' && /^\{\d+,\}/.test(pattern.slice(i))) problems.push(`pattern ${pattern} has an unbounded quantifier {n,}`);
  }
  return problems;
}

/**
 * The no-free-text lint. Fails on:
 * - a string without `enum`, an anchored `pattern` or a `format` of date or
 *   date-time. Exceptions: a CSV or JPEG response body whose
 *   `contentMediaType` is its media type, and response-only free text marked `x-free-text-from` with
 *   `readOnly: true` and a bounded `maxLength` (findRequestFreeText proves no
 *   request reaches it);
 * - `x-free-text-from` on anything but a string, and `readOnly` without it;
 * - a number or integer without numeric `minimum` and `maximum`, or with a
 *   `multipleOf` that is not exact in binary floating point (0.1 is not,
 *   0.5 is; send such values as scaled integers);
 * - an object without `additionalProperties: false`, or with `required`
 *   names it does not define;
 * - an array without `items` or `maxItems`;
 * - a schema without a single `type` (unless it is a `$ref` or `oneOf` /
 *   `anyOf`), `allOf` (it defeats additionalProperties: false), a `$ref`
 *   that does not resolve or is not local, `patternProperties`, and a `not`
 *   that is anything but `{ required: [...] }`;
 * - any keyword not in SCHEMA_KEYWORDS;
 * - a pattern that is wide or unbounded (see patternProblems).
 */
export function lintSchemas(doc, typedText = TYPED_TEXT_FIELDS, freeTextSources = FREE_TEXT_SOURCES) {
  const problems = [];
  const add = (path, message) => problems.push(`${pointerOf(path)}: ${message}`);

  forEachSchema(doc, (schema, path, context) => {
    if (!isMap(schema)) {
      add(path, 'schema is not an object');
      return;
    }
    if (context.inNot) {
      const at = pointerOf(path);
      const pinned = Object.entries(PINNED_CONDITIONS).find(([where]) => at === where || at.startsWith(`${where}/`));
      if (pinned !== undefined) {
        const [where, condition] = pinned;
        if (at === where && JSON.stringify(schema) !== JSON.stringify(condition)) add(path, `not must be exactly ${JSON.stringify(condition)}`);
        return;
      }
      const keys = Object.keys(schema);
      const isRequired = keys.length === 1 && keys[0] === 'required' && Array.isArray(schema.required);
      // Several exclusive pairs on one object (ContributionInput, 0.23.0): not: { anyOf: [{ required }, ...] }.
      // Each anyOf entry is visited on its own (inNot), so it must itself be { required: [...] }.
      const isAnyOfRequired = keys.length === 1 && keys[0] === 'anyOf' && Array.isArray(schema.anyOf) && schema.anyOf.length >= 2
        && path[path.length - 1] === 'not';
      if (!isRequired && !isAnyOfRequired) {
        add(path, 'not may only hold { required: [...] } or { anyOf: [{ required: [...] }, ...] }');
      }
      return;
    }
    for (const key of Object.keys(schema)) {
      if (key === 'allOf') add(path, 'allOf is not allowed (it defeats additionalProperties: false); nest objects instead');
      else if (key === 'const') {
        // Since 0.50.0 (M12-T30): the one constant is a boolean that is always true (EditorialList.editorial).
        if (schema.type !== 'boolean' || schema.const !== true) add(path, 'const is allowed only as `type: boolean, const: true`');
      } else if (!SCHEMA_KEYWORDS.includes(key)) add(path, `keyword ${key} is not allowed`);
    }
    if ('$ref' in schema) {
      if (typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/')) add(path, `$ref ${JSON.stringify(schema.$ref)} is not local`);
      else if (resolveRef(doc, schema.$ref) === undefined) add(path, `$ref ${schema.$ref} does not resolve`);
      const extra = Object.keys(schema).filter((k) => !['$ref', 'description'].includes(k));
      if (extra.length > 0) add(path, `$ref has sibling keywords ${extra.join(', ')}`);
      return;
    }
    if (FREE_TEXT_KEYWORD in schema && schema.type !== 'string') add(path, `${FREE_TEXT_KEYWORD} is only allowed on a string`);
    if (FEEDBACK_KEYWORD in schema && schema.type !== 'string') add(path, `${FEEDBACK_KEYWORD} is only allowed on a string`);
    if ('readOnly' in schema && !(FREE_TEXT_KEYWORD in schema)) add(path, `readOnly is only used on response-only free text (${FREE_TEXT_KEYWORD})`);
    const composed = Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf);
    if (schema.type === undefined) {
      if (!composed) add(path, 'schema has no type');
      return;
    }
    if (typeof schema.type !== 'string' || !SCHEMA_TYPES.includes(schema.type)) {
      add(path, `type must be one of ${SCHEMA_TYPES.join(', ')}, got ${JSON.stringify(schema.type)}`);
      return;
    }

    switch (schema.type) {
      case 'string': {
        const hasEnum = Array.isArray(schema.enum) && schema.enum.length > 0;
        if ('enum' in schema && !(hasEnum && schema.enum.every((v) => typeof v === 'string'))) {
          add(path, 'enum must be a non-empty list of strings');
        }
        const hasPattern = typeof schema.pattern === 'string';
        // The one typed field with a pattern of its own (the brew question): the pattern must be exactly the pinned one,
        // which names the characters it refuses and so uses a negated class and an unbounded quantifier.
        const ownPattern = FEEDBACK_KEYWORD in schema && Object.hasOwn(typedText, pointerOf(path)) ? typedText[pointerOf(path)].pattern : undefined;
        if (hasPattern && !isAnchored(schema.pattern)) add(path, `pattern ${schema.pattern} is not anchored with ^ and $`);
        const pinnedMemory = pointerOf(path) === BREW_MEMORY_RESPONSE_POINTER && schema.pattern === BREW_MEMORY.pattern;
        if (hasPattern && ownPattern === undefined && !pinnedMemory) for (const problem of patternProblems(schema.pattern)) add(path, problem);
        if (hasPattern && ownPattern !== undefined) {
          try {
            new RegExp(schema.pattern, 'u');
          } catch {
            add(path, `pattern ${schema.pattern} is not a valid regular expression`);
          }
        }
        const hasFormat = typeof schema.format === 'string';
        if (hasFormat && !STRING_FORMATS.includes(schema.format)) {
          add(path, `format ${schema.format} is not one of ${STRING_FORMATS.join(', ')}`);
        }
        // Only the direct body of an operation's response: a raw body anywhere a
        // client sends data (request bodies, components.requestBodies,
        // callbacks, webhooks) would be an unconstrained string.
        const isRawBody = context.inOperationResponse === true &&
          RAW_RESPONSE_MEDIA_TYPES.includes(context.mediaType) && schema.contentMediaType === context.mediaType;
        const isFreeText = FREE_TEXT_KEYWORD in schema;
        if (isFreeText) {
          const source = schema[FREE_TEXT_KEYWORD];
          if (!freeTextSources.includes(source)) {
            add(path, `${FREE_TEXT_KEYWORD} ${JSON.stringify(source)} is not one of ${freeTextSources.join(', ')}`);
          }
          // A coupon code (the operator's or Awin's) is the one response-only text with a pattern: exactly the pinned one.
          const operatorField = markedTextField(source, pointerOf(path));
          const ownOperatorPattern = operatorField?.pattern !== undefined && schema.pattern === operatorField.pattern;
          const sealedMemory = source === BREW_MEMORY_SOURCE && pointerOf(path) === BREW_MEMORY_RESPONSE_POINTER;
          const ownSealedPattern = sealedMemory && schema.pattern === BREW_MEMORY.pattern;
          if (hasEnum || (hasPattern && !ownOperatorPattern && !ownSealedPattern) || hasFormat || 'contentMediaType' in schema) {
            add(path, `${FREE_TEXT_KEYWORD} is only for a string without enum, pattern, format or contentMediaType`);
          }
          const longest = operatorField !== undefined ? operatorField.maxLength
            : sealedMemory ? BREW_MEMORY.maxLength
            : pointerOf(path) === LONG_FREE_TEXT_POINTER ? LONG_FREE_TEXT.maxLength
            : pointerOf(path) === COACH_TEXT_POINTER && source === 'model_generated' ? COACH_TEXT_MAX_LENGTH : FREE_TEXT_MAX_LENGTH;
          if (!Number.isInteger(schema.maxLength) || schema.maxLength < 1 || schema.maxLength > longest) {
            add(path, `free text needs a maxLength from 1 to ${longest}`);
          }
          if ('minLength' in schema && (!Number.isInteger(schema.minLength) || schema.minLength < 0 || schema.minLength > schema.maxLength)) {
            add(path, 'free text minLength must be an integer from 0 to maxLength');
          }
          if (schema.readOnly !== true) add(path, 'free text needs readOnly: true (it is response-only)');
        }
        // Only the fields of `typedText` accept the marker; on any other string it is an extra defect, and the string is free text.
        const typed = FEEDBACK_KEYWORD in schema && Object.hasOwn(typedText, pointerOf(path)) ? typedText[pointerOf(path)] : undefined;
        if (FEEDBACK_KEYWORD in schema && !typed) add(path, `${FEEDBACK_KEYWORD} is only allowed on ${Object.keys(typedText).join(', ')}`);
        if (typed) {
          if (schema[FEEDBACK_KEYWORD] !== typed.marker) add(path, `${FEEDBACK_KEYWORD} must be ${typed.marker}`);
          if (hasEnum || (hasPattern && ownPattern === undefined) || hasFormat || isFreeText || 'contentMediaType' in schema) {
            add(path, `${FEEDBACK_KEYWORD} is only for a string without enum, pattern, format, contentMediaType or ${FREE_TEXT_KEYWORD}`);
          }
          if (ownPattern !== undefined && schema.pattern !== ownPattern) add(path, `${typed.label} needs exactly the pattern ${ownPattern}`);
          if (schema.maxLength !== typed.maxLength) add(path, `${typed.label} needs maxLength ${typed.maxLength}`);
          if ('minLength' in schema && (!Number.isInteger(schema.minLength) || schema.minLength < 0 || schema.minLength > schema.maxLength)) {
            add(path, `${typed.label} minLength must be an integer from 0 to maxLength`);
          }
        }
        if (!hasEnum && !hasPattern && !hasFormat && !isRawBody && !isFreeText && !typed) add(path, 'string without enum, pattern or format');
        break;
      }
      case 'number':
      case 'integer': {
        for (const bound of ['minimum', 'maximum']) {
          if (typeof schema[bound] !== 'number' || !Number.isFinite(schema[bound])) add(path, `${schema.type} without ${bound}`);
        }
        if (typeof schema.minimum === 'number' && typeof schema.maximum === 'number' && schema.minimum > schema.maximum) {
          add(path, 'minimum is above maximum');
        }
        if ('multipleOf' in schema && !isExactStep(schema.multipleOf)) {
          add(path, `multipleOf ${schema.multipleOf} is not exact in binary floating point; use a scaled integer`);
        }
        break;
      }
      case 'object': {
        if (schema.additionalProperties !== false) add(path, 'object without additionalProperties: false');
        const properties = isMap(schema.properties) ? schema.properties : {};
        if ('properties' in schema && !isMap(schema.properties)) add(path, 'properties is not an object');
        for (const name of Array.isArray(schema.required) ? schema.required : []) {
          if (!Object.hasOwn(properties, name)) add(path, `required property ${name} is not defined`);
        }
        for (const [name, deps] of Object.entries(isMap(schema.dependentRequired) ? schema.dependentRequired : {})) {
          for (const dep of [name, ...(Array.isArray(deps) ? deps : [])]) {
            if (!Object.hasOwn(properties, dep)) add(path, `dependentRequired names undefined property ${dep}`);
          }
        }
        break;
      }
      case 'array': {
        if (schema.items === undefined) add(path, 'array without items');
        if (typeof schema.maxItems !== 'number') add(path, 'array without maxItems');
        break;
      }
      default:
        break;
    }
  });
  return problems;
}

/**
 * Response-only free text must stay response-only. Walks everything a client
 * sends (every request body and parameter of every operation and webhook,
 * their callbacks, and components.requestBodies and components.parameters
 * even when unused), follows every `$ref` to its target, and reports each
 * schema with `x-free-text-from` it reaches. The walk visits every nested
 * value, not only the keywords the lint allows, so no keyword can hide one.
 * It also reports every response-only field of `responseOnly` (by property
 * name, parameter name or `$ref` to its schema) that a request reaches.
 */
export function findRequestFreeText(doc, responseOnly = RESPONSE_ONLY_FIELDS) {
  const problems = new Set();
  const walkFrom = (start, path, label) => {
    const seen = new Set();
    const walk = (node, where) => {
      if (Array.isArray(node)) {
        node.forEach((child, i) => walk(child, [...where, i]));
        return;
      }
      if (!isMap(node)) return;
      if (FREE_TEXT_KEYWORD in node) {
        problems.add(`${pointerOf(where)}: free text from ${node[FREE_TEXT_KEYWORD]} is reachable from ${label}; it is allowed in responses only`);
      }
      if (isMap(node.properties)) {
        for (const name of Object.keys(node.properties)) {
          if (Object.hasOwn(responseOnly, toSnakeCase(name))) {
            problems.add(`${pointerOf([...where, 'properties', name])}: the response-only field ${name} is reachable from ${label}; requests carry only ids`);
          }
        }
      }
      if (typeof node.name === 'string' && typeof node.in === 'string' && Object.hasOwn(responseOnly, toSnakeCase(node.name))) {
        problems.add(`${pointerOf(where)}: the response-only parameter ${node.name} is reachable from ${label}; requests carry only ids`);
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref' && typeof child === 'string') {
          const reached = Object.values(responseOnly).find((schema) => child === SCHEMAS_PREFIX + schema);
          if (reached) problems.add(`${pointerOf(where)}: the response-only schema ${reached} is reachable from ${label}; requests carry only ids`);
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target, [child]);
          continue;
        }
        walk(child, [...where, key]);
      }
    };
    walk(start, path);
  };

  for (const top of ['paths', 'webhooks']) {
    for (const [route, item] of Object.entries(isMap(doc?.[top]) ? doc[top] : {})) {
      if (!isMap(item)) continue;
      if (item.parameters !== undefined) walkFrom(item.parameters, [top, route, 'parameters'], `${route} parameters`);
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!isMap(op)) continue;
        const where = `${method.toUpperCase()} ${route}`;
        for (const key of ['requestBody', 'parameters', 'callbacks']) {
          const label = key === 'requestBody' ? `the ${where} request body` : `${where} ${key}`;
          if (op[key] !== undefined) walkFrom(op[key], [top, route, method, key], label);
        }
      }
    }
  }
  for (const kind of ['requestBodies', 'parameters', 'callbacks']) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      walkFrom(value, ['components', kind, name], `components.${kind}.${name}`);
    }
  }
  return [...problems];
}

/** The routes of the pick flow and the bean create it ends in (M7-T20, ADR 0053 point 7). */
export const PICK_FLOW_ROUTES = [
  { method: 'get', route: '/roaster_countries' },
  { method: 'get', route: '/roasters' },
  { method: 'get', route: '/roasters/{roaster_id}/coffees' },
  { method: 'get', route: '/catalogue_coffees/{catalogue_coffee_id}' },
  { method: 'get', route: '/catalogue_daily' },  // since 0.27.0 (M7-T99, ADR 0073): no request field at all
  { method: 'post', route: '/beans' },
];

/**
 * Since 0.41.0 (ADR 0101) the one other string a pick-flow request may carry: the
 * `Idempotency-Key` header of POST /beans, a UUID the app makes. Allowed only as exactly this
 * header parameter of exactly this operation, with exactly this shape; anywhere else it fails.
 */
export const PICK_FLOW_IDEMPOTENCY = {
  method: 'post',
  route: '/beans',
  header: 'Idempotency-Key',
  ref: SCHEMAS_PREFIX + 'IdempotencyKey',
  pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
};

/**
 * The only string components besides vocabulary enums that a request of those
 * routes may use, each with the shape it must keep: a server id, a barcode, an
 * ISO date and the paging cursor (opaque, and refused unless the server signed it).
 */
export const PICK_FLOW_REQUEST_SCHEMAS = {
  Id: { pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' },
  Barcode: { pattern: '^[0-9]{12,13}$' },
  Cursor: { pattern: '^[A-Za-z0-9_-]{1,512}$' },
  CalendarDate: { format: 'date' },
};

/**
 * Requests of the pick-flow routes take ids only. Fails if a parameter or the
 * body of one of PICK_FLOW_ROUTES holds a string that is not a `$ref` to one
 * of PICK_FLOW_REQUEST_SCHEMAS, a vocabulary id (`x-vocabulary` with `enum`)
 * or an inline `format: date`. So a country code or any other pattern string
 * fails. Also fails if a route is missing or a named component changed shape.
 */
export function checkPickFlowRequests(doc) {
  const problems = [];
  for (const [name, expected] of Object.entries(PICK_FLOW_REQUEST_SCHEMAS)) {
    const schema = doc?.components?.schemas?.[name];
    if (schema?.type !== 'string' || Object.entries(expected).some(([key, value]) => schema[key] !== value)) {
      problems.push(`components.schemas.${name} must keep its shape ${JSON.stringify(expected)} (pick-flow requests rely on it)`);
    }
  }
  const allowedRefs = new Set(Object.keys(PICK_FLOW_REQUEST_SCHEMAS).map((name) => SCHEMAS_PREFIX + name));

  const walk = (schema, where, label, open) => {
    if (!isMap(schema)) return;
    if (typeof schema.$ref === 'string') {
      if (allowedRefs.has(schema.$ref) || open.has(schema.$ref)) return;
      const target = resolveRef(doc, schema.$ref);
      walk(target, [schema.$ref], label, new Set([...open, schema.$ref]));
      return;
    }
    const isString = schema.type === 'string' || 'pattern' in schema || 'enum' in schema;
    const isVocabulary = typeof schema['x-vocabulary'] === 'string' && Array.isArray(schema.enum);
    if (isString && !isVocabulary && schema.format !== 'date') {
      problems.push(`${pointerOf(where)}: ${label} takes a string that is not an Id, a vocabulary id, a barcode or a date`);
    }
    for (const [name, child] of Object.entries(isMap(schema.properties) ? schema.properties : {})) walk(child, [...where, 'properties', name], label, open);
    if (schema.items !== undefined) walk(schema.items, [...where, 'items'], label, open);
    if (isMap(schema.additionalProperties)) walk(schema.additionalProperties, [...where, 'additionalProperties'], label, open);
    for (const key of ['oneOf', 'anyOf', 'allOf']) {
      if (Array.isArray(schema[key])) schema[key].forEach((child, i) => walk(child, [...where, key, i], label, open));
    }
  };
  const deref = (node) => (isMap(node) && typeof node.$ref === 'string' ? resolveRef(doc, node.$ref) : node);

  for (const { method, route } of PICK_FLOW_ROUTES) {
    const label = `${method.toUpperCase()} ${route}`;
    const item = doc?.paths?.[route];
    const op = item?.[method];
    if (!isMap(op)) {
      problems.push(`${label}: missing`);
      continue;
    }
    for (const raw of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
      const param = deref(raw);
      const key = PICK_FLOW_IDEMPOTENCY;
      if (param?.in === 'header' && param?.name === key.header && method === key.method && route === key.route && param?.schema?.$ref === key.ref) {
        const keySchema = doc?.components?.schemas?.IdempotencyKey;
        if (keySchema?.type !== 'string' || keySchema.pattern !== key.pattern) problems.push(`components.schemas.IdempotencyKey must keep its shape (the ${key.header} header of ${label})`);
        continue;
      }
      if (!isMap(param?.schema)) problems.push(`${label}: the parameter ${param?.name} needs a schema`);
      else walk(param.schema, ['paths', route, method, 'parameters', param.name], label, new Set());
    }
    for (const [mediaType, media] of Object.entries(deref(op.requestBody)?.content ?? {})) {
      walk(media?.schema, ['paths', route, method, 'requestBody', 'content', mediaType, 'schema'], label, new Set());
    }
  }
  return problems;
}

/**
 * The answers of the direct lookup (M7-T72, ADR 0067): "CoffeeDB could not be
 * asked" and "the caller's own limit" are two different shared responses.
 */
export const PICK_FLOW_RESPONSES = { '429': 'CatalogueTooManyRequests', '503': 'CoffeeDbUnavailable' };

/**
 * Every operation of PICK_FLOW_ROUTES answers 429 and 503 with exactly a
 * `$ref` to PICK_FLOW_RESPONSES; no other operation uses those responses;
 * both exist and have no body. So 503 stays "CoffeeDB could not be asked" on
 * the routes that ask it, and nowhere else.
 */
export function checkPickFlowResponses(doc) {
  const problems = [];
  const prefix = '#/components/responses/';
  for (const name of Object.values(PICK_FLOW_RESPONSES)) {
    const response = doc?.components?.responses?.[name];
    if (!isMap(response)) problems.push(`components.responses.${name} is missing`);
    else if (response.content !== undefined || (response.headers !== undefined && Object.keys(response.headers).some((h) => h !== 'Retry-After'))) problems.push(`components.responses.${name} has no body and no headers but Retry-After (0.41.0)`);
  }
  const pick = new Set(PICK_FLOW_ROUTES.map(({ method, route }) => `${method} ${route}`));
  const ours = new Set(Object.values(PICK_FLOW_RESPONSES).map((name) => prefix + name));
  for (const [route, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    for (const method of HTTP_METHODS) {
      const op = item?.[method];
      if (!isMap(op)) continue;
      const label = `${method.toUpperCase()} ${route}`;
      const responses = isMap(op.responses) ? op.responses : {};
      if (pick.has(`${method} ${route}`)) {
        for (const [code, name] of Object.entries(PICK_FLOW_RESPONSES)) {
          const r = responses[code];
          if (!isMap(r) || r.$ref !== prefix + name || Object.keys(r).length !== 1) {
            problems.push(`${label}: ${code} must be exactly a $ref to ${prefix}${name}`);
          }
        }
      } else {
        for (const [code, r] of Object.entries(responses)) {
          if (isMap(r) && ours.has(r.$ref)) problems.push(`${label}: ${code} uses ${r.$ref}, which only the pick-flow routes answer`);
        }
      }
    }
  }
  return problems;
}

/**
 * Each RESPONSE_ONLY_FIELDS property is exactly a `$ref` to its schema
 * (a `description` aside), wherever it is defined, so the request check of
 * findRequestFreeText sees every use. The schema itself must exist.
 */
export function checkResponseOnlyFields(doc, responseOnly = RESPONSE_ONLY_FIELDS) {
  const problems = [];
  for (const [field, schema] of Object.entries(responseOnly)) {
    if (!isMap(doc?.components?.schemas?.[schema])) problems.push(`the response-only schema ${schema} of ${field} is missing`);
  }
  forEachSchema(doc, (schema, path) => {
    if (!isMap(schema?.properties)) return;
    for (const [name, child] of Object.entries(schema.properties)) {
      if (!Object.hasOwn(responseOnly, toSnakeCase(name))) continue;
      const target = responseOnly[toSnakeCase(name)];
      const extra = isMap(child) ? Object.keys(child).filter((k) => !['$ref', 'description'].includes(k)) : [];
      if (!isMap(child) || child.$ref !== SCHEMAS_PREFIX + target || extra.length > 0) {
        problems.push(`${pointerOf([...path, 'properties', name])}: ${name} must be exactly a $ref to ${SCHEMAS_PREFIX}${target} (response only)`);
      }
    }
  });
  return problems;
}

/** The `x-free-text` markers that are not the feedback message's. */
const OTHER_TYPED_MARKERS = [CURATED_MARKER, BREW_QUESTION_MARKER, BREW_MEMORY_MARKER, COACH_REASON_MARKER];

/**
 * The request-only free text of the feedback message. Fails if
 * - the marker `x-free-text` sits anywhere but FEEDBACK_FIELD, or nowhere
 *   (a second field carrying it, or the field losing it);
 * - a response (any status of any operation, components.responses,
 *   callbacks; the CSV export is one) reaches a marked field through any
 *   number of `$ref`s, so no route returns a message;
 * - a request body, parameter or callback of any operation but POST /feedback
 *   (or components.requestBodies, components.parameters) reaches it;
 * - a schema the CSV export flattens (CSV_EXPORT.itemTypes) reaches it;
 * - POST /feedback is missing, does not take FEEDBACK_FIELD.schema as its JSON
 *   body, or has a response with a body.
 */
export function checkFeedbackText(doc) {
  const problems = [];
  const field = FEEDBACK_FIELD;
  const expected = `components/schemas/${field.schema}/properties/${field.property}`;
  // The user's own export is the one response that may carry the marker: on the media type object
  // of GET /export 200 text/csv, naming one column (checkCsvExport pins which).
  const exportMarkerAt = ['paths', CSV_EXPORT.route, CSV_EXPORT.method, 'responses', CSV_EXPORT.code, 'content', CSV_MEDIA_TYPE].join('/');
  const exportMedia = doc?.paths?.[CSV_EXPORT.route]?.[CSV_EXPORT.method]?.responses?.[CSV_EXPORT.code]?.content?.[CSV_MEDIA_TYPE];

  // Where the marker sits, in the raw document.
  const marked = [];
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      for (const [key, child] of Object.entries(node)) {
        // The curated marker is checkCuratedText's, the brew markers checkBrewQuestion's and checkBrewMemory's; every other value counts here.
        if (key === FEEDBACK_KEYWORD && !OTHER_TYPED_MARKERS.includes(child)) marked.push(path.join('/'));
        scan(child, [...path, key]);
      }
    }
  };
  scan(doc, []);
  if (!marked.includes(expected)) problems.push(`${FEEDBACK_KEYWORD}: ${expected} does not carry the marker`);
  if (!marked.includes(exportMarkerAt)) problems.push(`${FEEDBACK_KEYWORD}: ${exportMarkerAt} does not carry the marker`);
  for (const where of marked) {
    if (where !== expected && where !== exportMarkerAt) problems.push(`${where}: ${FEEDBACK_KEYWORD} is allowed only on ${expected} and on ${exportMarkerAt}`);
  }
  if (isMap(exportMedia) && exportMedia[FEEDBACK_KEYWORD] !== FEEDBACK_MARKER) problems.push(`${exportMarkerAt}: ${FEEDBACK_KEYWORD} must be ${FEEDBACK_MARKER}`);

  // What a start node reaches, through $ref.
  // `exempt` is true only for the responses of GET /export itself: its marked media type object is the
  // one node a response may carry. From any other start (another route, a $ref into #/paths/...) it counts.
  const reaches = (start, exempt = false) => {
    const seen = new Set();
    let found = false;
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!isMap(node)) return;
      // The export's media type object is the one marked place a response may reach.
      if (FEEDBACK_KEYWORD in node && !OTHER_TYPED_MARKERS.includes(node[FEEDBACK_KEYWORD]) && !(exempt && node === exportMedia)) found = true;
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref' && typeof child === 'string') {
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
          continue;
        }
        walk(child);
      }
    };
    walk(start);
    return found;
  };

  const feedbackOperation = doc?.paths?.[field.route]?.[field.method];
  if (!isMap(feedbackOperation)) problems.push(`${field.method.toUpperCase()} ${field.route} is missing`);
  else {
    const body = feedbackOperation.requestBody?.content?.[JSON_MEDIA_TYPE]?.schema;
    if (body?.$ref !== `${SCHEMAS_PREFIX}${field.schema}`) {
      problems.push(`${field.method.toUpperCase()} ${field.route}: the request body must be ${field.schema}`);
    }
    for (const [status, response] of Object.entries(isMap(feedbackOperation.responses) ? feedbackOperation.responses : {})) {
      const target = isMap(response) && typeof response.$ref === 'string' ? resolveRef(doc, response.$ref) : response;
      if (isMap(target) && target.content !== undefined) problems.push(`${field.method.toUpperCase()} ${field.route} ${status}: a feedback response has no body`);
    }
  }

  for (const [route, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    if (!isMap(item)) continue;
    if (item.parameters !== undefined && reaches(item.parameters)) problems.push(`${route} parameters: reach the feedback text; it is only in the POST ${field.route} request body`);
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isMap(op)) continue;
      const where = `${method.toUpperCase()} ${route}`;
      const isExportOperation = route === CSV_EXPORT.route && method === CSV_EXPORT.method;
      if (op.responses !== undefined && reaches(op.responses, isExportOperation)) problems.push(`${where}: a response reaches the feedback text; no route returns a message`);
      if (op.callbacks !== undefined && reaches(op.callbacks)) problems.push(`${where}: callbacks reach the feedback text`);
      if (op.parameters !== undefined && reaches(op.parameters)) problems.push(`${where}: parameters reach the feedback text`);
      const isFeedbackRoute = route === field.route && method === field.method;
      if (!isFeedbackRoute && op.requestBody !== undefined && reaches(op.requestBody)) {
        problems.push(`${where}: the request body reaches the feedback text; only POST ${field.route} takes it`);
      }
    }
  }
  for (const [kind, label] of [['responses', 'a response'], ['requestBodies', 'a request body'], ['parameters', 'a parameter'], ['callbacks', 'a callback']]) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      if (reaches(value)) problems.push(`components.${kind}.${name}: ${label} reaches the feedback text`);
    }
  }
  for (const [route, item] of Object.entries(isMap(doc?.webhooks) ? doc.webhooks : {})) {
    if (reaches(item)) problems.push(`webhooks.${route}: reaches the feedback text`);
  }
  // The export flattens these schemas by name (x-csv-columns), not by $ref, so they are checked on their own.
  for (const [itemType, { schema }] of Object.entries(CSV_EXPORT.itemTypes)) {
    if (schema !== undefined && reaches({ $ref: `${SCHEMAS_PREFIX}${schema}` })) {
      problems.push(`the export schema ${schema} (${itemType}) reaches the feedback text; the CSV export of other data never holds it`);
    }
  }
  return problems;
}

/**
 * The typed brew question (ADR 0109, the tenth free-text exception, since 0.47.0). Fails if
 * - `x-free-text: brew_question` sits anywhere but on BREW_QUESTION's field, or the field loses it;
 * - the field is not a string with minLength 1, BREW_QUESTION.maxLength and exactly BREW_QUESTION.pattern, or
 *   carries enum, format, readOnly, contentMediaType or `x-free-text-from`, or is not required;
 * - any response (every status, components.responses, webhooks), parameter, callback or schema the CSV export
 *   flattens reaches it: the question is never returned or exported;
 * - any request body but the JSON body of POST /coach/brew_steps reaches it, or that route takes another body.
 */
export function checkBrewQuestion(doc) {
  const problems = [];
  const { schema: holder, property, maxLength, route, method } = BREW_QUESTION;
  const expected = `components/schemas/${holder}/properties/${property}`;

  const marked = [];
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      for (const [key, child] of Object.entries(node)) {
        if (key === FEEDBACK_KEYWORD && child === BREW_QUESTION_MARKER) marked.push(path.join('/'));
        scan(child, [...path, key]);
      }
    }
  };
  scan(doc, []);
  if (!marked.includes(expected)) problems.push(`${expected}: must carry ${FEEDBACK_KEYWORD}: ${BREW_QUESTION_MARKER}`);
  for (const where of marked) {
    if (where !== expected) problems.push(`${where}: ${FEEDBACK_KEYWORD}: ${BREW_QUESTION_MARKER} is allowed only on ${expected}`);
  }

  const node = doc?.components?.schemas?.[holder]?.properties?.[property];
  if (!isMap(node)) problems.push(`${expected}: missing (the typed brew question of ADR 0109)`);
  else {
    if (node.type !== 'string') problems.push(`${expected}: the brew question is a string`);
    if (node.minLength !== 1) problems.push(`${expected}: the brew question needs minLength 1`);
    if (node.maxLength !== maxLength) problems.push(`${expected}: the brew question needs maxLength ${maxLength}`);
    if (node.pattern !== BREW_QUESTION.pattern) problems.push(`${expected}: the brew question needs exactly the pattern ${BREW_QUESTION.pattern}`);
    for (const key of ['enum', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in node) problems.push(`${expected}: the brew question takes no ${key} (it is request-only typed text)`);
    }
  }
  if (!(doc?.components?.schemas?.[holder]?.required ?? []).includes(property)) problems.push(`components/schemas/${holder}: ${property} must stay required`);

  const reaches = (start) => {
    const seen = new Set();
    let found = false;
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!isMap(value)) return;
      if (value[FEEDBACK_KEYWORD] === BREW_QUESTION_MARKER) found = true;
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') {
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
          continue;
        }
        walk(child);
      }
    };
    walk(start);
    return found;
  };

  const operation = doc?.paths?.[route]?.[method];
  if (!isMap(operation)) problems.push(`${method.toUpperCase()} ${route} is missing`);
  else if (operation.requestBody?.content?.[JSON_MEDIA_TYPE]?.schema?.$ref !== `${SCHEMAS_PREFIX}${holder}`) {
    problems.push(`${method.toUpperCase()} ${route}: the request body must be ${holder}`);
  }
  for (const [path, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    if (!isMap(item)) continue;
    if (item.parameters !== undefined && reaches(item.parameters)) problems.push(`${path} parameters: reach the brew question`);
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!isMap(op)) continue;
      const where = `${m.toUpperCase()} ${path}`;
      if (op.responses !== undefined && reaches(op.responses)) problems.push(`${where}: a response reaches the brew question; no route returns it`);
      if (op.callbacks !== undefined && reaches(op.callbacks)) problems.push(`${where}: callbacks reach the brew question`);
      if (op.parameters !== undefined && reaches(op.parameters)) problems.push(`${where}: parameters reach the brew question`);
      if (!(path === route && m === method) && op.requestBody !== undefined && reaches(op.requestBody)) {
        problems.push(`${where}: the request body reaches the brew question; only ${method.toUpperCase()} ${route} takes it`);
      }
    }
  }
  for (const [kind, label] of [['responses', 'a response'], ['requestBodies', 'a request body'], ['parameters', 'a parameter'], ['callbacks', 'a callback']]) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      if (reaches(value)) problems.push(`components.${kind}.${name}: ${label} reaches the brew question`);
    }
  }
  for (const [path, item] of Object.entries(isMap(doc?.webhooks) ? doc.webhooks : {})) {
    if (reaches(item)) problems.push(`webhooks.${path}: reaches the brew question`);
  }
  for (const [itemType, { schema }] of Object.entries(CSV_EXPORT.itemTypes)) {
    if (schema !== undefined && reaches({ $ref: `${SCHEMAS_PREFIX}${schema}` })) {
      problems.push(`the export schema ${schema} (${itemType}) reaches the brew question; the CSV export never holds it`);
    }
  }
  return problems;
}

/** The coach rating reason (ADR 0117): one request-only field with its pinned pattern and condition. */
export function checkCoachRating(doc) {
  const problems = [];
  const { schema: holder, property, maxLength, route, method, pattern: expectedPattern } = COACH_REASON;
  const expected = `components/schemas/${holder}/properties/${property}`;
  const marked = [];
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      for (const [key, child] of Object.entries(node)) {
        if (key === FEEDBACK_KEYWORD && child === COACH_REASON_MARKER) marked.push(path.join('/'));
        scan(child, [...path, key]);
      }
    }
  };
  scan(doc, []);
  if (!marked.includes(expected)) problems.push(`${expected}: must carry ${FEEDBACK_KEYWORD}: ${COACH_REASON_MARKER}`);
  for (const where of marked) {
    if (where !== expected) problems.push(`${where}: ${FEEDBACK_KEYWORD}: ${COACH_REASON_MARKER} is allowed only on ${expected}`);
  }

  const schema = doc?.components?.schemas?.[holder];
  const node = schema?.properties?.[property];
  if (!isMap(node)) problems.push(`${expected}: missing (the coach rating reason of ADR 0117)`);
  else {
    if (node.type !== 'string' || node.minLength !== 1 || node.maxLength !== maxLength) problems.push(`${expected}: the reason is a string of 1 to ${maxLength} characters`);
    if (node.pattern !== expectedPattern) problems.push(`${expected}: the reason needs exactly the pattern ${expectedPattern}`);
    for (const key of ['enum', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in node) problems.push(`${expected}: the reason takes no ${key} (it is request-only typed text)`);
    }
  }
  if ((schema?.required ?? []).includes(property)) problems.push(`components/schemas/${holder}: ${property} must stay optional`);
  if (JSON.stringify(schema?.not) !== JSON.stringify(PINNED_CONDITIONS[`${SCHEMAS_PREFIX}${holder}/not`])) {
    problems.push(`components/schemas/${holder}: must refuse a reason together with rating helpful`);
  }

  const reaches = (start) => {
    const seen = new Set();
    let found = false;
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!isMap(value)) return;
      if (value[FEEDBACK_KEYWORD] === COACH_REASON_MARKER) found = true;
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') {
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
          continue;
        }
        walk(child);
      }
    };
    walk(start);
    return found;
  };
  const operation = doc?.paths?.[route]?.[method];
  if (operation?.requestBody?.content?.[JSON_MEDIA_TYPE]?.schema?.$ref !== `${SCHEMAS_PREFIX}${holder}`) {
    problems.push(`${method.toUpperCase()} ${route}: the request body must be ${holder}`);
  }
  for (const [path, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    for (const [key, op] of Object.entries(isMap(item) ? item : {})) {
      if (key === 'parameters' && reaches(op)) problems.push(`${path} parameters: reach the coach rating reason`);
      if (!HTTP_METHODS.includes(key)) continue;
      const where = `${key.toUpperCase()} ${path}`;
      for (const part of ['responses', 'callbacks', 'parameters', 'requestBody']) {
        if (part === 'requestBody' && path === route && key === method) continue;
        if (op?.[part] !== undefined && reaches(op[part])) problems.push(`${where}: the ${part} reaches the coach rating reason`);
      }
    }
  }
  for (const kind of ['responses', 'requestBodies', 'parameters', 'callbacks']) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      if (reaches(value)) problems.push(`components.${kind}.${name}: reaches the coach rating reason`);
    }
  }
  if (reaches(doc?.webhooks ?? {})) problems.push('webhooks: reach the coach rating reason');
  return problems;
}

/**
 * Operator text (ADR 0084, ADR 0081 point i, the fourth exception of invariant 1, since 0.48.0). Fails if
 * - `x-free-text-from: operator` sits anywhere but on a schema of OPERATOR_TEXT, or a schema of the table lacks it;
 * - a field is not exactly `{ type: string, minLength, maxLength, readOnly: true, x-free-text-from: operator }`
 *   (plus the `pattern` the table names, and a description) as the table says;
 * - any request (a body or a parameter, through any `$ref`) reaches such a schema (findRequestFreeText says it too).
 */
function checkMarkedText(doc, table, marker, label) {
  const problems = [];
  const own = table.map((f) => `${SCHEMAS_PREFIX}${f.schema}`);
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      if (node[FREE_TEXT_KEYWORD] === marker && !own.includes(pointerOf(path))) {
        problems.push(`${pointerOf(path)}: ${FREE_TEXT_KEYWORD}: ${marker} is allowed only on ${own.join(', ')}`);
      }
      for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
    }
  };
  scan(doc, []);
  for (const field of table) {
    const at = `${SCHEMAS_PREFIX}${field.schema}`;
    const node = doc?.components?.schemas?.[field.schema];
    if (!isMap(node)) {
      problems.push(`${at}: missing (${label} text)`);
      continue;
    }
    const expected = { type: 'string', minLength: field.minLength, maxLength: field.maxLength, readOnly: true, [FREE_TEXT_KEYWORD]: marker };
    if (field.pattern !== undefined) expected.pattern = field.pattern;
    for (const [key, value] of Object.entries(expected)) {
      if (node[key] !== value) problems.push(`${at}: ${key} must be ${JSON.stringify(value)}`);
    }
    for (const key of Object.keys(node)) {
      if (key !== 'description' && !(key in expected)) problems.push(`${at}: ${label} text takes no ${key}`);
    }
  }
  return problems;
}

export function checkOperatorText(doc, table = OPERATOR_TEXT) {
  return checkMarkedText(doc, table, OPERATOR_SOURCE, 'operator');
}

/** Awin's deal text (ADR 0121): the rules of checkOperatorText with the marker `awin` and AWIN_TEXT. */
export function checkAwinText(doc, table = AWIN_TEXT) {
  return checkMarkedText(doc, table, AWIN_SOURCE, 'Awin');
}

/**
 * Curated text (ADR 0060, ADR 0069, since 0.23.0). Fails if
 * - `x-free-text: curated` sits anywhere but on the component schemas of
 *   CURATED_TYPED_TEXT, or one of them lacks it, or one is not a string of
 *   exactly its maxLength, minLength 1, without enum, pattern, format,
 *   readOnly or `x-free-text-from`;
 * - any request body, parameter or callback reaches a typed field, except the
 *   JSON body of CURATED_SUBMISSION; or a components.requestBodies,
 *   components.parameters or components.callbacks entry reaches one;
 * - any response (every status of every operation, components.responses,
 *   webhooks) or a schema the CSV export flattens reaches a typed field: a
 *   submission's text is never returned, to its sender or to anyone else;
 * - CURATED_SUBMISSION is missing, takes another body, or its body does not
 *   hold the typed fields as exact `$ref`s;
 * - `x-free-text-from: curated` sits anywhere but on the fields of
 *   CURATED_PUBLISHED_TEXT, or one of them lacks it or has another maxLength.
 *   That published text is response-only (findRequestFreeText) and is what
 *   ADR 0060 lets other users see, after an admin's check.
 */
export function checkCuratedText(doc) {
  const problems = [];
  const typedPointers = CURATED_TYPED_TEXT.map(({ schema }) => `components/schemas/${schema}`);
  const publishedPointers = CURATED_PUBLISHED_TEXT.map(({ schema, property }) => `components/schemas/${schema}/properties/${property}`);

  // Where the markers sit, in the raw document.
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      const at = path.join('/');
      if (node[FEEDBACK_KEYWORD] === CURATED_MARKER && !typedPointers.includes(at)) {
        problems.push(`${at}: ${FEEDBACK_KEYWORD}: ${CURATED_MARKER} is allowed only on ${typedPointers.join(', ')}`);
      }
      if (node[FREE_TEXT_KEYWORD] === CURATED_MARKER && !publishedPointers.includes(at)) {
        problems.push(`${at}: ${FREE_TEXT_KEYWORD}: ${CURATED_MARKER} is allowed only on ${publishedPointers.join(', ')}`);
      }
      for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
    }
  };
  scan(doc, []);

  for (const { schema: name, maxLength } of CURATED_TYPED_TEXT) {
    const schema = doc?.components?.schemas?.[name];
    const where = `components/schemas/${name}`;
    if (!isMap(schema)) {
      problems.push(`${where}: missing (the typed curated text of ADR 0069)`);
      continue;
    }
    if (schema[FEEDBACK_KEYWORD] !== CURATED_MARKER) problems.push(`${where}: must carry ${FEEDBACK_KEYWORD}: ${CURATED_MARKER}`);
    if (schema.type !== 'string') problems.push(`${where}: curated text is a string`);
    if (schema.maxLength !== maxLength) problems.push(`${where}: curated text needs maxLength ${maxLength}`);
    if (schema.minLength !== 1) problems.push(`${where}: curated text needs minLength 1`);
    for (const key of ['enum', 'pattern', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in schema) problems.push(`${where}: curated text takes no ${key} (it is request-only typed text)`);
    }
  }
  for (const { schema, property, maxLength } of CURATED_PUBLISHED_TEXT) {
    const node = doc?.components?.schemas?.[schema]?.properties?.[property];
    const where = `components/schemas/${schema}/properties/${property}`;
    if (!isMap(node) || node[FREE_TEXT_KEYWORD] !== CURATED_MARKER) problems.push(`${where}: must carry ${FREE_TEXT_KEYWORD}: ${CURATED_MARKER}`);
    else if (node.maxLength !== maxLength) problems.push(`${where}: published curated text needs maxLength ${maxLength}, the bound of the typed field`);
  }

  // What a start node reaches, through $ref.
  const reaches = (start) => {
    const seen = new Set();
    let found = false;
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!isMap(node)) return;
      if (node[FEEDBACK_KEYWORD] === CURATED_MARKER) found = true;
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref' && typeof child === 'string') {
          if (CURATED_TYPED_TEXT.some(({ schema }) => child === SCHEMAS_PREFIX + schema)) found = true;
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
          continue;
        }
        walk(child);
      }
    };
    walk(start);
    return found;
  };

  const sub = CURATED_SUBMISSION;
  const label = `${sub.method.toUpperCase()} ${sub.route}`;
  const submission = doc?.paths?.[sub.route]?.[sub.method];
  if (!isMap(submission)) problems.push(`${label} is missing (the one route that takes curated text)`);
  else {
    const content = isMap(submission.requestBody?.content) ? submission.requestBody.content : {};
    if (Object.keys(content).join() !== JSON_MEDIA_TYPE || content[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + sub.schema) {
      problems.push(`${label}: the request body must be ${JSON_MEDIA_TYPE} with $ref ${SCHEMAS_PREFIX}${sub.schema}`);
    }
    const properties = doc?.components?.schemas?.[sub.schema]?.properties ?? {};
    for (const [property, target] of Object.entries(sub.fields)) {
      const node = properties[property];
      const extra = isMap(node) ? Object.keys(node).filter((k) => !['$ref', 'description'].includes(k)) : [];
      if (!isMap(node) || node.$ref !== SCHEMAS_PREFIX + target || extra.length > 0) {
        problems.push(`components/schemas/${sub.schema}/properties/${property}: must be exactly a $ref to ${SCHEMAS_PREFIX}${target}`);
      }
    }
  }

  for (const top of ['paths', 'webhooks']) {
    for (const [route, item] of Object.entries(isMap(doc?.[top]) ? doc[top] : {})) {
      if (!isMap(item)) continue;
      if (top === 'webhooks') {
        if (reaches(item)) problems.push(`webhooks.${route}: reaches the curated text`);
        continue;
      }
      if (item.parameters !== undefined && reaches(item.parameters)) problems.push(`${route} parameters: reach the curated text; only the ${label} body takes it`);
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!isMap(op)) continue;
        const where = `${method.toUpperCase()} ${route}`;
        if (op.responses !== undefined && reaches(op.responses)) problems.push(`${where}: a response reaches the curated text; no route returns a submission's text`);
        if (op.callbacks !== undefined && reaches(op.callbacks)) problems.push(`${where}: callbacks reach the curated text`);
        if (op.parameters !== undefined && reaches(op.parameters)) problems.push(`${where}: parameters reach the curated text`);
        const isSubmission = route === sub.route && method === sub.method;
        if (!isSubmission && op.requestBody !== undefined && reaches(op.requestBody)) {
          problems.push(`${where}: the request body reaches the curated text; only ${label} takes it`);
        }
      }
    }
  }
  for (const [kind, what] of [['responses', 'a response'], ['requestBodies', 'a request body'], ['parameters', 'a parameter'], ['callbacks', 'a callback']]) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      if (reaches(value)) problems.push(`components.${kind}.${name}: ${what} reaches the curated text`);
    }
  }
  for (const [itemType, { schema }] of Object.entries(CSV_EXPORT.itemTypes)) {
    if (schema !== undefined && reaches({ $ref: `${SCHEMAS_PREFIX}${schema}` })) {
      problems.push(`the export schema ${schema} (${itemType}) reaches the curated text`);
    }
  }
  // The one place the typed text comes back: the caller's own CSV export, in the columns of
  // CSV_EXPORT.curatedText, which are exactly the submission's typed fields (ADR 0069 point 8).
  // checkCsvExport pins that only that item type fills them and that the list sits nowhere else.
  const exportMedia = doc?.paths?.[CSV_EXPORT.route]?.[CSV_EXPORT.method]?.responses?.[CSV_EXPORT.code]?.content?.[CSV_MEDIA_TYPE];
  const exportColumns = isMap(exportMedia) ? exportMedia[CSV_CURATED_TEXT_COLUMNS_KEYWORD] : undefined;
  const typedFields = Object.keys(CURATED_SUBMISSION.fields);
  if (!Array.isArray(exportColumns) || JSON.stringify([...exportColumns].sort()) !== JSON.stringify([...typedFields].sort())) {
    problems.push(`${CSV_EXPORT.method.toUpperCase()} ${CSV_EXPORT.route}: ${CSV_CURATED_TEXT_COLUMNS_KEYWORD} must name exactly the typed fields ${typedFields.join(', ')} of ${CURATED_SUBMISSION.schema}`);
  }
  if (isMap(exportMedia) && exportMedia[FEEDBACK_KEYWORD] === CURATED_MARKER) {
    problems.push(`${CSV_EXPORT.method.toUpperCase()} ${CSV_EXPORT.route}: the export names its curated columns with ${CSV_CURATED_TEXT_COLUMNS_KEYWORD}, not ${FEEDBACK_KEYWORD}: ${CURATED_MARKER}`);
  }
  return [...new Set(problems)];
}

function pointerOf(path) {
  if (path.length > 0 && typeof path[0] === 'string' && path[0].startsWith('#/')) {
    return path.length === 1 ? path[0] : `${path[0]}/${path.slice(1).join('/')}`;
  }
  return pointer(path);
}

/** Every `$ref` string anywhere in the document, with where it sits. */
function allRefs(doc) {
  const refs = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (isMap(node)) {
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref') refs.push({ ref: child, path });
        else walk(child, [...path, key]);
      }
    }
  };
  walk(doc, []);
  return refs;
}

/**
 * A small structural check of OpenAPI 3.1. Not a full validator, but it
 * covers what the generators and the API Gateway rely on: version, info,
 * paths and operations, unique operation ids, path parameters that match the
 * template, responses, JSON-only request bodies, the bearer JWT scheme on
 * every route, local references that resolve, and no unused schema.
 */
export function checkStructure(doc) {
  const problems = [];
  if (!isMap(doc)) return ['document is not an object'];
  const allowedTop = ['openapi', 'info', 'jsonSchemaDialect', 'servers', 'paths', 'components', 'security', 'tags', 'externalDocs', 'webhooks'];
  for (const key of Object.keys(doc)) {
    if (!allowedTop.includes(key) && !key.startsWith('x-')) problems.push(`unknown top-level key ${key}`);
  }
  if (typeof doc.openapi !== 'string' || !/^3\.1\.\d+$/.test(doc.openapi)) problems.push(`openapi must be 3.1.x, got ${JSON.stringify(doc.openapi)}`);
  if (!isMap(doc.info) || typeof doc.info.title !== 'string' || typeof doc.info.version !== 'string') {
    problems.push('info needs title and version');
  }
  if (doc.jsonSchemaDialect !== undefined && doc.jsonSchemaDialect !== 'https://json-schema.org/draft/2020-12/schema') {
    problems.push('jsonSchemaDialect must be JSON Schema 2020-12');
  }

  // Security: one bearer JWT scheme, required globally, never overridden.
  const scheme = doc.components?.securitySchemes?.bearerAuth;
  if (!isMap(scheme) || scheme.type !== 'http' || scheme.scheme !== 'bearer' || scheme.bearerFormat !== 'JWT') {
    problems.push('components.securitySchemes.bearerAuth must be http bearer with bearerFormat JWT');
  }
  const isBearerOnly = (security) =>
    Array.isArray(security) && security.length === 1 && isMap(security[0]) &&
    Object.keys(security[0]).length === 1 && Array.isArray(security[0].bearerAuth);
  if (!isBearerOnly(doc.security)) problems.push('top-level security must be [{ bearerAuth: [] }]');

  // References.
  for (const { ref, path } of allRefs(doc)) {
    if (resolveRef(doc, ref) === undefined) problems.push(`${pointer(path)}: $ref ${JSON.stringify(ref)} does not resolve`);
  }
  const used = new Set(allRefs(doc).map(({ ref }) => ref));
  for (const name of Object.keys(doc.components?.schemas ?? {})) {
    if (!used.has(SCHEMAS_PREFIX + name)) problems.push(`components.schemas.${name} is never used`);
  }

  for (const open of UNAUTHENTICATED_ROUTES.filter((r) => r.kind !== 'redirect')) {
    const ref = SCHEMAS_PREFIX + open.schema;
    const expected = open.kind === 'health'
      ? ['paths', open.route, open.method, 'responses', '200', 'content', JSON_MEDIA_TYPE, 'schema']
      : ['paths', open.route, open.method, 'requestBody', 'content', JSON_MEDIA_TYPE, 'schema'];
    for (const { ref: found, path } of allRefs(doc)) {
      if (found === ref && JSON.stringify(path) !== JSON.stringify(expected)) {
        problems.push(`${pointer(path)}: ${ref} is the body of ${open.method.toUpperCase()} ${open.route} and may not be used anywhere else`);
      }
    }
  }

  for (const open of UNAUTHENTICATED_ROUTES.filter((r) => r.kind !== 'redirect')) {
    problems.push(...(open.kind === 'health'
      ? healthSchemaProblems(doc.components?.schemas?.[open.schema], open.schema)
      : signedPayloadSchemaProblems(doc, open)));
  }

  if (!isMap(doc.paths) || Object.keys(doc.paths).length === 0) {
    problems.push('paths is empty');
    return problems;
  }
  for (const open of UNAUTHENTICATED_ROUTES) {
    if (!isMap(doc.paths[open.route]?.[open.method])) problems.push(`${open.method.toUpperCase()} ${open.route}: missing (${open.decision})`);
  }
  const operationIds = new Set();
  const deref = (node) => (isMap(node) && typeof node.$ref === 'string' ? resolveRef(doc, node.$ref) : node);

  for (const [route, item] of Object.entries(doc.paths)) {
    if (!/^(\/([a-z][a-z0-9_]*|\{[a-z][a-z0-9_]*\}))+$/.test(route)) {
      problems.push(`path ${route}: must be lowercase segments or {snake_case} parameters, no trailing slash`);
    }
    if (!isMap(item)) {
      problems.push(`path ${route}: not an object`);
      continue;
    }
    for (const key of Object.keys(item)) {
      if (![...HTTP_METHODS, 'parameters', 'summary', 'description'].includes(key)) problems.push(`path ${route}: unknown key ${key}`);
    }
    const templateParams = [...route.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    const operations = HTTP_METHODS.filter((m) => item[m] !== undefined);
    if (operations.length === 0) problems.push(`path ${route}: no operations`);

    for (const method of operations) {
      const op = item[method];
      const where = `${method.toUpperCase()} ${route}`;
      if (!isMap(op)) {
        problems.push(`${where}: not an object`);
        continue;
      }
      if (typeof op.operationId !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(op.operationId)) {
        problems.push(`${where}: operationId missing or not camelCase`);
      } else if (operationIds.has(op.operationId)) {
        problems.push(`${where}: duplicate operationId ${op.operationId}`);
      } else {
        operationIds.add(op.operationId);
      }
      const open = UNAUTHENTICATED_ROUTES.find((r) => r.method === method && r.route === route);
      const sharesOpenPath = UNAUTHENTICATED_ROUTES.find((r) => r.route === route && r.method !== method);
      if (!open && sharesOpenPath) {
        problems.push(`${where}: ${route} has ${sharesOpenPath.method.toUpperCase()} only (${sharesOpenPath.decision})`);
      }
      if (open) {
        if (!Array.isArray(op.security) || op.security.length !== 0) {
          problems.push(`${where}: must declare security: [] (${open.decision})`);
        }
        if (open.kind === 'health' || open.kind === 'redirect') {
          if (op.requestBody !== undefined) problems.push(`${where}: the unauthenticated route takes no request body`);
        } else {
          const reqBody = deref(op.requestBody);
          const reqContent = isMap(reqBody?.content) ? reqBody.content : {};
          if (Object.keys(reqContent).join() !== JSON_MEDIA_TYPE || reqContent[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + open.schema) {
            problems.push(`${where}: the request body must be ${JSON_MEDIA_TYPE} with $ref ${SCHEMAS_PREFIX}${open.schema}`);
          }
        }
        if (open.kind === 'redirect') {
          const all = [...(item.parameters ?? []), ...(op.parameters ?? [])];
          if (all.length !== 1 || all[0]?.$ref !== `#/components/parameters/${open.parameter}`) {
            problems.push(`${where}: the redirect takes exactly the path parameter ${open.pathParameter} ($ref #/components/parameters/${open.parameter}) and no query, header or body input`);
          }
        } else if ((item.parameters ?? []).length > 0 || (op.parameters ?? []).length > 0) {
          problems.push(`${where}: the unauthenticated route takes no parameters`);
        }
        const codes = Object.keys(isMap(op.responses) ? op.responses : {});
        if (JSON.stringify([...codes].sort()) !== JSON.stringify(open.codes)) {
          problems.push(`${where}: the unauthenticated route returns ${open.codes.slice(0, -1).join(', ')} and ${open.codes[open.codes.length - 1]} only, got ${codes.join(', ')}`);
        }
        if (open.kind === 'redirect') {
          for (const [code, raw] of Object.entries(isMap(op.responses) ? op.responses : {})) {
            const response = deref(raw);
            if (isMap(response) && response.content !== undefined) problems.push(`${where} ${code}: the redirect route answers no body`);
          }
          const redirect = deref(op.responses?.['302']);
          const headerNames = Object.keys(isMap(redirect?.headers) ? redirect.headers : {}).sort();
          if (JSON.stringify(headerNames) !== JSON.stringify([...open.headers].sort())) {
            problems.push(`${where} 302: headers must be exactly ${open.headers.join(', ')} (no Set-Cookie), got ${headerNames.join(', ')}`);
          }
          if (op.responses?.['302']?.headers?.Location?.$ref !== '#/components/headers/RedirectLocation') {
            problems.push(`${where} 302: Location must be $ref #/components/headers/RedirectLocation`);
          }
        }
        const ok = deref(op.responses?.['200']);
        const body = isMap(ok?.content) ? ok.content : {};
        if (open.kind === 'redirect') {
          // Checked above: no response of the redirect has a body.
        } else if (open.kind === 'health') {
          if (Object.keys(body).join() !== JSON_MEDIA_TYPE || body[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + open.schema) {
            problems.push(`${where}: 200 must return ${JSON_MEDIA_TYPE} with $ref ${SCHEMAS_PREFIX}${open.schema}`);
          }
        } else if (Object.keys(body).length > 0) {
          problems.push(`${where}: 200 must have an empty body`);
        }
      } else if ('security' in op && !isBearerOnly(op.security)) {
        problems.push(`${where}: overrides security; every route needs the bearer token (the only exceptions are ${UNAUTHENTICATED_ROUTES.map((r) => `${r.method.toUpperCase()} ${r.route}`).join(', ')})`);
      }

      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref);
      const seen = new Set();
      for (const param of params) {
        if (!isMap(param) || typeof param.name !== 'string' || !['path', 'query', 'header'].includes(param.in) || param.schema === undefined) {
          problems.push(`${where}: parameter needs name, in (path, query or header) and schema`);
          continue;
        }
        const key = `${param.in}:${param.name}`;
        if (seen.has(key)) problems.push(`${where}: duplicate parameter ${param.name}`);
        seen.add(key);
        if (param.in === 'path') {
          if (param.required !== true) problems.push(`${where}: path parameter ${param.name} must be required`);
          if (!templateParams.includes(param.name)) problems.push(`${where}: path parameter ${param.name} is not in the path`);
        }
      }
      for (const name of templateParams) {
        if (!seen.has(`path:${name}`)) problems.push(`${where}: path parameter ${name} is not declared`);
      }

      if (op.requestBody !== undefined) {
        const body = deref(op.requestBody);
        if (!isMap(body) || body.required !== true) problems.push(`${where}: requestBody must be required`);
        const types = Object.keys(isMap(body?.content) ? body.content : {});
        if (types.length !== 1 || types[0] !== JSON_MEDIA_TYPE) problems.push(`${where}: requestBody must be ${JSON_MEDIA_TYPE} only`);
        if (['get', 'delete'].includes(method)) problems.push(`${where}: ${method.toUpperCase()} must not have a body`);
      }

      if (!isMap(op.responses) || Object.keys(op.responses).length === 0) {
        problems.push(`${where}: no responses`);
        continue;
      }
      if (!Object.keys(op.responses).some((code) => (open?.kind === 'redirect' ? /^302$/ : /^2\d\d$/).test(code))) problems.push(`${where}: no success response`);
      if (!open && !('401' in op.responses)) problems.push(`${where}: no 401 response`);
      for (const [code, raw] of Object.entries(op.responses)) {
        const response = deref(raw);
        if (!/^[1-5]\d\d$/.test(code)) problems.push(`${where}: response code ${code} is not a status code`);
        if (!isMap(response) || typeof response.description !== 'string') {
          problems.push(`${where} ${code}: response needs a description`);
          continue;
        }
        for (const [mediaType, media] of Object.entries(isMap(response.content) ? response.content : {})) {
          if (![JSON_MEDIA_TYPE, ...RAW_RESPONSE_MEDIA_TYPES].includes(mediaType)) problems.push(`${where} ${code}: media type ${mediaType} is not allowed`);
          if (!isMap(media) || media.schema === undefined) problems.push(`${where} ${code}: ${mediaType} has no schema`);
          const raw = media?.schema;
          const isExactRaw = isMap(raw) && Object.keys(raw).sort().join() === 'contentMediaType,type' && raw.type === 'string' && raw.contentMediaType === mediaType;
          if (RAW_RESPONSE_MEDIA_TYPES.includes(mediaType) && !isExactRaw) {
            problems.push(`${where} ${code}: a ${mediaType} body must be exactly { type: string, contentMediaType: ${mediaType} }`);
          }
        }
        if (code === '204' && response.content !== undefined) problems.push(`${where} 204: must not have content`);
      }
    }
  }
  return problems;
}

/**
 * The body of the unauthenticated route must be exactly
 * `{ type: object, additionalProperties: false, required: [status],
 * properties: { status: { type: string, enum: [ok], x-health-status: true } } }`
 * (a `description` is allowed on both), so it can never grow a field that
 * leaks data without the token.
 */
function healthSchemaProblems(schema, name) {
  const where = `components.schemas.${name}`;
  if (!isMap(schema)) return [`${where}: missing`];
  const problems = [];
  const keysOf = (node) => Object.keys(node).filter((key) => key !== 'description').sort().join();
  if (keysOf(schema) !== 'additionalProperties,properties,required,type') {
    problems.push(`${where}: must hold exactly type, additionalProperties, required and properties`);
  }
  if (schema.type !== 'object' || schema.additionalProperties !== false) {
    problems.push(`${where}: must be an object with additionalProperties: false`);
  }
  if (JSON.stringify(schema.required) !== JSON.stringify([HEALTH_STATUS_PROPERTY])) {
    problems.push(`${where}: required must be exactly [${HEALTH_STATUS_PROPERTY}]`);
  }
  const properties = isMap(schema.properties) ? schema.properties : {};
  if (Object.keys(properties).join() !== HEALTH_STATUS_PROPERTY) {
    problems.push(`${where}: must have exactly one property, ${HEALTH_STATUS_PROPERTY}`);
  }
  const status = properties[HEALTH_STATUS_PROPERTY];
  if (!isMap(status) || keysOf(status) !== `enum,type,${HEALTH_STATUS_KEYWORD}` || status.type !== 'string' ||
      JSON.stringify(status.enum) !== JSON.stringify(HEALTH_STATUS_VALUES) || status[HEALTH_STATUS_KEYWORD] !== true) {
    problems.push(`${where}.properties.${HEALTH_STATUS_PROPERTY}: must be exactly { type: string, enum: [${HEALTH_STATUS_VALUES.join(', ')}], ${HEALTH_STATUS_KEYWORD}: true }`);
  }
  return problems;
}

/**
 * The body of the unauthenticated notification route is exactly
 * `{ type: object, additionalProperties: false, required: [<property>],
 * properties: { <property>: { $ref: <bodyProperty> } } }`, and that
 * property is a string bounded by an anchored pattern and a maxLength, with
 * no enum, format or other keyword, so no free text can enter without the
 * token.
 */
function signedPayloadSchemaProblems(doc, open) {
  const where = `components.schemas.${open.schema}`;
  const schema = doc.components?.schemas?.[open.schema];
  if (!isMap(schema)) return [`${where}: missing`];
  const problems = [];
  const keysOf = (node) => Object.keys(node).filter((key) => key !== 'description').sort().join();
  if (keysOf(schema) !== 'additionalProperties,properties,required,type' || schema.type !== 'object' || schema.additionalProperties !== false) {
    problems.push(`${where}: must be an object with exactly type, additionalProperties: false, required and properties`);
  }
  if (JSON.stringify(schema.required) !== JSON.stringify([open.property])) problems.push(`${where}: required must be exactly [${open.property}]`);
  const properties = isMap(schema.properties) ? schema.properties : {};
  if (Object.keys(properties).join() !== open.property) problems.push(`${where}: must have exactly one property, ${open.property}`);
  if (properties[open.property]?.$ref !== SCHEMAS_PREFIX + open.bodyProperty) {
    problems.push(`${where}.properties.${open.property}: must be $ref ${SCHEMAS_PREFIX}${open.bodyProperty}`);
  }
  const signed = doc.components?.schemas?.[open.bodyProperty];
  const signedWhere = `components.schemas.${open.bodyProperty}`;
  if (!isMap(signed)) return [...problems, `${signedWhere}: missing`];
  if (keysOf(signed) !== 'maxLength,pattern,type' || signed.type !== 'string') {
    problems.push(`${signedWhere}: must be a string with exactly pattern and maxLength`);
  }
  if (!Number.isInteger(signed.maxLength) || signed.maxLength < 1 || signed.maxLength > SIGNED_STRING_MAX_LENGTH) {
    problems.push(`${signedWhere}: maxLength must be an integer from 1 to ${SIGNED_STRING_MAX_LENGTH}`);
  }
  if (typeof signed.pattern === 'string' && signed.pattern !== compactJwsPattern(signed.maxLength)) {
    problems.push(`${signedWhere}: pattern must be the compact JWS form ${compactJwsPattern(signed.maxLength)}`);
  }
  return problems;
}

export const SIGNED_STRING_MAX_LENGTH = 65536;
/** Three base64url parts, each at most `max` long, joined by dots. */
export const compactJwsPattern = (max) => `^[A-Za-z0-9_-]{1,${max}}\\.[A-Za-z0-9_-]{1,${max}}\\.[A-Za-z0-9_-]{1,${max}}$`;

/**
 * Property names that would serve a raw aggregate (ADR 0046 point 5): the
 * community routes return rounded means, spreads and shares only, never a sum,
 * a count of cups or a weighted count. The rater count is the one count that is
 * served (distinct users, 5 or more); it is named `raters`, so no name is
 * excepted here and it passes by its own name.
 */
export const FORBIDDEN_AGGREGATE_NAMES = ['sum', 'count', 'weighted_count', 'sum_squares', 'sum_of_squares', 'weighted_sum', 'cups', 'brews', 'cut_overall'];
/** A name ending in _count (cup_count, brew_count, ...) serves a raw count; `raters` is the one served count and does not match. */
export const FORBIDDEN_AGGREGATE_SUFFIX = /_count$/;

/** Schemas of the document with a property named like a raw aggregate counter. */
export function findAggregateCounters(doc) {
  const problems = [];
  forEachSchema(doc, (schema, path) => {
    if (!isMap(schema?.properties)) return;
    for (const name of Object.keys(schema.properties)) {
      if (FORBIDDEN_AGGREGATE_NAMES.includes(name) || FORBIDDEN_AGGREGATE_SUFFIX.test(name)) problems.push(`${pointerOf(path)}: property ${name} would serve a raw aggregate; serve rounded means, spreads and shares only`);
    }
  });
  return problems;
}

/** Property and parameter names that would carry a user id. */
export function findIdentityFields(doc) {
  const problems = [];
  const forbidden = isIdentityName;
  forEachSchema(doc, (schema, path) => {
    if (!isMap(schema?.properties)) return;
    for (const name of Object.keys(schema.properties)) {
      if (forbidden(name)) problems.push(`${pointerOf(path)}: property ${name} would let the client name a user`);
    }
  });
  const params = [];
  for (const [name, param] of Object.entries(doc?.components?.parameters ?? {})) params.push([`components.parameters.${name}`, param]);
  for (const [route, item] of Object.entries(doc?.paths ?? {})) {
    for (const param of item?.parameters ?? []) params.push([route, param]);
    for (const method of HTTP_METHODS) for (const param of item?.[method]?.parameters ?? []) params.push([`${method.toUpperCase()} ${route}`, param]);
    for (const segment of route.split('/')) {
      const name = segment.replace(/^\{|\}$/g, '');
      if (forbidden(name)) problems.push(`path ${route}: segment ${segment} would let the client name a user`);
    }
  }
  for (const [where, param] of params) {
    if (isMap(param) && typeof param.name === 'string' && forbidden(param.name)) {
      problems.push(`${where}: parameter ${param.name} would let the client name a user`);
    }
  }
  return problems;
}

/**
 * What the OpenAPI document is checked against, built from every version
 * `[{ version, files }]` and the i18n languages:
 * - `lists`: the id lists, the union over all published versions (ids are
 *   never reused or removed without an ADR);
 * - `published`: the files of every published version, ascending;
 * - `latestPublished`: the latest version whose files are all published;
 * - `draftLists`: `{ <namespace>: version }` for lists that exist only in a
 *   draft version. The API cannot bind them yet; the check says so by name.
 * A draft version never feeds an enum: its ids may still change, and no
 * request can name it in `vocabulary_version`.
 */
export function buildVocabularyContext(versions, languages) {
  const published = versions.filter(({ files }) => Object.values(files).every((file) => file.status === 'published'));
  const lists = mergeIdLists(published.map(({ files }) => collectIds(files).lists));
  const draftLists = {};
  for (const { version, files } of versions) {
    if (published.some((p) => p.version === version)) continue;
    for (const namespace of Object.keys(collectIds(files).lists)) {
      if (!(namespace in lists) && !(namespace in draftLists)) draftLists[namespace] = version;
    }
  }
  return {
    lists,
    published,
    latestPublished: published.length > 0 ? published[published.length - 1].version : undefined,
    draftLists,
    languages: [...languages].sort(),
  };
}

/** The context for the files on disk. */
export function loadVocabularyContext() {
  const versions = listVersions().map((version) => ({ version, files: loadVocabulary(version) }));
  return buildVocabularyContext(versions, Object.keys(loadI18n()));
}

function lookupValue(files, dotted) {
  let node = files;
  for (const key of dotted.split('.')) {
    if (!isMap(node) || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node;
}

/**
 * Ranges that may differ between published versions (ADR 0057 addendum): only
 * the rating scale. The API bounds are then the widest over all published
 * versions, and the `vocabulary_version` a request sends decides what it may
 * hold (ADR 0004). The step must still be the same. Every other range that
 * differs fails the lint until a decision says how the API carries it; a test
 * pins this list.
 */
export const UNION_RANGES = ['criteria.scale'];

/** The widest bounds over `ranges`, or undefined if they are not all ranges with the same step. */
function widestRange(ranges) {
  const [first] = ranges;
  const isRange = (r) => isMap(r) && ['minimum', 'maximum', 'multipleOf'].every((k) => typeof r[k] === 'number');
  if (!ranges.every((r) => isRange(r) && r.multipleOf === first.multipleOf)) return undefined;
  return {
    minimum: Math.min(...ranges.map((r) => r.minimum)),
    maximum: Math.max(...ranges.map((r) => r.maximum)),
    multipleOf: first.multipleOf,
  };
}

/** A vocabulary value that must be the same in every published version (but see UNION_RANGES). */
function valueAcrossVersions(context, dotted) {
  // A file that exists from a version on (FILES_SINCE) is compared from then on.
  const since = FILES_SINCE[dotted.split('.')[0]] ?? 1;
  const values = context.published.filter(({ version }) => version >= since).map(({ files }) => lookupValue(files, dotted));
  if (values.length === 0 || values.some((v) => v === undefined)) return { missing: true };
  const first = JSON.stringify(values[0]);
  const differs = values.some((v) => JSON.stringify(v) !== first);
  if (differs && UNION_RANGES.includes(dotted)) {
    const union = widestRange(values);
    if (union !== undefined) return { value: union, differs: false };
  }
  return { value: values[0], differs };
}

const round = (x) => Math.round(x * 1e9) / 1e9;

/**
 * Binds the document to the vocabulary, so the two cannot drift:
 * - every enum carries `x-vocabulary: <namespace>` and equals that list
 *   (ids and order), or `x-i18n-languages` and equals the i18n languages;
 * - `x-vocabulary-range: <file>.<path>` makes the bounds and step equal the
 *   vocabulary range, times `x-vocabulary-scale` for scaled integers (for a
 *   range of UNION_RANGES: the widest bounds over all published versions);
 * - `x-vocabulary-keys: <namespace>` makes the property names equal a list;
 * - `x-vocabulary-max-items: <file>.<path>` makes maxItems equal a value;
 * - `x-vocabulary-version` is an integer from 1 to the latest published
 *   version;
 * - every request body that holds a vocabulary value has a required
 *   top-level `vocabulary_version`;
 * - every vocabulary range is used by at least one schema;
 * - no other `x-vocabulary*` keyword exists (typo guard).
 */
export function checkVocabularyBindings(doc, context) {
  const problems = [];
  const usedRanges = new Set();
  const boundLists = new Set();
  const usedApiEnums = new Set();

  forEachSchema(doc, (schema, path, walkContext) => {
    if (!isMap(schema) || walkContext.inNot) return;
    const where = pointerOf(path);
    for (const key of Object.keys(schema)) {
      if ((key.startsWith('x-vocabulary') || key.startsWith('x-i18n')) && !VOCABULARY_KEYWORDS.includes(key)) {
        problems.push(`${where}: unknown keyword ${key}`);
      }
    }

    if (schema[HEALTH_STATUS_KEYWORD] !== undefined) {
      const allowed = healthRoutes().map((r) => `${SCHEMAS_PREFIX}${r.schema}/properties/status`);
      if (schema[HEALTH_STATUS_KEYWORD] !== true) problems.push(`${where}: ${HEALTH_STATUS_KEYWORD} must be true`);
      if (!allowed.includes(where)) problems.push(`${where}: ${HEALTH_STATUS_KEYWORD} is only allowed on ${allowed.join(', ')}`);
      if (JSON.stringify(schema.enum) !== JSON.stringify(HEALTH_STATUS_VALUES)) {
        problems.push(`${where}: the health status enum must be exactly [${HEALTH_STATUS_VALUES.join(', ')}]`);
      }
      if (schema['x-vocabulary'] !== undefined || schema['x-i18n-languages'] !== undefined) {
        problems.push(`${where}: ${HEALTH_STATUS_KEYWORD} together with x-vocabulary or x-i18n-languages`);
      }
    } else if ('enum' in schema) {
      if (schema['x-vocabulary'] !== undefined) {
        const expected = context.lists[schema['x-vocabulary']];
        boundLists.add(schema['x-vocabulary']);
        const draft = context.draftLists?.[schema['x-vocabulary']];
        if (!expected && draft !== undefined) {
          problems.push(`${where}: x-vocabulary ${schema['x-vocabulary']} is only in draft vocabulary v${draft}; bind it when v${draft} is published`);
        } else if (!expected) problems.push(`${where}: x-vocabulary ${schema['x-vocabulary']} is not a vocabulary list`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) {
          const missing = expected.filter((id) => !schema.enum.includes(id));
          const extra = (schema.enum ?? []).filter((id) => !expected.includes(id));
          problems.push(`${where}: enum differs from vocabulary ${schema['x-vocabulary']}` +
            (missing.length ? `; missing ${missing.join(', ')}` : '') +
            (extra.length ? `; not in vocabulary ${extra.join(', ')}` : '') +
            (!missing.length && !extra.length ? '; order differs' : ''));
        }
      } else if (schema[API_ENUM_KEYWORD] !== undefined) {
        const name = schema[API_ENUM_KEYWORD];
        usedApiEnums.add(name);
        const expected = Object.hasOwn(API_ENUMS, name) ? API_ENUMS[name] : undefined;
        if (!expected) problems.push(`${where}: ${API_ENUM_KEYWORD} ${JSON.stringify(name)} is not one of ${Object.keys(API_ENUMS).join(', ')}`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) {
          problems.push(`${where}: enum differs from ${API_ENUM_KEYWORD} ${name} (${expected.join(', ')})`);
        }
        if (schema['x-i18n-languages'] !== undefined) problems.push(`${where}: ${API_ENUM_KEYWORD} together with x-i18n-languages`);
      } else if (schema['x-i18n-languages'] === true) {
        if (JSON.stringify([...(schema.enum ?? [])].sort()) !== JSON.stringify(context.languages)) {
          problems.push(`${where}: enum differs from the i18n languages ${context.languages.join(', ')}`);
        }
      } else {
        problems.push(`${where}: enum without x-vocabulary; every enum must be drawn from the vocabulary (or be an ${API_ENUM_KEYWORD} list of the paid-tier protocol)`);
      }
    } else if (schema['x-vocabulary'] !== undefined || schema['x-i18n-languages'] !== undefined || schema[API_ENUM_KEYWORD] !== undefined) {
      problems.push(`${where}: x-vocabulary, x-i18n-languages or ${API_ENUM_KEYWORD} without enum`);
    }

    if (schema['x-vocabulary-range'] !== undefined) {
      const name = schema['x-vocabulary-range'];
      usedRanges.add(name);
      const { value: range, missing, differs } = valueAcrossVersions(context, name);
      const scale = schema['x-vocabulary-scale'] ?? 1;
      if (missing || !isMap(range) || typeof range.multipleOf !== 'number') {
        problems.push(`${where}: x-vocabulary-range ${name} is not a range in every published version`);
      } else if (differs) {
        problems.push(`${where}: range ${name} differs between published versions; the API needs a decision`);
      } else if (!Number.isInteger(scale) || scale < 1) {
        problems.push(`${where}: x-vocabulary-scale must be a positive integer`);
      } else {
        const min = round(range.minimum * scale);
        const max = round(range.maximum * scale);
        const step = round(range.multipleOf * scale);
        if (schema.minimum !== min || schema.maximum !== max) {
          problems.push(`${where}: bounds ${schema.minimum}..${schema.maximum} differ from vocabulary ${name} ${min}..${max}` +
            (scale !== 1 ? ` (scaled by ${scale})` : ''));
        }
        if (Number.isInteger(step)) {
          if (schema.type !== 'integer') problems.push(`${where}: step ${step} is whole, so type must be integer`);
          const actual = schema.multipleOf ?? 1;
          if (actual !== step) problems.push(`${where}: multipleOf ${actual} differs from vocabulary step ${step}`);
        } else {
          if (schema.type !== 'number') problems.push(`${where}: step ${step} is fractional, so type must be number`);
          if (schema.multipleOf !== step) problems.push(`${where}: multipleOf ${schema.multipleOf} differs from vocabulary step ${step}`);
        }
      }
    } else if (schema['x-vocabulary-scale'] !== undefined) {
      problems.push(`${where}: x-vocabulary-scale without x-vocabulary-range`);
    }

    if (schema['x-vocabulary-keys'] !== undefined) {
      boundLists.add(schema['x-vocabulary-keys']);
      const expected = context.lists[schema['x-vocabulary-keys']];
      const actual = Object.keys(isMap(schema.properties) ? schema.properties : {});
      if (!expected) problems.push(`${where}: x-vocabulary-keys ${schema['x-vocabulary-keys']} is not a vocabulary list`);
      else if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        problems.push(`${where}: properties ${actual.join(', ')} differ from vocabulary ${schema['x-vocabulary-keys']}`);
      }
    }

    if (schema['x-vocabulary-max-items'] !== undefined) {
      const { value, missing, differs } = valueAcrossVersions(context, schema['x-vocabulary-max-items']);
      if (missing || typeof value !== 'number') problems.push(`${where}: x-vocabulary-max-items ${schema['x-vocabulary-max-items']} is not a number in the vocabulary`);
      else if (differs) problems.push(`${where}: ${schema['x-vocabulary-max-items']} differs between published versions`);
      else if (schema.maxItems !== value) problems.push(`${where}: maxItems ${schema.maxItems} differs from vocabulary ${schema['x-vocabulary-max-items']} ${value}`);
    }

    if (schema['x-vocabulary-version'] !== undefined) {
      if (schema['x-vocabulary-version'] !== true) problems.push(`${where}: x-vocabulary-version must be true`);
      if (schema.type !== 'integer' || schema.minimum !== 1 || schema.maximum !== context.latestPublished) {
        problems.push(`${where}: vocabulary version must be an integer from 1 to the latest published version ${context.latestPublished}`);
      }
    }
  });

  for (const name of Object.keys(API_ENUMS)) {
    if (!usedApiEnums.has(name)) problems.push(`${API_ENUM_KEYWORD} list ${name} is not used by any schema`);
  }

  // Every range is used somewhere.
  for (const { files } of context.published.slice(-1)) {
    const names = [
      ...Object.keys(files.brew?.ranges ?? {}).map((name) => `brew.ranges.${name}`),
      ...(files.criteria?.scale ? ['criteria.scale'] : []),
      ...Object.keys(files.feedback?.ranges ?? {}).map((name) => `feedback.ranges.${name}`),
    ];
    for (const name of names) if (!usedRanges.has(name)) problems.push(`vocabulary range ${name} is not used by any schema`);
    // Every list is bound, so a newly published list cannot be forgotten.
    for (const namespace of Object.keys(collectIds(files).lists)) {
      if (!boundLists.has(namespace) && !(namespace in UNBOUND_LISTS)) {
        problems.push(`vocabulary list ${namespace} is not used by any schema (bind it with x-vocabulary or x-vocabulary-keys)`);
      }
    }
  }

  // Every request body that carries vocabulary values carries the version.
  const deref = (node) => (isMap(node) && typeof node.$ref === 'string' ? resolveRef(doc, node.$ref) : node);
  for (const [route, item] of Object.entries(doc?.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const schema = deref(deref(item?.[method]?.requestBody)?.content?.[JSON_MEDIA_TYPE]?.schema);
      if (!isMap(schema)) continue;
      if (!usesVocabulary(doc, schema)) continue;
      const version = deref(schema.properties?.vocabulary_version);
      if (!isMap(version) || version['x-vocabulary-version'] !== true || !(schema.required ?? []).includes('vocabulary_version')) {
        problems.push(`${method.toUpperCase()} ${route}: request carries vocabulary values but no required vocabulary_version`);
      }
    }
  }
  return problems;
}

function usesVocabulary(doc, root) {
  const seen = new Set();
  const walk = (schema) => {
    if (!isMap(schema)) return false;
    if (typeof schema.$ref === 'string') {
      if (seen.has(schema.$ref)) return false;
      seen.add(schema.$ref);
      return walk(resolveRef(doc, schema.$ref));
    }
    if (['x-vocabulary', 'x-vocabulary-range', 'x-vocabulary-keys', 'x-vocabulary-max-items'].some((k) => k in schema)) return true;
    const children = [
      ...Object.values(isMap(schema.properties) ? schema.properties : {}),
      ...(schema.items ? [schema.items] : []),
      ...['oneOf', 'anyOf'].flatMap((k) => (Array.isArray(schema[k]) ? schema[k] : [])),
    ];
    return children.some(walk);
  };
  return walk(root);
}

/**
 * Compiles the component schemas with ajv (JSON Schema 2020-12, strict mode,
 * so a misspelt keyword fails) and returns `validate(name, value)`, which
 * returns ajv's errors or an empty list. Tests use it to show the schemas
 * accept and reject what the specification says. The date formats here are
 * simple regular expressions; generators use proper format validators.
 */
export function compileComponentSchemas(doc) {
  // strictRequired is off because `not: { required: [...] }` (two fields
  // that exclude each other) names properties outside its own subschema.
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
  for (const keyword of EXTENSION_KEYWORDS) ajv.addKeyword(keyword);
  ajv.addFormat('date', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  ajv.addFormat('date-time', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/);
  const schemas = JSON.parse(JSON.stringify(doc.components?.schemas ?? {}).replaceAll(`"${SCHEMAS_PREFIX}`, '"#/$defs/'));
  const id = 'https://cupmark.invalid/openapi';
  ajv.addSchema({ $id: id, $defs: schemas });
  // Compile every component now, so a bad keyword throws here and not on
  // first use.
  const compiled = {};
  for (const name of Object.keys(schemas)) compiled[name] = ajv.getSchema(`${id}#/$defs/${name}`);
  return (name, value) => {
    const validate = compiled[name];
    if (!validate) throw new Error(`no component schema ${name}`);
    return validate(value) ? [] : validate.errors;
  };
}

/**
 * The CSV export (task M1-T6, ADR 0017). Its header is pinned twice: as
 * `x-csv-columns` (and `x-csv-item-types`) on the `text/csv` Media Type
 * Object of the 200 response, and as the lines `columns: a,b,c` and
 * `item_types: a,b,c` plus a column table in the operation description. The
 * extensions sit on the Media Type Object, not on the schema, so the raw body
 * stays exactly `{ type: string, contentMediaType: text/csv }` and the schema
 * keyword allowlist is untouched.
 *
 * Each item type flattens one component schema (or, for label photos, which
 * have no response schema, a fixed column list). Flattening: a scalar or an
 * array of ids is one column under its property name; an object named in
 * `wrappers` adds its fields without a prefix; an object with
 * `x-vocabulary-keys` adds its fields as `<property>_<key>`; any other object
 * is a problem, so a new nested object needs a decision here first.
 */
export const CSV_COLUMNS_KEYWORD = 'x-csv-columns';
export const CSV_ITEM_TYPES_KEYWORD = 'x-csv-item-types';
export const CSV_FREE_TEXT_COLUMN_KEYWORD = 'x-csv-free-text-column';
export const CSV_CURATED_TEXT_COLUMNS_KEYWORD = 'x-csv-curated-text-columns';
export const CSV_ITEM_TYPE_COLUMN = 'item_type';
export const CSV_EXPORT = {
  method: 'get',
  route: '/export',
  code: '200',
  itemTypes: {
    profile: { schema: 'ProfileInput' },
    shelf_entry: { schema: 'ShelfEntry' },
    brew: { schema: 'Brew' },
    recipe: { schema: 'Recipe' },
    // The user-side PHOTO# item (ADR 0016, backend/README.md); no route returns it as JSON.
    label_photo: { columns: ['photo_id', 'bean_id'] },
    // The caller's own feedback (ADR 0043, ADR 0017); no route returns it as JSON. Its columns are
    // the stored fields of POST /feedback (topic and satisfaction are FeedbackRequest's schemas)
    // and the server timestamp; the app version is not exported.
    feedback: { columns: ['created_at', 'topic', 'satisfaction', 'message'] },
    // Since 0.23.0 (ADR 0069 point 8): the caller's contributor code, role and consent, their own
    // submissions (with the typed name and maker, CSV_EXPORT.curatedText) and the photos of those.
    // No route returns a submission as JSON with its text, so these are fixed column lists: the
    // stored fields of POST /contributions and PUT /contributor/consent, and the server's times.
    contributor: { columns: ['contributor_code', 'contributor', 'publication_consent', 'role_granted_at', 'consent_given_at'] },
    contribution: {
      columns: [
        'contribution_id', 'state', 'created_at', 'vocabulary_version', 'bean_id', 'barcode', 'name', 'maker', 'maker_id',
        'attributes_process', 'attributes_roast_level', 'attributes_origin', 'attributes_species', 'attributes_variety',
      ],
    },
    contribution_photo: { columns: ['photo_id', 'contribution_id'] },
    // The caller's own coach ratings (ADR 0117): created_at holds the UTC day only, message the typed reason.
    coach_rating: { columns: ['created_at', 'vocabulary_version', 'coach_surface', 'coach_rating', 'method', 'message'] },
  },
  // Response-only fields of a flattened schema that are not the caller's data, so no column:
  // ShelfEntry.curated_revision is catalogue data joined at read time (ADR 0069 point 7).
  omitted: { shelf_entry: ['curated_revision'] },
  // The one free-text column of the export (ADR 0043, ADR 0117): the feedback message and the coach
  // rating reason of the user's own export, marked on the text/csv media type with `x-free-text: feedback` and
  // `x-csv-free-text-column: <column>`. checkFeedbackText and checkCsvExport fail if the marker is
  // anywhere else, names another column, or the column is filled by another item type.
  freeText: { itemTypes: ['feedback', 'coach_rating'], column: 'message' },
  // The caller's own typed curated text (ADR 0069 point 8): the name and maker of their own
  // submissions, named on the text/csv media type by `x-csv-curated-text-columns`. checkCsvExport
  // and checkCuratedText fail if the list sits anywhere else, names other columns, or another
  // item type fills one of them.
  curatedText: { itemType: 'contribution', columns: ['name', 'maker'] },
  wrappers: ['values', 'parameters', 'rating', 'consent'],
  // Nested objects whose fields take the object's name as a prefix although
  // their keys are not a vocabulary list: the per-bag attribute override
  // (ADR 0052) gives `attribute_overrides_process` and so on.
  prefixed: ['attribute_overrides'],
};
const CSV_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** The columns one component schema flattens to, in schema order. */
export function csvColumnsOf(doc, schemaName, wrappers = CSV_EXPORT.wrappers, prefixed = CSV_EXPORT.prefixed) {
  const columns = [];
  const problems = [];
  const deref = (node) => {
    let current = node;
    for (let i = 0; i < 10 && isMap(current) && typeof current.$ref === 'string'; i += 1) current = resolveRef(doc, current.$ref);
    return current;
  };
  const walk = (schema, prefix, where) => {
    const resolved = deref(schema);
    if (!isMap(resolved) || resolved.type !== 'object' || !isMap(resolved.properties)) {
      problems.push(`${where}: is not an object with properties`);
      return;
    }
    for (const [name, child] of Object.entries(resolved.properties)) {
      const target = deref(child);
      const at = `${where}.${name}`;
      if (isMap(target) && target.type === 'object') {
        if (wrappers.includes(name)) walk(target, prefix, at);
        else if (typeof target['x-vocabulary-keys'] === 'string' || prefixed.includes(name)) walk(target, `${prefix}${name}_`, at);
        else problems.push(`${at}: nested object is neither a CSV wrapper (${wrappers.join(', ')}), nor prefixed (${prefixed.join(', ')}), nor keyed by x-vocabulary-keys`);
        continue;
      }
      if (isMap(target) && target.type === 'array') {
        const item = deref(target.items);
        if (!isMap(item) || item.type !== 'string' || !Array.isArray(item.enum)) {
          problems.push(`${at}: only an array of vocabulary ids can be one CSV column`);
        }
      }
      columns.push(`${prefix}${name}`);
    }
  };
  walk({ $ref: SCHEMAS_PREFIX + schemaName }, '', schemaName);
  return { columns, problems };
}

/** `{ <item type>: [columns] }` as the export's item types flatten, item_type first. */
export function csvExportColumns(doc, exportSpec = CSV_EXPORT) {
  const byType = {};
  const problems = [];
  for (const [type, source] of Object.entries(exportSpec.itemTypes)) {
    const found = source.schema ? csvColumnsOf(doc, source.schema, exportSpec.wrappers, exportSpec.prefixed ?? []) : { columns: [...source.columns], problems: [] };
    problems.push(...found.problems.map((p) => `CSV item type ${type}: ${p}`));
    const omitted = exportSpec.omitted?.[type] ?? [];
    for (const name of omitted) {
      if (!found.columns.includes(name)) problems.push(`CSV item type ${type}: the omitted field ${name} is not a field of ${source.schema ?? 'its columns'}`);
    }
    const columns = [CSV_ITEM_TYPE_COLUMN, ...found.columns.filter((c) => !omitted.includes(c))];
    const duplicates = columns.filter((c, i) => columns.indexOf(c) !== i);
    if (duplicates.length > 0) problems.push(`CSV item type ${type}: duplicate columns ${[...new Set(duplicates)].join(', ')}`);
    byType[type] = columns;
  }
  return { byType, problems };
}

/** A fenced line `<key>: a,b,c` of a description, or undefined (or null if it appears more than once). */
function descriptionList(description, key) {
  const matches = [...String(description ?? '').matchAll(new RegExp(`^${key}: (.*)$`, 'gm'))];
  if (matches.length !== 1) return matches.length === 0 ? undefined : null;
  return matches[0][1].split(',');
}

/** The column table of the description: `| \`column\` | type, type | value |` rows, in order. */
function descriptionTable(description) {
  return [...String(description ?? '').matchAll(/^\| `([a-z0-9_]+)` \| ([a-z_, ]+) \|/gm)].map((m) => ({
    column: m[1],
    itemTypes: m[2].trim().split(/, */),
  }));
}

/**
 * Checks the CSV export: the extensions sit only on the export's text/csv
 * response and are well formed, the description pins the same lists, and the
 * columns are exactly the flattened fields of the exported resources.
 */
export function checkCsvExport(doc, exportSpec = CSV_EXPORT) {
  const problems = [];
  const expectedPath = ['paths', exportSpec.route, exportSpec.method, 'responses', exportSpec.code, 'content', CSV_MEDIA_TYPE];
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((child, i) => walk(child, [...path, i]));
      return;
    }
    if (!isMap(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if ([CSV_COLUMNS_KEYWORD, CSV_ITEM_TYPES_KEYWORD, CSV_FREE_TEXT_COLUMN_KEYWORD, CSV_CURATED_TEXT_COLUMNS_KEYWORD].includes(key) && JSON.stringify(path) !== JSON.stringify(expectedPath)) {
        problems.push(`${pointer(path)}: ${key} is only allowed on the ${CSV_MEDIA_TYPE} response of ${exportSpec.method.toUpperCase()} ${exportSpec.route}`);
      }
      walk(child, [...path, key]);
    }
  };
  walk(doc, []);

  const where = `${exportSpec.method.toUpperCase()} ${exportSpec.route}`;
  const op = doc?.paths?.[exportSpec.route]?.[exportSpec.method];
  const media = op?.responses?.[exportSpec.code]?.content?.[CSV_MEDIA_TYPE];
  if (!isMap(media)) return [...problems, `${where}: no ${exportSpec.code} ${CSV_MEDIA_TYPE} response`];

  const listProblems = (value, keyword) => {
    if (!Array.isArray(value) || value.length === 0) return [`${where}: ${keyword} must be a non-empty list`];
    const found = [];
    for (const name of value) if (typeof name !== 'string' || !CSV_NAME.test(name)) found.push(`${where}: ${keyword} entry ${JSON.stringify(name)} is not snake_case`);
    const duplicates = value.filter((c, i) => value.indexOf(c) !== i);
    if (duplicates.length > 0) found.push(`${where}: ${keyword} repeats ${[...new Set(duplicates)].join(', ')}`);
    return found;
  };
  const columns = media[CSV_COLUMNS_KEYWORD];
  const itemTypes = media[CSV_ITEM_TYPES_KEYWORD];
  const columnProblems = listProblems(columns, CSV_COLUMNS_KEYWORD);
  const typeProblems = listProblems(itemTypes, CSV_ITEM_TYPES_KEYWORD);
  problems.push(...columnProblems, ...typeProblems);
  if (columnProblems.length > 0 || typeProblems.length > 0) return problems;

  if (columns[0] !== CSV_ITEM_TYPE_COLUMN) problems.push(`${where}: the first column must be ${CSV_ITEM_TYPE_COLUMN}`);
  const expectedTypes = Object.keys(exportSpec.itemTypes);
  if (JSON.stringify(itemTypes) !== JSON.stringify(expectedTypes)) {
    problems.push(`${where}: ${CSV_ITEM_TYPES_KEYWORD} must be ${expectedTypes.join(', ')} (CSV_EXPORT in lib/openapi.mjs)`);
  }

  // The one free-text column: the marker names exactly the feedback message and nothing else.
  const free = exportSpec.freeText;
  if (free !== undefined) {
    if (media[FEEDBACK_KEYWORD] !== FEEDBACK_MARKER) problems.push(`${where}: the ${CSV_MEDIA_TYPE} response must carry ${FEEDBACK_KEYWORD}: ${FEEDBACK_MARKER}`);
    if (media[CSV_FREE_TEXT_COLUMN_KEYWORD] !== free.column) {
      problems.push(`${where}: ${CSV_FREE_TEXT_COLUMN_KEYWORD} must be ${free.column}, the one free-text column, got ${JSON.stringify(media[CSV_FREE_TEXT_COLUMN_KEYWORD])}`);
    }
    if (!columns.includes(free.column)) problems.push(`${where}: the free-text column ${free.column} is not in ${CSV_COLUMNS_KEYWORD}`);
    for (const itemType of free.itemTypes) {
      const itemColumns = exportSpec.itemTypes[itemType]?.columns;
      if (!Array.isArray(itemColumns) || !itemColumns.includes(free.column)) problems.push(`${where}: item type ${itemType} does not have the free-text column ${free.column}`);
    }
    for (const [type, source] of Object.entries(exportSpec.itemTypes)) {
      if (!free.itemTypes.includes(type) && (source.columns ?? []).includes(free.column)) problems.push(`${where}: item type ${type} must not fill the free-text column ${free.column}`);
    }
    for (const [type, cols] of Object.entries(csvExportColumns(doc, exportSpec).byType)) {
      if (!free.itemTypes.includes(type) && cols.includes(free.column)) problems.push(`${where}: item type ${type} must not fill the free-text column ${free.column}`);
    }
  } else if (media[CSV_FREE_TEXT_COLUMN_KEYWORD] !== undefined) {
    problems.push(`${where}: ${CSV_FREE_TEXT_COLUMN_KEYWORD} is not allowed here`);
  }

  // The caller's own typed curated text: exactly the columns of CSV_EXPORT.curatedText, filled by
  // its item type alone (and never the feedback column).
  const curated = exportSpec.curatedText;
  if (curated !== undefined) {
    if (JSON.stringify(media[CSV_CURATED_TEXT_COLUMNS_KEYWORD]) !== JSON.stringify(curated.columns)) {
      problems.push(`${where}: ${CSV_CURATED_TEXT_COLUMNS_KEYWORD} must be [${curated.columns.join(', ')}], got ${JSON.stringify(media[CSV_CURATED_TEXT_COLUMNS_KEYWORD])}`);
    }
    if (free !== undefined && curated.columns.includes(free.column)) problems.push(`${where}: the curated text columns must not include the feedback column ${free.column}`);
    const ownColumns = exportSpec.itemTypes[curated.itemType]?.columns;
    const byType = csvExportColumns(doc, exportSpec).byType;
    for (const column of curated.columns) {
      if (!columns.includes(column)) problems.push(`${where}: the curated text column ${column} is not in ${CSV_COLUMNS_KEYWORD}`);
      if (!Array.isArray(ownColumns) || !ownColumns.includes(column)) problems.push(`${where}: item type ${curated.itemType} does not have the curated text column ${column}`);
      for (const [type, cols] of Object.entries(byType)) {
        if (type !== curated.itemType && cols.includes(column)) problems.push(`${where}: item type ${type} must not fill the curated text column ${column}`);
      }
    }
  } else if (media[CSV_CURATED_TEXT_COLUMNS_KEYWORD] !== undefined) {
    problems.push(`${where}: ${CSV_CURATED_TEXT_COLUMNS_KEYWORD} is not allowed here`);
  }

  // The description pins the same lists.
  for (const [key, keyword, value] of [['columns', CSV_COLUMNS_KEYWORD, columns], ['item_types', CSV_ITEM_TYPES_KEYWORD, itemTypes]]) {
    const pinned = descriptionList(op.description, key);
    if (pinned === undefined) problems.push(`${where}: the description has no line "${key}: a,b,c"`);
    else if (pinned === null) problems.push(`${where}: the description has more than one line "${key}: ..."`);
    else if (JSON.stringify(pinned) !== JSON.stringify(value)) problems.push(`${where}: the description's "${key}:" line differs from ${keyword}`);
  }

  // The columns are exactly the flattened fields of the exported resources.
  const { byType, problems: flattenProblems } = csvExportColumns(doc, exportSpec);
  problems.push(...flattenProblems.map((p) => `${where}: ${p}`));
  const derived = new Set(Object.values(byType).flat());
  const missing = [...derived].filter((c) => !columns.includes(c));
  const extra = columns.filter((c) => !derived.has(c));
  if (missing.length > 0) problems.push(`${where}: ${CSV_COLUMNS_KEYWORD} lacks the field columns ${missing.join(', ')}`);
  if (extra.length > 0) problems.push(`${where}: ${CSV_COLUMNS_KEYWORD} has columns no exported resource has: ${extra.join(', ')}`);

  // The description table lists every column, in order, with the item types that fill it.
  const table = descriptionTable(op.description);
  if (JSON.stringify(table.map((row) => row.column)) !== JSON.stringify(columns)) {
    problems.push(`${where}: the description's column table does not list ${CSV_COLUMNS_KEYWORD} in order`);
  }
  for (const row of table) {
    const filledBy = expectedTypes.filter((type) => byType[type]?.includes(row.column));
    if (JSON.stringify(row.itemTypes) !== JSON.stringify(filledBy)) {
      problems.push(`${where}: the column table says ${row.column} is filled by ${row.itemTypes.join(', ')}, the schemas say ${filledBy.join(', ')}`);
    }
  }
  return problems;
}

/**
 * The roaster's description (ADR 0076) is exactly the marked, read-only string
 * of LONG_FREE_TEXT; no other schema, parameter or body has a property or
 * parameter of that name; and its schema is referenced only by the 200 answer
 * of GET on LONG_FREE_TEXT.route, so no list, request or export reaches it.
 */
export function checkRoasterDescription(doc) {
  const problems = [];
  const { schema, property, source, maxLength, route } = LONG_FREE_TEXT;
  const node = doc?.components?.schemas?.[schema]?.properties?.[property];
  const expected = { type: 'string', minLength: 1, maxLength, readOnly: true, [FREE_TEXT_KEYWORD]: source };
  if (!isMap(node) || Object.entries(expected).some(([key, value]) => node[key] !== value)) {
    problems.push(`${LONG_FREE_TEXT_POINTER}: must be ${JSON.stringify(expected)}`);
  }
  if (doc?.components?.schemas?.[schema]?.required?.includes(property)) problems.push(`${LONG_FREE_TEXT_POINTER}: must stay optional`);
  const allowedRef = ['paths', route, 'get', 'responses', '200', 'content', JSON_MEDIA_TYPE, 'schema'];
  const walk = (value, path) => {
    if (Array.isArray(value)) value.forEach((child, i) => walk(child, [...path, i]));
    if (!isMap(value)) return;
    if (value.$ref === SCHEMAS_PREFIX + schema && JSON.stringify(path) !== JSON.stringify(allowedRef)) {
      problems.push(`${pointerOf(path)}: ${schema} is only the answer of GET ${route}, it carries ${property}`);
    }
    const names = [...(isMap(value.properties) ? Object.keys(value.properties) : []), ...(typeof value.in === 'string' ? [value.name] : [])];
    if (names.some((name) => typeof name === 'string' && toSnakeCase(name) === property) && pointerOf(path) !== `#/components/schemas/${schema}`) {
      problems.push(`${pointerOf(path)}: ${property} is allowed only on ${schema}`);
    }
    for (const [key, child] of Object.entries(value)) walk(child, [...path, key]);
  };
  walk(doc, []);
  return problems;
}

/**
 * 5. Tutorial step texts (ADR 0092, since 0.34.0): the operator writes them on the
 *    admin page; the app only reads them. Response-only free text with
 *    `x-free-text-from: tutorial`, on exactly one component string schema,
 *    TutorialText, whose maxLength is the limit of contracts/reference/tutorial-rules.v1.json
 *    (read from there, not copied). It is referenced only by TutorialStep.text_en and
 *    TutorialStep.text_de, and only the answer of GET /tutorials reaches it.
 *    checkTutorialTexts fails if the marker value sits anywhere else, if a property
 *    of those names sits anywhere else, or if anything else reaches the schema.
 */
export const TUTORIAL_TEXT = {
  schema: 'TutorialText',
  source: 'tutorial',
  holder: 'TutorialStep',
  properties: ['text_en', 'text_de'],
  route: '/tutorials',
  operationId: 'getTutorials',
};
export const loadTutorialMaxLength = () => JSON.parse(readFileSync(join(CONTRACTS_DIR, 'reference', 'tutorial-rules.v1.json'), 'utf8')).max_length;

export function checkTutorialTexts(doc, maxLength = loadTutorialMaxLength()) {
  const problems = [];
  const { schema: name, source, holder, properties, route, operationId } = TUTORIAL_TEXT;
  const own = `#/components/schemas/${name}`;
  const holderPath = `#/components/schemas/${holder}`;
  const node = doc?.components?.schemas?.[name];
  const expected = { type: 'string', minLength: 1, maxLength, readOnly: true, [FREE_TEXT_KEYWORD]: source };
  if (!isMap(node) || Object.entries(expected).some(([key, value]) => node[key] !== value) ||
      Object.keys(node).some((key) => key !== 'description' && !(key in expected))) {
    problems.push(`${own}: must be a string with ${JSON.stringify(expected)} (the limit is the one of tutorial-rules.v1.json)`);
  }
  const holderSchema = doc?.components?.schemas?.[holder];
  for (const property of properties) {
    const child = holderSchema?.properties?.[property];
    if (!isMap(child) || child.$ref !== SCHEMAS_PREFIX + name || Object.keys(child).some((key) => !['$ref', 'description'].includes(key))) {
      problems.push(`${holderPath}/properties/${property}: must be exactly a $ref to ${own}`);
    }
    if (!(holderSchema?.required ?? []).includes(property)) problems.push(`${holderPath}: ${property} must be required`);
  }
  const walk = (value, path) => {
    if (Array.isArray(value)) value.forEach((child, i) => walk(child, [...path, i]));
    if (!isMap(value)) return;
    const at = pointerOf(path);
    if (value[FREE_TEXT_KEYWORD] === source && at !== own) problems.push(`${at}: ${FREE_TEXT_KEYWORD}: ${source} is only allowed on ${own}`);
    if (value.$ref === SCHEMAS_PREFIX + name && !properties.some((property) => at === `${holderPath}/properties/${property}`)) {
      problems.push(`${at}: ${name} is referenced only by ${holder}.${properties.join(' and ')}`);
    }
    if (isMap(value.properties)) {
      for (const property of Object.keys(value.properties)) {
        if (properties.includes(property) && at !== holderPath) problems.push(`${at}: the property ${property} is allowed only on ${holder}`);
      }
    }
    for (const [key, child] of Object.entries(value)) walk(child, [...path, key]);
  };
  walk(doc, []);
  // Only the answer of GET /tutorials reaches the text.
  const reaches = (start) => {
    const seen = new Set();
    let found = false;
    const visit = (value) => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (isMap(value)) {
        for (const [key, child] of Object.entries(value)) {
          if (key === '$ref' && typeof child === 'string') {
            if (child === SCHEMAS_PREFIX + name) found = true;
            if (seen.has(child)) continue;
            seen.add(child);
            const target = resolveRef(doc, child);
            if (target !== undefined) visit(target);
          } else visit(child);
        }
      }
    };
    visit(start);
    return found;
  };
  for (const [path, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    for (const method of HTTP_METHODS) {
      const op = item?.[method];
      if (!isMap(op)) continue;
      const allowed = path === route && method === 'get' && op.operationId === operationId;
      if (!allowed && op.responses !== undefined && reaches(op.responses)) problems.push(`${method.toUpperCase()} ${path}: its responses reach ${name}; only GET ${route} (${operationId}) may return it`);
    }
  }
  for (const [responseName, value] of Object.entries(isMap(doc?.components?.responses) ? doc.components.responses : {})) {
    if (reaches(value)) problems.push(`components.responses.${responseName}: reaches ${name}`);
  }
  return [...new Set(problems)];
}

/**
 * The sealed memory of a brew step (ADR 0115, since 0.54.0). Fails if
 * - `x-free-text: brew_memory` or `x-free-text-from: sealed_memory` sits anywhere but on its field of BREW_MEMORY,
 *   or the field loses it;
 * - a field is not a string with minLength 1, BREW_MEMORY.maxLength and exactly BREW_MEMORY.pattern, carries enum,
 *   format or contentMediaType, or is required; the response field is not readOnly;
 * - anything but the JSON body of POST /coach/brew_steps reaches the request field, or anything but its 200 answer
 *   reaches the response field.
 */
export function checkBrewMemory(doc) {
  const problems = [];
  const { property, maxLength, pattern, route, method } = BREW_MEMORY;
  const sides = [
    { holder: BREW_MEMORY.request, key: FEEDBACK_KEYWORD, value: BREW_MEMORY_MARKER, refused: ['readOnly', FREE_TEXT_KEYWORD] },
    { holder: BREW_MEMORY.response, key: FREE_TEXT_KEYWORD, value: BREW_MEMORY_SOURCE, refused: [FEEDBACK_KEYWORD] },
  ];
  for (const side of sides) {
    const expected = `components/schemas/${side.holder}/properties/${property}`;
    const marked = [];
    const scan = (node, path) => {
      if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
      else if (isMap(node)) {
        if (node[side.key] === side.value) marked.push(path.join('/'));
        for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
      }
    };
    scan(doc, []);
    if (!marked.includes(expected)) problems.push(`${expected}: must carry ${side.key}: ${side.value}`);
    for (const where of marked) {
      if (where !== expected) problems.push(`${where}: ${side.key}: ${side.value} is allowed only on ${expected}`);
    }
    const node = doc?.components?.schemas?.[side.holder]?.properties?.[property];
    if (!isMap(node)) problems.push(`${expected}: missing (the sealed memory of ADR 0115)`);
    else {
      if (node.type !== 'string') problems.push(`${expected}: the memory is a string`);
      if (node.minLength !== 1) problems.push(`${expected}: the memory needs minLength 1`);
      if (node.maxLength !== maxLength) problems.push(`${expected}: the memory needs maxLength ${maxLength}`);
      if (node.pattern !== pattern) problems.push(`${expected}: the memory needs exactly the pattern ${pattern}`);
      for (const key of ['enum', 'format', 'contentMediaType', ...side.refused]) {
        if (key in node) problems.push(`${expected}: the memory takes no ${key}`);
      }
      if (side.holder === BREW_MEMORY.response && node.readOnly !== true) problems.push(`${expected}: the returned memory needs readOnly: true`);
    }
    if ((doc?.components?.schemas?.[side.holder]?.required ?? []).includes(property)) {
      problems.push(`components/schemas/${side.holder}: ${property} must stay optional`);
    }
  }

  const requestSchema = SCHEMAS_PREFIX + BREW_MEMORY.request;
  const responseSchema = SCHEMAS_PREFIX + BREW_MEMORY.response;
  // Which of the two holders a node reaches through $ref.
  const reaches = (start) => {
    const seen = new Set();
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!isMap(value)) return;
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') {
          if (seen.has(child)) continue;
          seen.add(child);
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
        } else walk(child);
      }
    };
    walk(start);
    return seen;
  };
  const check = (node, where, allowed) => {
    const found = reaches(node);
    for (const schema of [requestSchema, responseSchema]) {
      if (found.has(schema) && schema !== allowed) problems.push(`${where}: reaches ${schema}, so the memory; only ${method.toUpperCase()} ${route} takes and returns it`);
    }
  };
  for (const [path, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    if (!isMap(item)) continue;
    check(item.parameters, `${path} parameters`);
    for (const verb of HTTP_METHODS) {
      const op = item[verb];
      if (!isMap(op)) continue;
      const own = path === route && verb === method;
      const where = `${verb.toUpperCase()} ${path}`;
      check(op.requestBody, `${where} request body`, own ? requestSchema : undefined);
      check(op.parameters, `${where} parameters`);
      check(op.callbacks, `${where} callbacks`);
      for (const [status, response] of Object.entries(isMap(op.responses) ? op.responses : {})) {
        check(response, `${where} ${status}`, own && status === '200' ? responseSchema : undefined);
      }
    }
  }
  for (const kind of ['responses', 'requestBodies', 'parameters', 'callbacks']) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) check(value, `components.${kind}.${name}`);
  }
  for (const [name, item] of Object.entries(isMap(doc?.webhooks) ? doc.webhooks : {})) check(item, `webhooks.${name}`);
  return [...new Set(problems)];
}

/**
 * 6. The AI coach's answer text (ADR 0078 and its addendum of 2026-12-09, section 4; M15-T4, since 0.35.0):
 *    written by the model on the server from ids and numbers, response only. It is the string schema
 *    CoachAnswerText, marked `x-free-text-from: model_generated`, readOnly, at most COACH_TEXT_MAX_LENGTH
 *    characters. It is referenced only by CoachExplanation.text and, since 0.45.0, CoachShopExplanation.text and, since 0.46.0, CoachBrewStep.text, and only the
 *    answers of POST /coach/explanations, POST /coach/shop_explanations and POST /coach/brew_steps reach it (no request, no other response, no component response). The marker value and a property
 *    called `text` on CoachExplanation only exist there. checkCoachText fails on a copy where any of this is
 *    different. The generic rules of lintSchemas (readOnly, bounded maxLength) and findRequestFreeText
 *    (nothing a request reaches) apply as well.
 */
export const COACH_TEXT = {
  schema: 'CoachAnswerText',
  source: 'model_generated',
  holder: 'CoachExplanation',
  property: 'text',
  route: '/coach/explanations',
  method: 'post',
  operationId: 'postCoachExplanation',
  // Since 0.45.0 (the coach in a shop): the same text schema in a second answer, on a second route.
  more: [
    { holder: 'CoachShopExplanation', route: '/coach/shop_explanations', method: 'post', operationId: 'postCoachShopExplanation' },
    // Since 0.46.0 (Help me brew): the third answer.
    { holder: 'CoachBrewStep', route: '/coach/brew_steps', method: 'post', operationId: 'postCoachBrewStep' },
  ],
};

export function checkCoachText(doc) {
  const problems = [];
  const { schema: name, source, property } = COACH_TEXT;
  const holders = [COACH_TEXT, ...COACH_TEXT.more];
  const own = `#/components/schemas/${name}`;
  const node = doc?.components?.schemas?.[name];
  const expected = { type: 'string', minLength: 1, maxLength: COACH_TEXT_MAX_LENGTH, readOnly: true, [FREE_TEXT_KEYWORD]: source };
  if (!isMap(node) || Object.entries(expected).some(([key, value]) => node[key] !== value) ||
      Object.keys(node).some((key) => key !== 'description' && !(key in expected))) {
    problems.push(`${own}: must be a string with ${JSON.stringify(expected)}`);
  }
  const holderPaths = new Set();
  for (const { holder } of holders) {
    const holderPath = `#/components/schemas/${holder}`;
    holderPaths.add(`${holderPath}/properties/${property}`);
    const holderSchema = doc?.components?.schemas?.[holder];
    const child = holderSchema?.properties?.[property];
    if (!isMap(child) || child.$ref !== SCHEMAS_PREFIX + name || Object.keys(child).some((key) => !['$ref', 'description'].includes(key))) {
      problems.push(`${holderPath}/properties/${property}: must be exactly a $ref to ${own}`);
    }
    if ((holderSchema?.required ?? []).includes(property)) problems.push(`${holderPath}: ${property} must stay optional (absent when the topic is not_coffee)`);
  }
  const walk = (value, path) => {
    if (Array.isArray(value)) value.forEach((item, i) => walk(item, [...path, i]));
    if (!isMap(value)) return;
    const at = pointerOf(path);
    if (value[FREE_TEXT_KEYWORD] === source && at !== own) problems.push(`${at}: ${FREE_TEXT_KEYWORD}: ${source} is only allowed on ${own}`);
    if (value.$ref === SCHEMAS_PREFIX + name && !holderPaths.has(at)) {
      problems.push(`${at}: ${name} is referenced only by ${holders.map((h) => `${h.holder}.${property}`).join(' and ')}`);
    }
    for (const [key, item] of Object.entries(value)) walk(item, [...path, key]);
  };
  walk(doc, []);
  // Only the answers of the coach routes reach the text.
  const reaches = (start) => {
    const seen = new Set();
    let found = false;
    const visit = (value) => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (isMap(value)) {
        for (const [key, item] of Object.entries(value)) {
          if (key === '$ref' && typeof item === 'string') {
            if (item === SCHEMAS_PREFIX + name) found = true;
            if (seen.has(item)) continue;
            seen.add(item);
            const target = resolveRef(doc, item);
            if (target !== undefined) visit(target);
          } else visit(item);
        }
      }
    };
    visit(start);
    return found;
  };
  for (const [path, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    for (const method of HTTP_METHODS) {
      const op = item?.[method];
      if (!isMap(op)) continue;
      const allowed = holders.some((h) => path === h.route && method === h.method && op.operationId === h.operationId);
      if (!allowed && reaches(op)) {
        problems.push(`${method.toUpperCase()} ${path}: reaches ${name}; only ${holders.map((h) => `${h.method.toUpperCase()} ${h.route} (${h.operationId})`).join(', ')} may return it`);
      }
      if (allowed) {
        if (reaches(op.requestBody) || reaches(op.parameters)) problems.push(`${method.toUpperCase()} ${path}: a request reaches ${name}`);
      }
    }
  }
  for (const [responseName, value] of Object.entries(isMap(doc?.components?.responses) ? doc.components.responses : {})) {
    if (reaches(value)) problems.push(`components.responses.${responseName}: reaches ${name}`);
  }
  return [...new Set(problems)];
}

/**
 * The paid-tier marker (M19-T17, contract 0.38.0): an operation may carry `x-cupmark-entitlement: paid`, and
 * `paid` is the only value; the marker may sit on an operation only. An operation without it is free.
 */
export const ENTITLEMENT_KEYWORD = 'x-cupmark-entitlement';
export const ENTITLEMENT_VALUES = ['paid'];

export function checkEntitlementMarker(doc) {
  const problems = [];
  const found = (value, where) => {
    if (!isMap(value)) return;
    for (const [key, v] of Object.entries(value)) {
      if (key === ENTITLEMENT_KEYWORD) problems.push(`${where}: ${ENTITLEMENT_KEYWORD} is allowed on an operation only`);
      else if (isMap(v)) found(v, `${where}.${key}`);
      else if (Array.isArray(v)) v.forEach((x, i) => found(x, `${where}.${key}[${i}]`));
    }
  };
  found(doc.components, 'components');
  for (const [route, item] of Object.entries(isMap(doc.paths) ? doc.paths : {})) {
    for (const [key, op] of Object.entries(isMap(item) ? item : {})) {
      if (key === ENTITLEMENT_KEYWORD) problems.push(`path ${route}: ${ENTITLEMENT_KEYWORD} is allowed on an operation only`);
      if (!HTTP_METHODS.includes(key) || !isMap(op)) continue;
      const where = `${key.toUpperCase()} ${route}`;
      if (op[ENTITLEMENT_KEYWORD] !== undefined && !ENTITLEMENT_VALUES.includes(op[ENTITLEMENT_KEYWORD])) {
        problems.push(`${where}: ${ENTITLEMENT_KEYWORD} must be one of ${ENTITLEMENT_VALUES.join(', ')}`);
      }
      for (const [k, v] of Object.entries(op)) {
        if (k !== ENTITLEMENT_KEYWORD) found({ [k]: v }, where);
      }
    }
  }
  return problems;
}

/** All checks together, as used by bin/lint-openapi.mjs. */
export function checkOpenApi(doc, context) {
  const problems = [
    ...checkStructure(doc),
    ...lintSchemas(doc),
    ...findRequestFreeText(doc),
    ...checkResponseOnlyFields(doc),
    ...checkPickFlowRequests(doc),
    ...checkPickFlowResponses(doc),
    ...checkFeedbackText(doc),
    ...checkCuratedText(doc),
    ...checkOperatorText(doc),
    ...checkAwinText(doc, [...AWIN_TEXT, ...AWIN_BAG_TEXT]),
    ...checkBrewQuestion(doc),
    ...checkBrewMemory(doc),
    ...checkCoachRating(doc),
    ...checkRoasterDescription(doc),
    ...checkTutorialTexts(doc),
    ...checkCoachText(doc),
    ...findIdentityFields(doc),
    ...findAggregateCounters(doc),
    ...checkVocabularyBindings(doc, context),
    ...checkCsvExport(doc),
    ...checkEntitlementMarker(doc),
  ];
  try {
    compileComponentSchemas(doc);
  } catch (error) {
    problems.push(`schemas do not compile as JSON Schema 2020-12: ${error.message}`);
  }
  return problems;
}
