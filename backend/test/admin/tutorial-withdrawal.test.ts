// Withdrawing one published tutorial picture (M10-T26a; admin contract 0.11.0, audit/v7). The real admin routes, the real
// TutorialStore on the in-memory table and the app's two read routes over the same table and bucket: the pointer goes, the
// picture route answers 404, GET /tutorials answers the step without the picture under a new revision (a new ETag), the
// draft follows, the object stays, and the audit record holds ids and counts only.
import { describe, expect, it } from 'vitest';
import { getTutorialPicture, getTutorials } from '../../src/api/tutorials.ts';
import type { TutorialsDependencies } from '../../src/api/tutorials.ts';
import { s3TutorialPictureReader } from '../../src/images/tutorial-photo-store.ts';
import { tutorialRevisionKey } from '../../src/repository/keys.ts';
import { seedOf } from '../../src/tutorials/reference.ts';
import { apiEvent } from '../api/helpers.ts';
import { minimalJpeg } from '../images/jpeg-fixtures.ts';
import { PHOTO_BUCKET } from './capture-support.ts';
import { APP_CLAIMS, OPERATOR_CLAIMS, photoWorld } from './tutorial-support.ts';
import type { PhotoWorld } from './tutorial-support.ts';

const STEP = seedOf('v60').find((step) => !step.safety)?.stepId ?? '';
const UNKNOWN = '01JABCDEFGHJKMNPQRSTVWXYZ0';
const OTHER_OPERATOR = { ...OPERATOR_CLAIMS, sub: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' };

const auditItems = (w: PhotoWorld) => [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
const withdrawals = (w: PhotoWorld) => auditItems(w).filter((item) => item.decision_id === 'tutorial_picture_withdrawn');
const route = (method: string, photoId: string) => `/admin/tutorials/${method}/pictures/${photoId}/withdrawal`;

/** Uploads and completes a photo for a step (or the hero, without a step) of `method`'s draft; returns its id. */
async function photo(w: PhotoWorld, method: string, stepId?: string): Promise<string> {
  const id = await w.target(method, stepId === undefined ? {} : { step_id: stepId });
  w.upload(id, minimalJpeg());
  const done = await w.call('POST', `/admin/tutorials/${method}/photos/${id}/complete`);
  if (done.statusCode !== 200) throw new Error(`complete ${String(done.statusCode)}`);
  return id;
}

async function publish(w: PhotoWorld, method: string, expected: number, edit = true): Promise<void> {
  if (edit) await w.edit(method, expected);
  const dry = w.json(await w.call('POST', `/admin/tutorials/${method}/publication/dry_run`, { body: { expected_revision: expected } }));
  const done = await w.call('POST', `/admin/tutorials/${method}/publication`, { body: { expected_revision: expected, confirmation_id: dry.confirmation_id } });
  if (done.statusCode !== 200) throw new Error(`publish ${String(done.statusCode)}`);
}

async function dryRun(w: PhotoWorld, method: string, photoId: string, expected: number, claims: Record<string, unknown> = OPERATOR_CLAIMS): Promise<{ status: number; body: Record<string, unknown> }> {
  const result = await w.call('POST', `${route(method, photoId)}/dry_run`, { body: { expected_revision: expected }, claims: claims as never });
  return { status: result.statusCode ?? 0, body: result.statusCode === 200 ? w.json(result) : {} };
}

async function withdraw(w: PhotoWorld, method: string, photoId: string, expected: number, confirmation: unknown, claims: Record<string, unknown> = OPERATOR_CLAIMS): Promise<number> {
  return (await w.call('POST', route(method, photoId), { body: { expected_revision: expected, confirmation_id: confirmation }, claims: claims as never })).statusCode ?? 0;
}

/** Dry run and confirm in one go; returns the write's status. */
async function withdrawNow(w: PhotoWorld, method: string, photoId: string, expected: number): Promise<number> {
  const dry = await dryRun(w, method, photoId, expected);
  if (dry.status !== 200) return dry.status;
  return withdraw(w, method, photoId, expected, dry.body.confirmation_id);
}

/** Changes one step text in the draft (based on `base`), so the draft differs from the published state. */
async function touch(w: PhotoWorld, method: string, base: number): Promise<void> {
  w.advance(1000);
  const result = await w.call('PUT', `/admin/tutorials/${method}/steps/${STEP}`, { body: { base_revision: base, text_en: 'Pour gently and keep the kettle close.', text_de: 'Gieße sanft und halte den Kessel nah.' } });
  if (result.statusCode !== 200) throw new Error(`touch ${String(result.statusCode)}`);
}

const appDeps = (w: PhotoWorld): TutorialsDependencies => ({ store: w.store, enabled: () => Promise.resolve(true), pictures: s3TutorialPictureReader(w.bucket.client, PHOTO_BUCKET) });
const picture = async (w: PhotoWorld, id: string) => (await getTutorialPicture(appDeps(w), id)).result.statusCode;
async function tutorials(w: PhotoWorld, ifNoneMatch?: string): Promise<{ status: number; etag: string | undefined; body: { revision?: number; methods?: { method_id: string; revision: number; hero_photo_id?: string; steps: { step_id: string; photo_id?: string }[] }[] } }> {
  const event = apiEvent('GET', '/tutorials', { headers: ifNoneMatch === undefined ? {} : { 'if-none-match': ifNoneMatch } });
  const { result } = await getTutorials(appDeps(w), event);
  return { status: result.statusCode ?? 0, etag: result.headers?.etag as string | undefined, body: result.body === undefined ? {} : (JSON.parse(result.body) as never) };
}

describe('withdrawing a picture that the published state shows', () => {
  it('deletes the pointer, so the app route is 404, and publishes the step without the picture under a new revision and ETag', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    expect(await picture(w, id)).toBe(200);
    const before = await tutorials(w);
    expect(before.etag).toBe('"1"');
    expect(before.body.methods?.[0]?.steps.find((step) => step.step_id === STEP)?.photo_id).toBe(id);

    const dry = await dryRun(w, 'v60', id, 1);
    expect(dry.status).toBe(200);
    // Counts only: the pointer and the published item; one step loses its picture; the method would be revision 2.
    expect(dry.body.effect).toEqual({ items_affected: 2, photos_changed: 1, heroes_changed: 0, to_revision: 2 });
    // The dry run changes nothing.
    expect(await picture(w, id)).toBe(200);
    expect(withdrawals(w)).toHaveLength(0);

    expect(await withdraw(w, 'v60', id, 1, dry.body.confirmation_id)).toBe(200);
    expect(await picture(w, id)).toBe(404);
    expect(w.table.get(`TUTORIAL_PICTURE#${id}`, 'META')).toBeUndefined();

    const after = await tutorials(w);
    expect(after.status).toBe(200);
    expect(after.etag).toBe('"2"');
    expect(after.body.revision).toBe(2);
    const v60 = after.body.methods?.find((method) => method.method_id === 'v60');
    expect(v60?.revision).toBe(2);
    expect(v60?.steps.find((step) => step.step_id === STEP)).not.toHaveProperty('photo_id');
    expect(JSON.stringify(after.body)).not.toContain(id);
    // An app holding the old revision gets the new content, not a 304.
    expect((await tutorials(w, '"1"')).status).toBe(200);
    expect((await tutorials(w, '"2"')).status).toBe(304);
    // History: the copy of revision 2 is written; the copy of revision 1 is never changed.
    const copy = (revision: number) => w.table.get(tutorialRevisionKey('v60', revision).pk, tutorialRevisionKey('v60', revision).sk);
    expect(copy(2)).toMatchObject({ revision: 2 });
    expect(JSON.stringify(copy(2))).not.toContain(id);
    expect(JSON.stringify(copy(1))).toContain(id);
    // The object stays in the bucket: nothing is deleted there.
    expect(w.bucket.keys()).toContain(`tutorial/${id}.jpg`);
  });

  it('writes one audit record with ids and counts only, by the operator of the token', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    expect(await withdrawNow(w, 'v60', id, 1)).toBe(200);
    const records = withdrawals(w);
    expect(records.length).toBeGreaterThanOrEqual(1);
    expect(records[0]).toMatchObject({ actor: 'operator', process_id: 'tutorials', subject_kind: 'tutorial_method', subject_id: 'v60', mode: 'decided', reason_id: 'none', operator_id: OPERATOR_CLAIMS.sub, counts: { applied: 1 } });
    for (const record of records) expect(JSON.stringify(record)).not.toContain(id);
  });

  it('takes a hero out of the published state and the draft, and moves the draft onto the new revision', async () => {
    const w = photoWorld();
    const hero = await photo(w, 'v60');
    await publish(w, 'v60', 0);
    // The operator keeps working: the draft (based on revision 1) still holds the hero.
    await touch(w, 'v60', 1);
    const publishDry = w.json(await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 1 } }));
    expect(publishDry.confirmation_id).toBeDefined();

    const dry = await dryRun(w, 'v60', hero, 1);
    expect(dry.body.effect).toEqual({ items_affected: 3, photos_changed: 0, heroes_changed: 1, to_revision: 2 });
    expect(await withdraw(w, 'v60', hero, 1, dry.body.confirmation_id)).toBe(200);
    expect(withdrawals(w)[0]).toMatchObject({ counts: { applied: 2 } });

    const method = w.json(await w.call('GET', '/admin/tutorials/v60')) as { published: { revision: number; hero_photo_id?: string }; draft: { base_revision: number; hero_photo_id?: string } };
    expect(method.published.revision).toBe(2);
    expect(method.published.hero_photo_id).toBeUndefined();
    expect(method.draft.base_revision).toBe(2);
    expect(method.draft.hero_photo_id).toBeUndefined();
    expect((await tutorials(w)).body.methods?.[0]).not.toHaveProperty('hero_photo_id');
    // The publish dry run made before the withdrawal no longer holds: its draft changed.
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 1, confirmation_id: publishDry.confirmation_id } })).statusCode).toBe(409);
    // The draft goes on from the new revision, and its publish works.
    await publish(w, 'v60', 2, false);
    expect((await tutorials(w)).etag).toBe('"3"');
    // The withdrawn id never comes back.
    expect(await picture(w, hero)).toBe(404);
    expect(JSON.stringify((await tutorials(w)).body)).not.toContain(hero);
  });

  it('takes the picture out of a draft that holds it while the published state is untouched by it elsewhere', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    // The draft (a copy of revision 1) holds the step photo too; the withdrawal clears both.
    await touch(w, 'v60', 1);
    expect(await withdrawNow(w, 'v60', id, 1)).toBe(200);
    const method = w.json(await w.call('GET', '/admin/tutorials/v60')) as { draft: { base_revision: number; steps: { step_id: string; photo_id?: string }[] } };
    expect(method.draft.base_revision).toBe(2);
    expect(method.draft.steps.find((step) => step.step_id === STEP)?.photo_id).toBeUndefined();
  });

  it('reads the counter again when another method was published after the dry run', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    const dry = await dryRun(w, 'v60', id, 1);
    expect((dry.body.effect as { to_revision: number }).to_revision).toBe(2);
    await publish(w, 'chemex', 0);
    expect(await withdraw(w, 'v60', id, 1, dry.body.confirmation_id)).toBe(200);
    const after = await tutorials(w);
    expect(after.etag).toBe('"3"');
    expect(after.body.methods?.find((method) => method.method_id === 'v60')?.revision).toBe(3);
  });
});

