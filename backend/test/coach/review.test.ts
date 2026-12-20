// The coach's session records (M15-T19; ADR 0078 addendum of 2026-12-09, section 7), end to end
// on one in-memory table: the real profile repository, the real coach repository and the real
// review store, the coach function's handler (POST /coach/explanations) and the API function's
// router (PUT /profile, GET /profile, GET /export, DELETE /account), the review switch read through
// a fake Parameter Store and a fake model. Made-up ids only; nothing reaches AWS.
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import { s3DeletionLogStore } from '../../src/account/deletion-log.ts';
import { cognitoUserDirectory } from '../../src/account/user-pool.ts';
import { createApi } from '../../src/api/router.ts';
import { createCoachApi } from '../../src/coach/api.ts';
import type { CoachLogEntry } from '../../src/coach/api.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import type { CoachReviewRecords } from '../../src/coach/review.ts';
import { coachReviewSwitch } from '../../src/coffeedb/switch.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import { COACH_REVIEW_TTL_SECONDS, CoachReviewRepository, coachReviewExpiry } from '../../src/repository/coach-review-repository.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, CoachRepository, PREFIX, Repository, profileKey } from '../../src/repository/index.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { verifiedUserId } from '../events.ts';
import { FakeUserPool, VersionedBucket } from '../s3-fakes.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, testSigner } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { GOOD_TEXT_EN, answerText, captureOutput, espressoRequest, goodAnswer, testConfig } from './support.ts';

const TABLE = 'cupmark-test-main';
const T0 = Date.parse('2026-12-14T10:00:00.000Z');
const CAROL_SUB = '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
const ALICE = verifiedUserId(ALICE_SUB);
const USERNAME = 'SignInWithApple_001234.0123456789abcdef0123456789abcdef.0123';
const PHOTO_BUCKET = 'cupmark-dev-photos-000000000000';
const LOG_BUCKET = 'cupmark-dev-deletion-log-000000000000';
const POOL = 'eu-central-1_TestPool01';
/** Long enough that the 3-minute window and the spacing never refuse the next request, and the switch is read again. */
const NEXT_REQUEST_MS = 200_000;

interface Consent {
  readonly ai_coach?: boolean;
  readonly coach_review?: boolean;
}

class FakeModel implements CoachModelClient {
  public readonly calls: CoachModelRequest[] = [];
  public text = goodAnswer();
  public explain(request: CoachModelRequest): Promise<CoachModelResponse> {
    this.calls.push(request);
    return Promise.resolve({ text: this.text, stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300 } });
  }
}

