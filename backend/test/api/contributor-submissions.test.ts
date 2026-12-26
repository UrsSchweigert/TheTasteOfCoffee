// A trusted contributor's submissions (ADR 0069 points 4, 6 and 8): the real router, stores and admin writes on an in-memory
// table, with a versioned bucket fake for the photos. Who may submit, what is stored, that nothing reaches another account,
// the photos, the withdrawal, the consent withdrawal and the caps.
import { describe, expect, it, vi } from 'vitest';
import type { DeletionLogEntry } from '../../src/account/deletion-log.ts';
import { auditFailureLine, createAudit } from '../../src/audit/writer.ts';
import type { Audit, AuditRecord } from '../../src/audit/writer.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { s3LabelPhotoStore } from '../../src/images/label-photo-store.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import { AdminWriteRepository } from '../../src/repository/admin-write-repository.ts';
import { CONTRIBUTION_DAILY_CAP, CONTRIBUTION_STARTED_UPLOAD_CAP, ContributionStore } from '../../src/repository/contribution-store.ts';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import { BEAN_A, MAKER_X, beanDoc, makerDoc } from '../repository/curated-support.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { verifiedUserId } from '../events.ts';
import { contributorDeps } from './contributor-support.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';
import type { Harness, Response } from './helpers.ts';

const BUCKET = 'cupmark-test-photos';
const TABLE = 'cupmark-test-main';
const BARCODE = '4006381333931';
const OPERATOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** A 1 x 1 baseline JPEG's markers: enough for the structural check and the metadata strip. */
const JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9,
]);

interface World extends Harness {
  readonly table: CuratedTable;
  readonly bucket: VersionedBucket;
  readonly logged: DeletionLogEntry[];
  /** While set, every write of the deletion log fails. */
  readonly logFails: { now: boolean };
}

function world(overrides: { readonly audit?: Audit } = {}): World {
  const table = new CuratedTable();
  const bucket = new VersionedBucket(BUCKET);
  const real = s3LabelPhotoStore(bucket.client, BUCKET);
  if (real === undefined) throw new Error('no store');
  const uploads = {
    bucket: BUCKET,
    presignUpload: (photoId: string) =>
      Promise.resolve({
        url: `https://${BUCKET}.s3.eu-central-1.amazonaws.com/`,
        fields: {
          key: `uploads/${photoId}.jpg`,
          bucket: BUCKET,
          'Content-Type': 'image/jpeg',
          Policy: 'cG9saWN5',
          'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
          'X-Amz-Credential': 'TESTKEYID0000000/20261125/eu-central-1/s3/aws4_request',
          'X-Amz-Date': '20261125T000000Z',
          'X-Amz-Signature': 'a'.repeat(64),
        },
      }),
    getUpload: (photoId: string) => real.getUpload(photoId),
    putContribution: (photoId: string, jpeg: Uint8Array) => real.putContribution(photoId, jpeg),
  };
  const store = new FakeStore();
  const logged: DeletionLogEntry[] = [];
  const logFails = { now: false };
  const deletionLog = {
    append: (entry: DeletionLogEntry) => {
      if (logFails.now) return Promise.reject(new Error('the log is down'));
      logged.push(entry);
      return Promise.resolve();
    },
  };
  const contributors = contributorDeps({ table, uploads, deletion: s3PhotoDeletionStore(bucket.client, BUCKET), deletionLog, now: () => store.now });
  const h = harness({ store, contributors, labelPhotos: { store: real }, ...overrides });
  table.put(beanDoc(BEAN_A)).put(makerDoc(MAKER_X, 'Roast Works'));
  return { ...h, table, bucket, logged, logFails };
}

/** The caller with the role (as an admin's write leaves it) and the consent. */
async function contributor(w: World, sub = ALICE_SUB): Promise<string> {
  const { contributor_code: code } = (await w.call('GET', '/contributor', { sub })).body as { contributor_code: string };
  const item = w.table.get(`USER#${sub}`, 'CONTRIBUTOR') as Record<string, unknown>;
  w.table.put({ ...item, contributor: true });
  await w.call('PUT', '/contributor/consent', { sub, json: { publication_consent: true } });
  return code;
}