describe('withdrawing a picture that only an older revision showed', () => {
  it('deletes only the pointer: the revision and the ETag stay, and the effect names no revision', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60');
    await publish(w, 'v60', 0);
    expect((await w.call('DELETE', '/admin/tutorials/v60/hero_photo')).statusCode).toBe(200);
    await publish(w, 'v60', 1);
    // The dropped picture still answers (M10-T17) until it is withdrawn.
    expect(await picture(w, id)).toBe(200);
    const dry = await dryRun(w, 'v60', id, 2);
    expect(dry.body.effect).toEqual({ items_affected: 1, photos_changed: 0, heroes_changed: 0 });
    expect(await withdraw(w, 'v60', id, 2, dry.body.confirmation_id)).toBe(200);
    expect(await picture(w, id)).toBe(404);
    expect((await tutorials(w)).etag).toBe('"2"');
    expect(withdrawals(w)[0]).toMatchObject({ counts: { applied: 0 } });
  });
});

describe('what is not a published picture of the method is 404, and nothing changes', () => {
  it('is 404 for an unknown id, a draft-only picture, another method and a method outside the reference file', async () => {
    const w = photoWorld();
    const draftOnly = await photo(w, 'v60', STEP);
    const chemex = await photo(w, 'chemex');
    await publish(w, 'chemex', 0);
    for (const [method, id] of [['v60', UNKNOWN], ['v60', draftOnly], ['v60', chemex], ['turkish_coffee', chemex]] as const) {
      expect((await dryRun(w, method, id, 0)).status, `${method} ${id}`).toBe(404);
      expect(await withdraw(w, method, id, 0, UNKNOWN), `${method} ${id}`).toBe(404);
    }
    expect(withdrawals(w)).toHaveLength(0);
    expect(await picture(w, chemex)).toBe(200);
  });

  it('is 404 for a repeat: a withdrawn picture can not be withdrawn again, and a spent confirmation does nothing', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    const dry = await dryRun(w, 'v60', id, 1);
    expect(await withdraw(w, 'v60', id, 1, dry.body.confirmation_id)).toBe(200);
    expect(await withdraw(w, 'v60', id, 2, dry.body.confirmation_id)).toBe(404);
    expect((await dryRun(w, 'v60', id, 2)).status).toBe(404);
    expect(withdrawals(w)).toHaveLength(1);
  });
});