/** Deterministic random-looking version 4 UUIDs. */
function uuids(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`;
}

function world(options: { records?: (real: CoachReviewRepository) => CoachReviewRecords; log?: boolean } = {}) {
  const table = new ConditionTable();
  let clock = T0;
  const now = (): Date => new Date(clock);
  const repository = new Repository({ client: table.client, tableName: TABLE, now, newReviewKey: uuids('aaaaaaaa') });
  const config = testConfig();
  const coachStore = new CoachRepository({ client: table.client, tableName: TABLE, config, sleep: () => Promise.resolve() });
  const reviewStore = new CoachReviewRepository({ client: table.client, tableName: TABLE, newId: uuids('bbbbbbbb') });
  let switchValue: string | undefined = 'on';
  const ssm: Pick<SSMClient, 'send'> = {
    send: (command: GetParameterCommand) => {
      if (command.input.Name !== '/cupmark/dev/coach-review-enabled') return Promise.reject(new Error('another parameter'));
      return switchValue === undefined ? Promise.reject(Object.assign(new Error('missing'), { name: 'ParameterNotFound' })) : Promise.resolve({ Parameter: { Value: switchValue } });
    },
  };
  const model = new FakeModel();
  const coachLogs: CoachLogEntry[] = [];
  const records = options.records?.(reviewStore) ?? reviewStore;
  const coachApi = createCoachApi({
    coach: {
      config,
      enabled: () => Promise.resolve(true),
      store: coachStore,
      model,
      review: { enabled: coachReviewSwitch({ parameterName: '/cupmark/dev/coach-review-enabled', client: ssm, now: () => clock }), records },
    },
    profiles: repository,
    now,
    ...(options.log === false ? {} : { log: (entry: CoachLogEntry) => coachLogs.push(entry) }),
  });
  const photos = new VersionedBucket(PHOTO_BUCKET);
  const deletionLog = new VersionedBucket(LOG_BUCKET);
  const pool = new FakeUserPool(POOL, [USERNAME]);
  const photoStore = s3PhotoDeletionStore(photos.client, PHOTO_BUCKET);
  const logStore = s3DeletionLogStore(deletionLog.client, LOG_BUCKET);
  const users = cognitoUserDirectory(pool.client, POOL);
  const appLogs: LogEntry[] = [];
  const signer = testSigner();
  const appApi = createApi({
    store: repository,
    coachReview: reviewStore,
    cursorSigner: () => Promise.resolve(signer),
    accountDeletion: { ...(photoStore === undefined ? {} : { photos: photoStore }), ...(logStore === undefined ? {} : { deletionLog: logStore }), ...(users === undefined ? {} : { users }) },
    now,
    retryDelayMs: () => 0,
    ...(options.log === false ? {} : { log: (entry: LogEntry) => appLogs.push(entry) }),
  });
  const reviewItems = (): Record<string, unknown>[] => [...table.items.values()].filter((item) => String(item.pk).startsWith(PREFIX.coachReview));
  return {
    table,
    model,
    reviewStore,
    coachLogs,
    appLogs,
    reviewItems,
    setSwitch: (value: string | undefined) => {
      switchValue = value;
    },
    advance: (ms = NEXT_REQUEST_MS) => {
      clock += ms;
    },
    now,
    async profile(sub: string, consent: Consent): Promise<number> {
      const response = await appApi(apiEvent('PUT', '/profile', { sub, json: { locale: 'en', consent: { contribute_to_aggregates: false, ...consent } } }));
      return response.statusCode ?? 0;
    },
    async ask(sub: string, body: unknown = espressoRequest()): Promise<number> {
      const response = await coachApi(apiEvent('POST', '/coach/explanations', { sub, json: body }));
      return response.statusCode ?? 0;
    },
    app: (method: string, path: string, sub = ALICE_SUB) => appApi(apiEvent(method, path, { sub, username: USERNAME })),
    reviewKeyOf(sub: string): unknown {
      return table.get(profileKey(verifiedUserId(sub)).pk, 'PROFILE')?.[COACH_REVIEW_KEY_ATTRIBUTE];
    },
    recordsOf(sub: string): Record<string, unknown>[] {
      const key = table.get(profileKey(verifiedUserId(sub)).pk, 'PROFILE')?.[COACH_REVIEW_KEY_ATTRIBUTE];
      return typeof key === 'string' ? reviewItems().filter((item) => item.pk === `${PREFIX.coachReview}${key}`) : [];
    },
  };
}

describe('a session record is written only with the switch on and the review flag on (M15-T19)', () => {
  it('flag off, absent and on: a record only for on', async () => {
    const w = world();
    expect(await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false })).toBe(200);
    expect(await w.profile(BOB_SUB, { ai_coach: true })).toBe(200);
    expect(await w.profile(CAROL_SUB, { ai_coach: true, coach_review: true })).toBe(200);
    for (const sub of [ALICE_SUB, BOB_SUB, CAROL_SUB]) expect(await w.ask(sub), sub).toBe(200);
    expect(w.reviewItems()).toHaveLength(1);
    expect(w.recordsOf(CAROL_SUB)).toHaveLength(1);
    // No key exists for a person who never set the flag.
    expect(w.reviewKeyOf(ALICE_SUB)).toBeUndefined();
    expect(w.reviewKeyOf(BOB_SUB)).toBeUndefined();
  });

  it('while the switch is off, missing or not exactly `on`, nothing is written whatever the person chose; on, it is', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    for (const value of [undefined, 'off', 'On', ' on', 'on ', 'true', '']) {
      w.setSwitch(value);
      expect(await w.ask(ALICE_SUB), String(value)).toBe(200);
      w.advance();
    }
    expect(w.reviewItems()).toEqual([]);
    w.setSwitch('on');
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewItems()).toHaveLength(1);
  });

  it('turning the switch off stops the records within 60 seconds', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewItems()).toHaveLength(1);
    w.setSwitch('off');
    w.advance(60_000);
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewItems()).toHaveLength(1);
  });

  it('the flag is the one at the time of the request: switched off, the next answer writes nothing', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false });
    w.advance();
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewItems()).toEqual([]);
  });

  it('an answer dropped by a content rule is not in the admin contract\'s closed list: no record, the rule only in the log', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.model.text = goodAnswer({ text: 'Try 90 degrees instead of 93 degrees and grind finer, so the water takes more out of the coffee and the sourness fades.' });
    expect(await w.ask(ALICE_SUB)).toBe(502);
    expect(w.reviewItems()).toEqual([]);
  });

  it('a dropped answer is recorded with its rule and without text; not_coffee with its topic and without text', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.model.text = `${goodAnswer()} trailing`;
    expect(await w.ask(ALICE_SUB)).toBe(502);
    w.advance();
    w.model.text = answerText({ topic: 'not_coffee', change_ids: [], text: 'Something about football.' });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    const byOutcome = Object.fromEntries(w.reviewItems().map((item) => [String(item.outcome), item]));
    expect(byOutcome.unusable_answer).toMatchObject({ answer_rule: 'not_json', units: 5400 });
    expect(byOutcome.unusable_answer).not.toHaveProperty('text');
    expect(byOutcome.unusable_answer).not.toHaveProperty('topic');
    expect(byOutcome.not_coffee).toMatchObject({ topic: 'not_coffee', change_ids: [] });
    expect(byOutcome.not_coffee).not.toHaveProperty('text');
    expect(JSON.stringify(w.reviewItems())).not.toContain('football');
  });

  it('without the flag at the request the store is not even asked', async () => {
    const asked: string[] = [];
    const w = world({ records: (real) => ({ record: (user, entry, now) => (asked.push(entry.outcome), real.record(user, entry, now)), deleteAllOf: (user) => real.deleteAllOf(user) }) });
    w.setSwitch(undefined);
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    w.setSwitch('on');
    w.advance();
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(asked).toEqual([]);
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.advance();
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(asked).toEqual(['answered']);
  });

  it('a failed record write never fails the answer; the log line says so and holds nothing of the record', async () => {
    const w = world({ records: (real) => ({ record: () => Promise.reject(new Error(`down ${GOOD_TEXT_EN}`)), deleteAllOf: (user) => real.deleteAllOf(user) }) });
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.coachLogs.at(-1)).toMatchObject({ outcome: 'answered', review_record: 'failed', status: 200 });
    expect(JSON.stringify(w.coachLogs)).not.toContain('shot');
  });
});

describe('what a record holds (M15-T19)', () => {
  it('the ids and numbers of the request, topic, change ids, answer text, outcome, units and UTC day; TTL 30 days', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.advance(3_600_000 + 17_000);
    expect(await w.ask(ALICE_SUB)).toBe(200);
    const [item] = w.reviewItems();
    const reviewKey = String(w.reviewKeyOf(ALICE_SUB));
    expect(Object.keys(item ?? {}).sort()).toEqual(['change_ids', 'day', 'expires_at', 'gsi1pk', 'gsi1sk', 'outcome', 'pk', 'request', 'sk', 'text', 'topic', 'type', 'units'].sort());
    expect(item).toEqual({
      pk: `COACH_REVIEW#${reviewKey}`,
      sk: 'REC#2026-12-14#bbbbbbbb-0000-4000-8000-000000000001',
      gsi1pk: 'COACH_REVIEW#ALL',
      gsi1sk: '2026-12-14#bbbbbbbb-0000-4000-8000-000000000001',
      type: 'COACH_REVIEW',
      day: '2026-12-14',
      request: espressoRequest(),
      outcome: 'answered',
      topic: 'preparation',
      change_ids: ['grind_finer', 'water_hotter'],
      text: GOOD_TEXT_EN,
      units: 2700,
      // The start of the UTC day plus 30 days: no time of the request (ADR 0078 addendum section 7).
      expires_at: Date.UTC(2026, 11, 14) / 1000 + COACH_REVIEW_TTL_SECONDS,
    });
    expect(COACH_REVIEW_TTL_SECONDS).toBe(30 * 24 * 60 * 60);
    // The day only: no time of the request anywhere in the record.
    expect(JSON.stringify(item)).not.toMatch(/T\d{2}:\d{2}/);
  });

  it('no number or digit run in a record lies within a day of the request time: the TTL is a whole day, the keys hold the day and a random id', async () => {
    const w = world();
    for (const sub of [ALICE_SUB, BOB_SUB]) await w.profile(sub, { ai_coach: true, coach_review: true });
    const asked: number[] = [];
    // Requests at odd times of two days, one just before midnight UTC.
    for (const step of [3_723_456, 37_000_123, 47_000_789]) {
      w.advance(step);
      for (const sub of [ALICE_SUB, BOB_SUB]) {
        asked.push(Math.floor(w.now().getTime() / 1000));
        expect(await w.ask(sub)).toBe(200);
      }
    }
    const items = w.reviewItems();
    expect(items).toHaveLength(6);
    const DAY = 86_400;
    for (const item of items) {
      const expires = Number(item.expires_at);
      expect(expires % DAY).toBe(0);
      expect(expires).toBe(coachReviewExpiry(String(item.day)));
      // At most 30 days after the request.
      expect(expires).toBeLessThanOrEqual(Math.max(...asked) + COACH_REVIEW_TTL_SECONDS);
      // Every number in the item, and every digit run of 9 or more in a key or string (an epoch second or millisecond),
      // as seconds: none within a day of any request time, nor within a day of a request time plus the TTL other than a whole day.
      const numbers: number[] = [];
      const walk = (value: unknown): void => {
        if (typeof value === 'number') numbers.push(value);
        else if (typeof value === 'string') for (const run of value.match(/\d{9,}/g) ?? []) numbers.push(Number(run), Math.floor(Number(run) / 1000));
        else if (Array.isArray(value)) value.forEach(walk);
        else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk);
      };
      walk(item);
      for (const n of numbers) {
        for (const at of asked) {
          expect(Math.abs(n - at), `${String(n)} near ${String(at)}`).toBeGreaterThanOrEqual(DAY);
          if (n !== expires) expect(Math.abs(n - (at + COACH_REVIEW_TTL_SECONDS)), String(n)).toBeGreaterThanOrEqual(DAY);
        }
      }
    }
  });

  it('no record holds the user id (or the username, or anything of the profile); the key is the random review key', async () => {
    const w = world();
    for (const sub of [ALICE_SUB, BOB_SUB, CAROL_SUB]) await w.profile(sub, { ai_coach: true, coach_review: true });
    for (let round = 0; round < 2; round += 1) {
      for (const sub of [ALICE_SUB, BOB_SUB, CAROL_SUB]) expect(await w.ask(sub)).toBe(200);
      w.advance();
    }
    const items = w.reviewItems();
    expect(items).toHaveLength(6);
    const text = JSON.stringify(items);
    for (const sub of [ALICE_SUB, BOB_SUB, CAROL_SUB]) {
      expect(text).not.toContain(sub);
      expect(text).not.toContain(sub.replace(/-/g, ''));
    }
    expect(text).not.toContain('USER#');
    expect(text).not.toContain(USERNAME);
    expect(text).not.toMatch(/brew_id|bean_id|shelf_entry_id|image_id|photo|locale|contribute_to_aggregates/);
    // Three people, three different review keys, none of them a user id.
    const partitions = new Set(items.map((item) => item.pk));
    expect(partitions.size).toBe(3);
    for (const sub of [ALICE_SUB, BOB_SUB, CAROL_SUB]) expect(partitions).toContain(`COACH_REVIEW#${String(w.reviewKeyOf(sub))}`);
  });

  it('the review key is never served or exported: GET /profile and GET /export hold the flag, not the key or a record', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    const reviewKey = String(w.reviewKeyOf(ALICE_SUB));
    const profile = await w.app('GET', '/profile');
    expect(profile.statusCode).toBe(200);
    const exported = await w.app('GET', '/export');
    expect(exported.statusCode).toBe(200);
    for (const body of [String(profile.body), String(exported.body)]) {
      expect(body).not.toContain(reviewKey);
      expect(body).not.toContain(COACH_REVIEW_KEY_ATTRIBUTE);
      expect(body).not.toContain('Your shot');
    }
    expect(String(profile.body)).toContain('"coach_review":true');
  });
});

