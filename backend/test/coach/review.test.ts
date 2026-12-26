// What is left of the coach's session records (ADR 0117), end to end on one in-memory table: the
// real profile repository, the real coach repository and the real review store, the coach function's
// handler and the API function's router (PUT /profile, GET /profile, GET /export, DELETE /account)
// and a fake model. No coach route writes a record; the records of before are still deleted on the
// flag turned off and with the account. Made-up ids only; nothing reaches AWS.
import { describe, expect, it } from 'vitest';
import { s3DeletionLogStore } from '../../src/account/deletion-log.ts';
import { cognitoUserDirectory } from '../../src/account/user-pool.ts';
import { createApi } from '../../src/api/router.ts';
import { createCoachApi } from '../../src/coach/api.ts';
import type { CoachLogEntry } from '../../src/coach/api.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import { CoachReviewRepository } from '../../src/repository/coach-review-repository.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, CoachRepository, PREFIX, Repository, profileKey } from '../../src/repository/index.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { verifiedUserId } from '../events.ts';
import { FakeUserPool, VersionedBucket } from '../s3-fakes.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, testSigner } from '../api/helpers.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { SHOP_PATH, fullShopRequest, shopReply } from './abuse-support.ts';
import { GOOD_TEXT_EN, answerText, captureOutput, espressoRequest, goodAnswer, testConfig } from './support.ts';
import { contributorDeps } from '../api/contributor-support.ts';

const TABLE = 'cupmark-test-main';
const T0 = Date.parse('2026-12-14T10:00:00.000Z');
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