describe('a refused withdrawal is 409 and changes nothing', () => {
  async function published(): Promise<{ w: PhotoWorld; id: string; other: string }> {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    const other = await photo(w, 'v60');
    await publish(w, 'v60', 0);
    return { w, id, other };
  }
  const unchanged = async (w: PhotoWorld, id: string): Promise<void> => {
    expect(await picture(w, id)).toBe(200);
    expect(withdrawals(w)).toHaveLength(0);
    expect((await tutorials(w)).etag).toBe('"1"');
  };

  it('is 409 for a stale revision, in the dry run and in the write', async () => {
    const { w, id } = await published();
    expect((await dryRun(w, 'v60', id, 0)).status).toBe(409);
    const dry = await dryRun(w, 'v60', id, 1);
    expect(await withdraw(w, 'v60', id, 0, dry.body.confirmation_id)).toBe(409);
    await unchanged(w, id);
  });

  it('is 409 for a confirmation of another picture, of another operator, expired, unknown or a publish confirmation', async () => {
    const { w, id, other } = await published();
    const forOther = await dryRun(w, 'v60', other, 1);
    expect(await withdraw(w, 'v60', id, 1, forOther.body.confirmation_id)).toBe(409);
    const byOther = await dryRun(w, 'v60', id, 1, OTHER_OPERATOR);
    expect(await withdraw(w, 'v60', id, 1, byOther.body.confirmation_id)).toBe(409);
    expect(await withdraw(w, 'v60', id, 1, UNKNOWN)).toBe(409);
    await touch(w, 'v60', 1);
    const publishDry = w.json(await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 1 } }));
    expect(publishDry.confirmation_id).toBeDefined();
    expect(await withdraw(w, 'v60', id, 1, publishDry.confirmation_id)).toBe(409);
    const late = await dryRun(w, 'v60', id, 1);
    w.advance(10 * 60 * 1000 + 1);
    expect(await withdraw(w, 'v60', id, 1, late.body.confirmation_id)).toBe(409);
    await unchanged(w, id);
  });

  it('is 409 when the draft changed after the dry run, and a withdrawal confirmation is never one of a publish', async () => {
    const { w, id } = await published();
    const dry = await dryRun(w, 'v60', id, 1);
    await touch(w, 'v60', 1);
    expect(await withdraw(w, 'v60', id, 1, dry.body.confirmation_id)).toBe(409);
    const again = await dryRun(w, 'v60', id, 1);
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 1, confirmation_id: again.body.confirmation_id } })).statusCode).toBe(409);
    await unchanged(w, id);
    // The withdrawal confirmation is still good for its own write.
    expect(await withdraw(w, 'v60', id, 1, again.body.confirmation_id)).toBe(200);
  });
});