const input = (extra: Record<string, unknown> = {}) => ({ vocabulary_version: 2, name: 'Guji Lot 7', maker: 'Hill Roasters', attributes: { process: 'washed' }, ...extra });
const submit = (w: World, body: unknown = input(), sub = ALICE_SUB): Promise<Response> => w.call('POST', '/contributions', { sub, json: body });
const idOf = (response: Response): string => (response.body as { contribution_id: string }).contribution_id;

async function addPhoto(w: World, contributionId: string, sub = ALICE_SUB): Promise<{ photoId: string; completed: Response }> {
  const started = await w.call('POST', `/contributions/${contributionId}/photos`, { sub });
  expect(started.status).toBe(201);
  const photoId = (started.body as { photo_id: string }).photo_id;
  w.bucket.putBytes(`uploads/${photoId}.jpg`, JPEG);
  return { photoId, completed: await w.call('POST', `/label_photos/${photoId}/complete`, { sub }) };
}

const submissionKeys = (w: World): string[] => w.table.keys('CONTRIBUTION#');
const objects = (w: World, photoId: string): number => (w.bucket.objects.get(`contributions/${photoId}.jpg`)?.length ?? 0) + (w.bucket.objects.get(`uploads/${photoId}.jpg`)?.length ?? 0);

describe('POST /contributions', () => {
  it('stores a pending submission with the trimmed text and no user id, and answers no text', async () => {
    const w = world();
    const code = await contributor(w);
    const response = await submit(w, input({ name: '  Guji Lot 7  ', barcode: BARCODE }));
    expect(response.status).toBe(201);
    const contributionId = idOf(response);
    expect(response.body).toEqual({ contribution_id: expect.stringMatching(ID) as unknown, state: 'pending', created_at: w.store.now.toISOString(), barcode: BARCODE, photo_ids: [] });
    const stored = w.table.get(`CONTRIBUTION#${contributionId}`, 'META');
    expect(stored).toMatchObject({ contributorCode: code, name: 'Guji Lot 7', maker: 'Hill Roasters', gsi1pk: 'REVIEW#CONTRIBUTION#pending' });
    expect(JSON.stringify(stored)).not.toContain(ALICE_SUB);
    for (const line of w.logs) expect(JSON.stringify(line)).not.toMatch(/Guji|Hill/);
  });

  it('needs the role and the consent (403), and loses both at once', async () => {
    const w = world();
    expect((await submit(w)).status).toBe(403);
    await w.call('GET', '/contributor');
    const item = w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR') as Record<string, unknown>;
    w.table.put({ ...item, contributor: true });
    expect((await submit(w)).status).toBe(403);
    await w.call('PUT', '/contributor/consent', { json: { publication_consent: true } });
    expect((await submit(w)).status).toBe(201);
    // Taken back by an admin.
    const current = w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR') as Record<string, unknown>;
    w.table.put({ ...current, contributor: false });
    expect((await submit(w)).status).toBe(403);
    expect(submissionKeys(w)).toHaveLength(1);
  });

  it('writes nothing when the role is taken back during the write', async () => {
    const w = world();
    await contributor(w);
    let transactions = 0;
    const revoke = (): void => {
      transactions += 1;
      // The first transaction is the day counter, the second the submission.
      if (transactions === 1) {
        w.table.beforeTransaction = revoke;
        return;
      }
      const item = w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR') as Record<string, unknown>;
      w.table.put({ ...item, contributor: false });
    };
    w.table.beforeTransaction = revoke;
    expect((await submit(w)).status).toBe(403);
    expect(submissionKeys(w)).toEqual([]);
    expect(w.table.keys(`USER#${ALICE_SUB}`).filter((key) => key.includes('CONTRIBUTION#'))).toEqual([]);
  });

  it('takes typed text only in name and maker within their limits, and ids everywhere else (400)', async () => {
    const w = world();
    await contributor(w);
    const bad: unknown[] = [
      input({ name: 'x'.repeat(81) }),
      input({ maker: 'x'.repeat(61) }),
      input({ name: '   ' }),
      input({ name: 'two\nlines' }),
      input({ note: 'free text' }),
      input({ user_id: BOB_SUB }),
      input({ contributor_code: 'AAAAAAAAAA' }),
      input({ attributes: { process: 'my own process' } }),
      input({ attributes: { colour: 'red' } }),
      input({ bean_id: 'the good one' }),
      input({ barcode: '4006381333932' }),
      input({ barcode: BARCODE, bean_id: BEAN_A }),
      input({ maker_id: MAKER_X }),
      input({ vocabulary_version: 99 }),
      { vocabulary_version: 2, attributes: {} },
    ];
    for (const body of bad) expect((await submit(w, body)).status, JSON.stringify(body)).toBe(400);
    expect(submissionKeys(w)).toEqual([]);
    expect((await submit(w, input({ name: 'é'.repeat(80) }))).status).toBe(201);
    expect((await submit(w, { vocabulary_version: 2, attributes: {}, maker_id: MAKER_X })).status).toBe(201);
  });

  it('is 404 for an unknown bean or maker and 409 for a catalogue-coffee bean or a taken barcode', async () => {
    const w = world();
    await contributor(w);
    const unknown = '01JEZ00000000000000000000Z';
    expect((await submit(w, input({ bean_id: unknown }))).status).toBe(404);
    w.table.put(beanDoc(BEAN_A, { status: 'draft' }));
    expect((await submit(w, input({ bean_id: BEAN_A }))).status).toBe(404);
    w.table.put(beanDoc(BEAN_A, { catalogue_coffee_id: unknown }));
    expect((await submit(w, input({ bean_id: BEAN_A }))).status).toBe(409);
    w.table.put(beanDoc(BEAN_A));
    expect((await submit(w, { vocabulary_version: 2, attributes: {}, maker_id: unknown })).status).toBe(404);
    w.table.put({ pk: `BARCODE#${BARCODE}`, sk: 'BEAN', beanId: BEAN_A });
    expect((await submit(w, input({ barcode: BARCODE }))).status).toBe(409);
    expect((await submit(w, input({ bean_id: BEAN_A }))).status).toBe(201);
  });

  it(`takes ${String(CONTRIBUTION_DAILY_CAP)} a UTC day, then 429`, async () => {
    const w = world();
    await contributor(w);
    for (let i = 0; i < CONTRIBUTION_DAILY_CAP; i += 1) expect((await submit(w)).status).toBe(201);
    expect((await submit(w)).status).toBe(429);
    w.store.now = new Date(w.store.now.getTime() + 24 * 60 * 60 * 1000);
    expect((await submit(w)).status).toBe(201);
  });
});