describe('the review key (M15-T19)', () => {
  it('is created when the flag is first set and kept while it stays on (also by a write without the flag)', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true });
    expect(w.reviewKeyOf(ALICE_SUB)).toBeUndefined();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    const first = w.reviewKeyOf(ALICE_SUB);
    expect(first).toBe('aaaaaaaa-0000-4000-8000-000000000001');
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(ALICE_SUB, { ai_coach: true });
    expect(w.reviewKeyOf(ALICE_SUB)).toBe(first);
  });

  it('a profile whose flag was set before keys existed gets one at its first record, only while the flag is on', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    const pk = profileKey(ALICE).pk;
    const { [COACH_REVIEW_KEY_ATTRIBUTE]: _dropped, ...stored } = w.table.get(pk, 'PROFILE') ?? {};
    expect(_dropped).toBeDefined();
    w.table.put(stored);
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewKeyOf(ALICE_SUB)).toBe('bbbbbbbb-0000-4000-8000-000000000001');
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(1);
  });
});

describe('deletion of the records (M15-T19)', () => {
  it('turning the flag off deletes all the person’s records at once and replaces the review key; others keep theirs', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(BOB_SUB, { ai_coach: true, coach_review: true });
    for (let n = 0; n < 3; n += 1) {
      expect(await w.ask(ALICE_SUB)).toBe(200);
      w.advance();
    }
    expect(await w.ask(BOB_SUB)).toBe(200);
    const oldKey = w.reviewKeyOf(ALICE_SUB);
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(3);
    const bobBefore = JSON.stringify(w.recordsOf(BOB_SUB));

    expect(await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false })).toBe(200);
    expect(w.reviewItems().filter((item) => item.pk === `COACH_REVIEW#${String(oldKey)}`)).toEqual([]);
    const newKey = w.reviewKeyOf(ALICE_SUB);
    expect(typeof newKey).toBe('string');
    expect(newKey).not.toBe(oldKey);
    expect(JSON.stringify(w.recordsOf(BOB_SUB))).toBe(bobBefore);

    // On again: new records go under the new key; the old key stays retired.
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(w.reviewKeyOf(ALICE_SUB)).toBe(newKey);
    w.advance();
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(1);
    expect(w.recordsOf(ALICE_SUB)[0]?.pk).toBe(`COACH_REVIEW#${String(newKey)}`);
  });

  it('account deletion deletes the records too, before the profile with their key goes; others keep theirs', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(BOB_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(await w.ask(BOB_SUB)).toBe(200);
    const aliceKey = String(w.reviewKeyOf(ALICE_SUB));
    expect((await w.app('DELETE', '/account')).statusCode).toBe(204);
    expect(w.reviewItems().filter((item) => item.pk === `COACH_REVIEW#${aliceKey}`)).toEqual([]);
    expect(w.table.keys('USER#' + ALICE_SUB)).toEqual([]);
    expect(w.recordsOf(BOB_SUB)).toHaveLength(1);
    // A repeat is 204 and harmless.
    expect((await w.app('DELETE', '/account')).statusCode).toBe(204);
  });

  it('a failed deletion of the records is 500 and keeps the profile (and so the key) for the retry, which finishes', async () => {
    let fail = true;
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    // The API function with a review store whose first deletion fails.
    const broken = createApi({
      store: new Repository({ client: w.table.client, tableName: TABLE, now: w.now }),
      coachReview: { record: () => Promise.resolve(false), deleteAllOf: () => (fail ? Promise.reject(Object.assign(new Error('x'), { name: 'DeletionIncompleteError' })) : w.reviewStore.deleteAllOf(ALICE)) },
      cursorSigner: () => Promise.resolve(testSigner()),
      accountDeletion: {
        photos: s3PhotoDeletionStore(new VersionedBucket(PHOTO_BUCKET).client, PHOTO_BUCKET) ?? fail_(),
        deletionLog: s3DeletionLogStore(new VersionedBucket(LOG_BUCKET).client, LOG_BUCKET) ?? fail_(),
        users: cognitoUserDirectory(new FakeUserPool(POOL, [USERNAME]).client, POOL) ?? fail_(),
      },
      log: () => undefined,
      retryDelayMs: () => 0,
    });
    expect((await broken(apiEvent('DELETE', '/account', { username: USERNAME }))).statusCode).toBe(500);
    expect(w.table.get(profileKey(ALICE).pk, 'PROFILE')).toBeDefined();
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(1);
    fail = false;
    expect((await broken(apiEvent('DELETE', '/account', { username: USERNAME }))).statusCode).toBe(204);
    expect(w.reviewItems()).toEqual([]);
  });

  it('no record can land after the flag went off, after the key was replaced, or once account deletion began', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    const entry = { request: espressoRequest(), outcome: 'answered' as const, topic: 'preparation' as const, changeIds: ['grind_finer' as const], text: GOOD_TEXT_EN, units: 10 };

    // The flag goes off between the store's profile read and its transaction.
    w.table.beforeTransaction = () => {
      const stored = w.table.get(profileKey(ALICE).pk, 'PROFILE') ?? {};
      w.table.put({ ...stored, values: { locale: 'en', consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: false } } });
    };
    expect(await w.reviewStore.record(ALICE, entry, w.now())).toBe(false);
    expect(w.reviewItems()).toEqual([]);

    // The key is replaced between the read and the transaction (a deletion ran).
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.table.beforeTransaction = () => {
      const stored = w.table.get(profileKey(ALICE).pk, 'PROFILE') ?? {};
      w.table.put({ ...stored, [COACH_REVIEW_KEY_ATTRIBUTE]: 'cccccccc-0000-4000-8000-000000000001' });
    };
    expect(await w.reviewStore.record(ALICE, entry, w.now())).toBe(false);
    expect(w.reviewItems()).toEqual([]);

    // The tombstone is in force (account deletion step 1).
    await new Repository({ client: w.table.client, tableName: TABLE, now: w.now }).markAccountDeleted(ALICE);
    expect(await w.reviewStore.record(ALICE, entry, w.now())).toBe(false);
    expect(w.reviewItems()).toEqual([]);
  });
});