describe('input and caller', () => {
  it('is 400 for a malformed id, a bad body, an unknown field or a query', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    const bad: [string, unknown, string][] = [
      [route('v60', 'not-an-id'), { expected_revision: 1 }, ''],
      [`${route('v60', 'not-an-id')}/dry_run`, { expected_revision: 1 }, ''],
      [`${route('v60', id)}/dry_run`, { expected_revision: -1 }, ''],
      [`${route('v60', id)}/dry_run`, { expected_revision: 1, operator_id: 'x' }, ''],
      [`${route('v60', id)}/dry_run`, { expected_revision: 1, confirmation_id: UNKNOWN }, ''],
      [`${route('v60', id)}/dry_run`, { expected_revision: 1 }, 'x=1'],
      [route('v60', id), { expected_revision: 1 }, ''],
      [route('v60', id), 'not json', ''],
    ];
    for (const [path, body, query] of bad) expect((await w.call('POST', path, { body, query })).statusCode, `${path} ${JSON.stringify(body)} ${query}`).toBe(400);
    expect(await picture(w, id)).toBe(200);
  });

  it('refuses an app token and a missing token with 403 and writes nothing', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    for (const claims of [APP_CLAIMS, undefined]) {
      expect((await w.call('POST', `${route('v60', id)}/dry_run`, { body: { expected_revision: 1 }, claims })).statusCode).toBe(403);
      expect((await w.call('POST', route('v60', id), { body: { expected_revision: 1, confirmation_id: UNKNOWN }, claims })).statusCode).toBe(403);
    }
    expect(await picture(w, id)).toBe(200);
    expect(withdrawals(w)).toHaveLength(0);
  });

  it('logs the operation and the status only, never the picture id', async () => {
    const w = photoWorld();
    const id = await photo(w, 'v60', STEP);
    await publish(w, 'v60', 0);
    expect(await withdrawNow(w, 'v60', id, 1)).toBe(200);
    const lines = w.logs.filter((entry) => entry.operation.startsWith('adminWithdrawTutorialPicture'));
    expect(lines.map((entry) => [entry.operation, entry.status])).toEqual([
      ['adminWithdrawTutorialPictureDryRun', 200],
      ['adminWithdrawTutorialPicture', 200],
    ]);
    expect(JSON.stringify(w.logs)).not.toContain(id);
  });
});