describe('the audit record of a submission', () => {
  function audited(fail = false): { w: World; records: AuditRecord[]; lines: string[] } {
    const records: AuditRecord[] = [];
    const lines: string[] = [];
    const audit = createAudit({
      store: {
        append: (record) => {
          if (fail) return Promise.reject(new Error('down'));
          records.push(record);
          return Promise.resolve();
        },
      },
      log: (line) => lines.push(line),
    });
    return { w: world({ audit }), records, lines };
  }

  it('is written for each stored submission, with its id and no user id or text', async () => {
    const { w, records } = audited();
    await contributor(w);
    const contributionId = idOf(await submit(w, input({ barcode: BARCODE })));
    expect(records).toEqual([
      {
        audit_id: expect.stringMatching(ID) as unknown,
        at: new Date(w.store.now.getTime() + 15 * 24 * 60 * 60 * 1000).toISOString(),
        actor: 'user_request',
        process_id: 'contribution_submission',
        subject_kind: 'contribution',
        subject_id: contributionId,
        mode: 'decided',
        decision_id: 'contribution_submitted',
        reason_id: 'none',
        version: expect.any(String) as unknown,
      },
    ]);
    expect(JSON.stringify(records)).not.toMatch(new RegExp(`${ALICE_SUB}|Guji|Hill|${BARCODE}`));
  });

  it('is not written for a refused request, also not for a repeat that stores nothing', async () => {
    const { w, records } = audited();
    expect((await submit(w)).status).toBe(403);
    await contributor(w);
    expect((await submit(w, input({ note: 'x' }))).status).toBe(400);
    expect((await submit(w, input({ bean_id: '01JEZ00000000000000000000Z' }))).status).toBe(404);
    w.table.put({ pk: `BARCODE#${BARCODE}`, sk: 'BEAN', beanId: BEAN_A });
    expect((await submit(w, input({ barcode: BARCODE }))).status).toBe(409);
    expect(records).toEqual([]);
    for (let i = 0; i < CONTRIBUTION_DAILY_CAP; i += 1) await submit(w);
    expect(records).toHaveLength(CONTRIBUTION_DAILY_CAP);
    expect((await submit(w)).status).toBe(429);
    expect(records).toHaveLength(CONTRIBUTION_DAILY_CAP);
  });

  it('is written, and the answer is 201, without a read of the stored submission', async () => {
    const { w, records } = audited();
    await contributor(w);
    const read = vi.spyOn(ContributionStore.prototype, 'read').mockRejectedValue(new Error('no read after the write'));
    const response = await submit(w, input({ barcode: BARCODE }));
    read.mockRestore();
    expect(response.status).toBe(201);
    expect(records).toHaveLength(1);
    expect((await w.call('GET', '/contributions')).body).toEqual({ items: [response.body] });
  });

  it('that cannot be written leaves the submission stored and one failure line', async () => {
    const { w, lines } = audited(true);
    await contributor(w);
    expect((await submit(w)).status).toBe(201);
    expect(submissionKeys(w)).toHaveLength(1);
    expect(lines).toEqual([auditFailureLine('contribution_submission', new Error('down'))]);
  });
});