describe('logs (ADR 0078 point 9)', () => {
  it('no log line holds a prompt, an answer, a review key or a user id, through both functions', async () => {
    const w = world({ log: false });
    const output = await captureOutput(async () => {
      await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
      expect(await w.ask(ALICE_SUB)).toBe(200);
      w.advance();
      w.model.text = `${goodAnswer()} trailing`;
      expect(await w.ask(ALICE_SUB)).toBe(502);
      expect(await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false })).toBe(200);
      expect((await w.app('DELETE', '/account')).statusCode).toBe(204);
    });
    expect(output).toContain('"operation":"postCoachExplanation"');
    const prompt = w.model.calls[0];
    expect(prompt).toBeDefined();
    for (const secret of [GOOD_TEXT_EN, 'Your shot', ALICE_SUB, USERNAME, 'aaaaaaaa-0000-4000-8000', 'bbbbbbbb-0000-4000-8000', COACH_REVIEW_KEY_ATTRIBUTE, 'COACH_REVIEW#']) {
      expect(output).not.toContain(secret);
    }
    for (const line of (prompt?.user ?? '').split('\n').filter((part) => part.length > 12)) expect(output).not.toContain(line);
    expect(output).not.toContain((prompt?.system ?? '').slice(0, 60));
  });
});

function fail_(): never {
  throw new Error('test configuration');
}