function world(options: { log?: boolean } = {}) {
  const table = new ConditionTable();
  const uuid = uuids('dddddddd');
  let clock = T0;
  const now = (): Date => new Date(clock);
  const repository = new Repository({ client: table.client, tableName: TABLE, now, newReviewKey: uuids('aaaaaaaa') });
  const config = testConfig();
  const coachStore = new CoachRepository({ client: table.client, tableName: TABLE, config, sleep: () => Promise.resolve() });
  const reviewStore = new CoachReviewRepository({ client: table.client, tableName: TABLE, newId: uuids('bbbbbbbb') });
  const model = new FakeModel();
  const coachLogs: CoachLogEntry[] = [];
  const coachApi = createCoachApi({
    coach: {
      config,
      enabled: () => Promise.resolve(true),
      store: coachStore,
      model,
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
    coachReview: reviewStore, contributors: contributorDeps(),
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
    advance: (ms = NEXT_REQUEST_MS) => {
      clock += ms;
    },
    now,
    async profile(sub: string, consent: Consent): Promise<number> {
      const response = await appApi(apiEvent('PUT', '/profile', { sub, json: { locale: 'en', consent: { contribute_to_aggregates: false, ...consent } } }));
      return response.statusCode ?? 0;
    },
    async askAt(path: string, sub: string, body: unknown): Promise<number> {
      const response = await coachApi(apiEvent('POST', path, { sub, json: body }));
      return response.statusCode ?? 0;
    },
    async ask(sub: string): Promise<number> {
      return this.askAt('/coach/explanations', sub, espressoRequest());
    },
    /** Puts `count` records under the person's review key, as the writer of before ADR 0117 left them. */
    seed(sub: string, count: number): void {
      const key = String(table.get(profileKey(verifiedUserId(sub)).pk, 'PROFILE')?.[COACH_REVIEW_KEY_ATTRIBUTE]);
      for (let n = 0; n < count; n += 1) {
        const id = uuid();
        table.put({ pk: `${PREFIX.coachReview}${key}`, sk: `REC#2026-12-14#${id}`, gsi1pk: 'COACH_REVIEW#ALL', gsi1sk: `2026-12-14#${id}`, type: 'COACH_REVIEW', day: '2026-12-14', outcome: 'answered', text: GOOD_TEXT_EN });
      }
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

describe('no coach route writes a session record (ADR 0117)', () => {
  it('with the review flag on, answered, dropped and not_coffee answers write nothing under COACH_REVIEW#', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    // The profile holds a review key, the one thing a record would have needed.
    expect(w.reviewKeyOf(ALICE_SUB)).toBeDefined();
    expect(await w.ask(ALICE_SUB)).toBe(200);
    w.advance();
    w.model.text = `${goodAnswer()} trailing`;
    expect(await w.ask(ALICE_SUB)).toBe(502);
    w.advance();
    w.model.text = answerText({ topic: 'not_coffee', change_ids: [], text: 'Something about football.' });
    expect(await w.ask(ALICE_SUB)).toBe(200);
    expect(w.reviewItems()).toEqual([]);
    expect(JSON.stringify([...w.table.items.values()])).not.toContain('football');
    expect(w.coachLogs.map((line) => line.outcome)).toEqual(['answered', 'unusable_answer', 'answered'].map((outcome, index) => (index === 2 ? 'not_coffee' : outcome)));
  });

  it('the shop and brew step routes write none either', async () => {
    // The first step of a brew: no session yet, so the route starts one.
    const brewStep = { vocabulary_version: 7, language: 'en', method: 'espresso', step: 'warm_up', step_index: 0, step_total: 6, elapsed_seconds: 0, dose_dg: 180, water_g: 36, water_temp_c: 93, grind_normalised: 3, brew_time_s: 28, question: 'What should I watch for here?' };
    const brewReply = answerText({ topic: 'preparation', text: 'Let the machine and the cup warm up fully before you start, so the coffee keeps its heat and the shot tastes even.' });
    for (const [path, body, reply] of [
      [SHOP_PATH, fullShopRequest(), shopReply()],
      ['/coach/brew_steps', brewStep, brewReply],
    ] as const) {
      const w = world();
      await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
      w.model.text = reply;
      expect(await w.askAt(path, ALICE_SUB, body), path).toBe(200);
      expect(w.reviewItems(), path).toEqual([]);
    }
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

  it('is never served or exported, nor is a record: GET /profile and GET /export hold the flag alone', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.seed(ALICE_SUB, 1);
    const reviewKey = String(w.reviewKeyOf(ALICE_SUB));
    const profile = await w.app('GET', '/profile');
    expect(profile.statusCode).toBe(200);
    const exported = await w.app('GET', '/export');
    expect(exported.statusCode).toBe(200);
    for (const body of [String(profile.body), String(exported.body)]) {
      expect(body).not.toContain(reviewKey);
      expect(body).not.toContain(COACH_REVIEW_KEY_ATTRIBUTE);
      expect(body).not.toContain(GOOD_TEXT_EN);
    }
    expect(String(profile.body)).toContain('"coach_review":true');
  });
});

describe('deletion of the records (M15-T19)', () => {
  it('turning the flag off deletes all the person’s records at once and replaces the review key; others keep theirs', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(BOB_SUB, { ai_coach: true, coach_review: true });
    w.seed(ALICE_SUB, 3);
    w.seed(BOB_SUB, 1);
    const oldKey = w.reviewKeyOf(ALICE_SUB);
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(3);
    const bobBefore = JSON.stringify(w.recordsOf(BOB_SUB));

    expect(await w.profile(ALICE_SUB, { ai_coach: true, coach_review: false })).toBe(200);
    expect(w.reviewItems().filter((item) => item.pk === `COACH_REVIEW#${String(oldKey)}`)).toEqual([]);
    const newKey = w.reviewKeyOf(ALICE_SUB);
    expect(typeof newKey).toBe('string');
    expect(newKey).not.toBe(oldKey);
    expect(JSON.stringify(w.recordsOf(BOB_SUB))).toBe(bobBefore);

    // On again: the old key stays retired.
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    expect(w.reviewKeyOf(ALICE_SUB)).toBe(newKey);
  });

  it('account deletion deletes the records too, before the profile with their key goes; others keep theirs', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(BOB_SUB, { ai_coach: true, coach_review: true });
    w.seed(ALICE_SUB, 1);
    w.seed(BOB_SUB, 1);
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
    w.seed(ALICE_SUB, 1);
    // The API function with a review store whose first deletion fails.
    const broken = createApi({
      store: new Repository({ client: w.table.client, tableName: TABLE, now: w.now }),
      coachReview: { deleteAllOf: () => (fail ? Promise.reject(Object.assign(new Error('x'), { name: 'DeletionIncompleteError' })) : w.reviewStore.deleteAllOf(ALICE)) }, contributors: contributorDeps(),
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

  it('records stay for every other write: the flag on or left out deletes nothing', async () => {
    const w = world();
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    w.seed(ALICE_SUB, 2);
    await w.profile(ALICE_SUB, { ai_coach: true, coach_review: true });
    await w.profile(ALICE_SUB, { ai_coach: false });
    expect(w.recordsOf(ALICE_SUB)).toHaveLength(2);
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
      w.seed(ALICE_SUB, 1);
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