describe('what another account sees', () => {
  it('is nothing: not the list, not a withdrawal, not a photo, until an admin publishes', async () => {
    const w = world();
    await contributor(w);
    await contributor(w, BOB_SUB);
    const contributionId = idOf(await submit(w, input({ bean_id: BEAN_A })));
    const { photoId } = await addPhoto(w, contributionId);
    expect((await w.call('GET', '/contributions', { sub: BOB_SUB })).body).toEqual({ items: [] });
    expect((await w.call('DELETE', `/contributions/${contributionId}`, { sub: BOB_SUB })).status).toBe(404);
    expect((await w.call('POST', `/contributions/${contributionId}/photos`, { sub: BOB_SUB })).status).toBe(404);
    expect((await w.call('POST', `/label_photos/${photoId}/complete`, { sub: BOB_SUB })).status).toBe(404);
    const bean = await w.call('GET', `/beans/${BEAN_A}`, { sub: BOB_SUB });
    expect(JSON.stringify(bean.body ?? {})).not.toMatch(/Guji|Hill/);
    const exported = await w.call('GET', '/export', { sub: BOB_SUB });
    expect(String(exported.body)).not.toContain(contributionId);
    expect((await w.call('GET', '/contributions')).body).toMatchObject({ items: [{ contribution_id: contributionId, photo_ids: [photoId] }] });
  });

  it('is in the admin review queue, under the contributor code', async () => {
    const w = world();
    const code = await contributor(w);
    const contributionId = idOf(await submit(w));
    const queue = await new CuratedStore({ client: w.table.client, tableName: TABLE }).listContributions({ state: 'pending', limit: 10 });
    expect(queue.items).toMatchObject([{ contribution_id: contributionId, contributor_code: code, name: 'Guji Lot 7' }]);
    expect(JSON.stringify(queue)).not.toContain(ALICE_SUB);
  });
});

describe('GET /contributions', () => {
  it('lists the caller\'s own, newest first, in pages with a signed cursor', async () => {
    const w = world();
    await contributor(w);
    const first = idOf(await submit(w));
    w.store.now = new Date(w.store.now.getTime() + 1000);
    const second = idOf(await submit(w));
    const page = (await w.call('GET', '/contributions', { query: 'limit=1' })).body as { items: { contribution_id: string }[]; next_cursor: string };
    expect(page.items.map((i) => i.contribution_id)).toEqual([second]);
    const next = (await w.call('GET', '/contributions', { query: `limit=1&cursor=${page.next_cursor}` })).body as { items: { contribution_id: string }[] };
    expect(next.items.map((i) => i.contribution_id)).toEqual([first]);
    expect((await w.call('GET', '/contributions', { sub: BOB_SUB, query: `cursor=${page.next_cursor}` })).status).toBe(400);
    expect((await w.call('GET', '/contributions', { query: `user_id=${BOB_SUB}` })).status).toBe(400);
  });
});

describe('photos', () => {
  it('are stripped into contributions/ and recorded, at most three', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { photoId, completed } = await addPhoto(w, contributionId);
      expect(completed.status).toBe(204);
      ids.push(photoId);
    }
    expect((await w.call('POST', `/contributions/${contributionId}/photos`)).status).toBe(409);
    expect(w.table.get(`CONTRIBUTION#${contributionId}`, 'META')?.photoIds).toEqual(ids);
    for (const id of ids) expect(w.bucket.objects.get(`contributions/${id}.jpg`)).toHaveLength(1);
    expect((await w.call('POST', `/label_photos/${ids[0] ?? ''}/complete`)).status).toBe(409);
    const admin = await new CuratedStore({ client: w.table.client, tableName: TABLE }).findPhoto(ids[1] ?? '');
    expect(admin).toEqual({ kind: 'contribution' });
  });

  it('need the role and the consent', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const item = w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR') as Record<string, unknown>;
    w.table.put({ ...item, contributor: false });
    expect((await w.call('POST', `/contributions/${contributionId}/photos`)).status).toBe(403);
  });

  it(`starts at most ${String(CONTRIBUTION_STARTED_UPLOAD_CAP)} uploads of one submission, completed or not`, async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const start = (): Promise<Response> => w.call('POST', `/contributions/${contributionId}/photos`);
    for (let i = 0; i < CONTRIBUTION_STARTED_UPLOAD_CAP; i += 1) expect((await start()).status).toBe(201);
    expect((await start()).status).toBe(409);
    const contributors = contributorDeps({ table: w.table, now: () => w.store.now });
    expect(await contributors.submissions.startUpload(verifiedUserId(ALICE_SUB), contributionId)).toBeUndefined();
    expect(w.table.keys(`USER#${ALICE_SUB}`).filter((key) => key.includes('CONTRIBUTION_UPLOAD#'))).toHaveLength(CONTRIBUTION_STARTED_UPLOAD_CAP);
  });

  it('gives up after a few tries when other uploads of the submission keep getting in first', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const pointer = (): Record<string, unknown> => w.table.get(`USER#${ALICE_SUB}`, `CONTRIBUTION#${contributionId}`) as Record<string, unknown>;
    let tries = 0;
    const race = (): void => {
      tries += 1;
      w.table.put({ ...pointer(), uploads: Number(pointer().uploads) === 0 ? 1 : 0 });
      w.table.beforeTransaction = race;
    };
    // The daily counter may be a transaction of its own, so the store is asked directly.
    const contributors = contributorDeps({ table: w.table, now: () => w.store.now });
    w.table.beforeTransaction = race;
    expect(await contributors.submissions.startUpload(verifiedUserId(ALICE_SUB), contributionId)).toBeUndefined();
    expect(tries).toBe(3);
  });

  it('records no photo once the role is taken back during the completion, and leaves no copy', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const photoId = ((await w.call('POST', `/contributions/${contributionId}/photos`)).body as { photo_id: string }).photo_id;
    w.bucket.putBytes(`uploads/${photoId}.jpg`, JPEG);
    w.table.beforeTransaction = () => {
      const item = w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR') as Record<string, unknown>;
      w.table.put({ ...item, contributor: false });
    };
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(409);
    expect(w.table.get(`CONTRIBUTION#${contributionId}`, 'META')?.photoIds).toEqual([]);
    expect(objects(w, photoId)).toBe(0);
  });

  it('refuses a file that is no JPEG for good, and keeps the upload open while nothing was uploaded', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const started = await w.call('POST', `/contributions/${contributionId}/photos`);
    const photoId = (started.body as { photo_id: string }).photo_id;
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(404);
    w.bucket.putBytes(`uploads/${photoId}.jpg`, Uint8Array.from([1, 2, 3]));
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(400);
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(404);
    expect(w.bucket.objects.has(`contributions/${photoId}.jpg`)).toBe(false);
  });

  it('leaves no copy behind when the submission is decided during the completion', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const started = await w.call('POST', `/contributions/${contributionId}/photos`);
    const photoId = (started.body as { photo_id: string }).photo_id;
    w.bucket.putBytes(`uploads/${photoId}.jpg`, JPEG);
    w.table.beforeTransaction = () => {
      const meta = w.table.get(`CONTRIBUTION#${contributionId}`, 'META') as Record<string, unknown>;
      w.table.put({ ...meta, state: 'rejected' });
    };
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(409);
    expect(objects(w, photoId)).toBe(0);
  });
});

describe('an account deletion during a completion', () => {
  it('leaves no copy behind and answers 401', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const started = await w.call('POST', `/contributions/${contributionId}/photos`);
    const photoId = (started.body as { photo_id: string }).photo_id;
    w.bucket.putBytes(`uploads/${photoId}.jpg`, JPEG);
    w.table.beforeTransaction = () => {
      w.table.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', expires_at: 4_000_000_000 });
    };
    expect((await w.call('POST', `/label_photos/${photoId}/complete`)).status).toBe(401);
    expect(objects(w, photoId)).toBe(0);
  });
});

describe('withdrawal', () => {
  it('deletes a pending submission with its text and every version of its photos; a repeat is 404', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const { photoId } = await addPhoto(w, contributionId);
    const abandoned = ((await w.call('POST', `/contributions/${contributionId}/photos`)).body as { photo_id: string }).photo_id;
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(204);
    expect(submissionKeys(w)).toEqual([]);
    expect(objects(w, photoId)).toBe(0);
    expect(w.table.keys(`USER#${ALICE_SUB}`).filter((key) => /CONTRIBUTION(#|_UPLOAD#)/.test(key))).toEqual([]);
    expect((await w.call('POST', `/label_photos/${abandoned}/complete`)).status).toBe(404);
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(404);
  });

  it('is 409 once an admin has decided it', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    await reject(w, contributionId);
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(409);
    expect(submissionKeys(w)).toHaveLength(1);
  });

  it('a withdrawal that failed at the photos is finished by the repeat', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const { photoId } = await addPhoto(w, contributionId);
    w.bucket.failWith = (command) => (command.name === 'DeleteObject' ? new Error('s3 is down') : undefined);
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(500);
    expect(submissionKeys(w).filter((key) => key.endsWith('META'))).toEqual([]);
    w.bucket.failWith = undefined;
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(204);
    expect(objects(w, photoId)).toBe(0);
  });

  it('of the consent deletes every submission, decided ones too, and keeps the code and the role', async () => {
    const w = world();
    const code = await contributor(w);
    const decided = idOf(await submit(w));
    await reject(w, decided);
    const pending = idOf(await submit(w));
    const { photoId } = await addPhoto(w, pending);
    const response = await w.call('PUT', '/contributor/consent', { json: { publication_consent: false } });
    expect(response.body).toEqual({ contributor_code: code, contributor: true, publication_consent: false });
    expect(submissionKeys(w)).toEqual([]);
    expect(objects(w, photoId)).toBe(0);
    expect((await submit(w)).status).toBe(403);
  });

  it('of the consent withdraws every submission before any photo, so a storage failure leaves none to accept', async () => {
    const w = world();
    await contributor(w);
    const first = idOf(await submit(w));
    const { photoId } = await addPhoto(w, first);
    // Later, so the one with the photo is erased first.
    w.store.now = new Date(w.store.now.getTime() + 1000);
    const second = idOf(await submit(w));
    w.bucket.failWith = (command) => (command.name === 'DeleteObject' ? new Error('s3 is down') : undefined);
    const withdraw = (): Promise<Response> => w.call('PUT', '/contributor/consent', { json: { publication_consent: false } });
    expect((await withdraw()).status).toBe(500);
    expect(submissionKeys(w).filter((key) => key.endsWith('| META'))).toEqual([]);
    for (const id of [first, second]) expect(w.table.get(`USER#${ALICE_SUB}`, `CONTRIBUTION#${id}`)?.withdrawn).toBe(true);
    w.bucket.failWith = undefined;
    expect((await withdraw()).status).toBe(200);
    expect(submissionKeys(w)).toEqual([]);
    expect(objects(w, photoId)).toBe(0);
  });
});

describe('the deletion log of a withdrawal', () => {
  const consent = (w: World, value: boolean): Promise<Response> => w.call('PUT', '/contributor/consent', { json: { publication_consent: value } });

  it('of one submission holds the account, the id and the time only', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    await addPhoto(w, contributionId);
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(204);
    expect(w.logged).toEqual([{ kind: 'contribution_withdrawal', sub: ALICE_SUB, contribution_ids: [contributionId], deleted_at: expect.any(String) as unknown }]);
  });

  it('is not written for a refused withdrawal', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    expect((await w.call('DELETE', `/contributions/${contributionId}`, { sub: BOB_SUB })).status).toBe(404);
    await reject(w, contributionId);
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(409);
    expect((await consent(w, true)).status).toBe(200);
    expect(w.logged).toEqual([]);
  });

  it('that cannot be written is 500 with the text gone, and the repeat finishes and logs', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const { photoId } = await addPhoto(w, contributionId);
    w.logFails.now = true;
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(500);
    expect(submissionKeys(w).filter((key) => key.endsWith('| META'))).toEqual([]);
    expect(w.table.get(`USER#${ALICE_SUB}`, `CONTRIBUTION#${contributionId}`)?.withdrawn).toBe(true);
    w.logFails.now = false;
    expect((await w.call('DELETE', `/contributions/${contributionId}`)).status).toBe(204);
    expect(objects(w, photoId)).toBe(0);
    expect(w.logged.map((entry) => entry.contribution_ids)).toEqual([[contributionId]]);
  });

  it('of the consent holds every submission, the code and the flag', async () => {
    const w = world();
    const code = await contributor(w);
    const first = idOf(await submit(w));
    await reject(w, first);
    w.store.now = new Date(w.store.now.getTime() + 1000);
    const second = idOf(await submit(w));
    expect((await consent(w, false)).status).toBe(200);
    expect(w.logged).toEqual([
      { kind: 'contribution_withdrawal', sub: ALICE_SUB, contribution_ids: [first, second], deleted_at: expect.any(String) as unknown, consent_withdrawn: true, contributor_code: code },
    ]);
  });

  it('of the consent without any submission is written too, also after a failed write', async () => {
    const w = world();
    const code = await contributor(w);
    w.logFails.now = true;
    expect((await consent(w, false)).status).toBe(500);
    // The withdrawal itself holds: nothing new is accepted.
    expect((await submit(w)).status).toBe(403);
    w.logFails.now = false;
    expect((await consent(w, false)).status).toBe(200);
    expect(w.logged).toEqual([expect.objectContaining({ contribution_ids: [], consent_withdrawn: true, contributor_code: code })]);
  });

  it('that cannot be written keeps every pointer of a consent withdrawal for the repeat', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const { photoId } = await addPhoto(w, contributionId);
    w.logFails.now = true;
    expect((await consent(w, false)).status).toBe(500);
    w.logFails.now = false;
    expect((await consent(w, false)).status).toBe(200);
    expect(objects(w, photoId)).toBe(0);
    expect(w.logged.map((entry) => entry.contribution_ids)).toEqual([[contributionId]]);
  });

  it('without a deletion log bucket, a withdrawal is 500 and changes nothing', async () => {
    const w = world();
    await contributor(w);
    const contributionId = idOf(await submit(w));
    const before = w.table.keys('');
    const bare = harness({ store: w.store, contributors: { ...contributorDeps({ table: w.table, uploads: undefined, deletion: undefined }), deletionLog: undefined } });
    expect((await bare.call('DELETE', `/contributions/${contributionId}`)).status).toBe(500);
    expect((await bare.call('PUT', '/contributor/consent', { json: { publication_consent: false } })).status).toBe(500);
    expect(w.table.keys('')).toEqual(before);
    expect(w.table.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR')?.publicationConsent).toBe(true);
  });
});

async function reject(w: World, contributionId: string): Promise<void> {
  const admin = new AdminWriteRepository({ client: w.table.client, tableName: TABLE, photos: s3AdminPhotoStore(w.bucket.client, BUCKET) });
  const body = { contribution_id: contributionId, reason_id: 'not_coffee' } as const;
  const binding = { action: 'contribution_rejection' as const, bodyHash: 'h' };
  const dry = await admin.dryRunContributionRejection(OPERATOR, body, binding);
  if (dry.kind !== 'ok') throw new Error(dry.kind);
  expect((await admin.applyContributionRejection(OPERATOR, body, dry.confirmationId, binding)).kind).toBe('ok');
}
