// A small in-memory server for the Tutorials view tests: the admin tutorial routes of contracts/admin.openapi.yaml 0.9.0,
// with the texts checked by the same shared checker the page runs (as the real server does), so the view and
// the server agree in the tests without a second copy of any rule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AdminApi } from '../src/api.ts';
import type { TutorialMethod } from '../src/api.ts';
import { checkStep } from '../src/tutorials/rules.ts';
import { differenceOf, baselineOf } from '../src/tutorials/model.ts';

const reference = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'contracts', 'reference', name), 'utf8'));
const stepLists = (reference('tutorials.v1.json') as { tutorials: Record<string, { id: string; safety: boolean }[]> }).tutorials;
const texts = reference('tutorial-texts.v1.json') as { en: Record<string, string>; de: Record<string, string> };

export const METHODS = Object.keys(stepLists).sort();
export const API_URL = 'https://abc123def4.execute-api.eu-central-1.amazonaws.com';
export const BUCKET_URL = 'https://cupmark-dev-photos-123456789012.s3.eu-central-1.amazonaws.com/';

export const seedOf = (method: string): TutorialMethod['seed'] =>
  (stepLists[method] ?? []).map((s) => ({ step_id: s.id, safety: s.safety, text_en: texts.en[`${method}.${s.id}`] ?? '', text_de: texts.de[`${method}.${s.id}`] ?? '' }));

interface Stored {
  published?: { revision: number; published_at: string; hero_photo_id?: string; steps: { step_id: string; text_en: string; text_de: string; photo_id?: string }[] };
  draft?: { base_revision: number; hero_photo_id?: string; steps: { step_id: string; text_en: string; text_de: string; photo_id?: string }[] };
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ulid = (n: number): string => `01HZX3K9Q7M2N4P5R6S8T0V1${CROCKFORD[Math.floor(n / 32) % 32] ?? '0'}${CROCKFORD[n % 32] ?? '0'}`;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/**
 * A JPEG answer whose `blob()` is the test environment's own Blob (jsdom's). Node's Response returns
 * Node's Blob, and jsdom's Blob constructor turns a Node Blob into the text "[object Blob]" (13 bytes)
 * on Node 22 (CI), so `new Blob([blob])` in the page code made a 13-byte picture there. A browser has
 * one Blob; this makes the fake behave like it, whatever the Node version.
 */
function jpegResponse(): Response {
  const response = new Response(JPEG, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  Object.defineProperty(response, 'blob', { value: () => Promise.resolve(new Blob([JPEG], { type: 'image/jpeg' })) });
  return response;
}

export class FakeServer {
  public readonly calls: Call[] = [];
  public readonly stored = new Map<string, Stored>();
  /** Photo ids with an uploaded object. */
  public readonly objects = new Set<string>();
  public revision = 0;
  public failNext: { readonly match: RegExp; readonly status: number }[] = [];
  /** When set, the next presigned POST to storage answers this status. */
  public storageStatus = 204;
  private counter = 10;
  private readonly targets = new Map<string, { method: string; step: string | undefined }>();

  public readonly fetchFn: typeof fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    if (url.origin === new URL(BUCKET_URL).origin) {
      this.calls.push({ method, path: `storage${url.pathname}`, body: undefined });
      const key = init?.body instanceof FormData ? init.body.get('key') : null;
      const photoId = typeof key === 'string' ? /([0-9A-Z]{26})\.jpg$/.exec(key)?.[1] : undefined;
      if (photoId !== undefined && this.storageStatus === 204) this.uploaded.add(photoId);
      return Promise.resolve(new Response(null, { status: this.storageStatus }));
    }
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, path: url.pathname, body });
    const forced = this.failNext.findIndex((f) => f.match.test(`${method} ${url.pathname}`));
    if (forced >= 0) {
      const [f] = this.failNext.splice(forced, 1);
      return Promise.resolve(new Response(null, { status: f?.status ?? 500 }));
    }
    return Promise.resolve(this.route(method, url.pathname, body));
  }) as typeof fetch;

  public readonly api = new AdminApi(this.fetchFn, 'token', API_URL);

  private json(status: number, value: unknown): Response {
    return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  }

  public view(methodId: string): TutorialMethod {
    const s = this.stored.get(methodId) ?? {};
    return { method_id: methodId, seed: seedOf(methodId), ...(s.published === undefined ? {} : { published: s.published }), ...(s.draft === undefined ? {} : { draft: s.draft }) };
  }

  private shown(methodId: string): ReturnType<typeof baselineOf> {
    const m = this.view(methodId);
    return m.draft === undefined ? baselineOf(m) : { heroPhotoId: m.draft.hero_photo_id, steps: m.draft.steps };
  }

  private ensureDraft(methodId: string): NonNullable<Stored['draft']> {
    const s = this.stored.get(methodId) ?? {};
    this.stored.set(methodId, s);
    if (s.draft === undefined) {
      const base = baselineOf(this.view(methodId));
      s.draft = { base_revision: s.published?.revision ?? 0, ...(base.heroPhotoId === undefined ? {} : { hero_photo_id: base.heroPhotoId }), steps: base.steps.map((x) => ({ ...x })) };
    }
    return s.draft;
  }

  private route(method: string, path: string, body: unknown): Response {
    let m: RegExpExecArray | null;
    if (method === 'GET' && path === '/admin/tutorials') return this.json(200, this.list());
    if (method === 'GET' && (m = /^\/admin\/photos\/([0-9A-Z]{26})$/.exec(path)) !== null) {
      return this.objects.has(m[1] ?? '') ? jpegResponse() : new Response(null, { status: 404 });
    }
    m = /^\/admin\/tutorials\/([a-z_0-9]+)(\/.*)?$/.exec(path);
    if (m === null) return new Response(null, { status: 404 });
    const id = m[1] ?? '';
    const rest = m[2] ?? '';
    if (!METHODS.includes(id)) return new Response(null, { status: 404 });
    const published = this.stored.get(id)?.published?.revision ?? 0;
    if (method === 'GET' && rest === '') return this.json(200, this.view(id));
    let r: RegExpExecArray | null;
    if (method === 'PUT' && (r = /^\/steps\/([a-z_0-9]+)$/.exec(rest)) !== null) {
      const step = r[1] ?? '';
      const seed = seedOf(id).find((x) => x.step_id === step);
      const b = body as { base_revision: number; text_en: string; text_de: string };
      if (seed === undefined) return new Response(null, { status: 404 });
      const existing = this.stored.get(id)?.draft;
      if (b.base_revision !== published || (existing !== undefined && existing.base_revision !== published)) return new Response(null, { status: 409 });
      const problems = checkStep(id, seed.safety, b.text_en, b.text_de);
      if (problems.en.length + problems.de.length + problems.pair.length > 0) return this.json(422, problems);
      const draft = this.ensureDraft(id);
      const target = draft.steps.find((x) => x.step_id === step);
      if (target !== undefined) {
        target.text_en = b.text_en;
        target.text_de = b.text_de;
      }
      return this.json(200, this.view(id));
    }
    if (method === 'DELETE' && rest === '/draft') {
      const s = this.stored.get(id);
      if (s !== undefined) delete s.draft;
      return this.json(200, this.view(id));
    }
    if (method === 'POST' && rest === '/photos') {
      const photoId = ulid(this.counter++);
      const step = (body as { step_id?: string }).step_id;
      this.targets.set(photoId, { method: id, step });
      return this.json(201, {
        photo_id: photoId,
        upload: {
          url: BUCKET_URL,
          fields: {
            key: `uploads/operator/${photoId}.jpg`,
            bucket: 'cupmark-dev-photos-123456789012',
            content_type: 'image/jpeg',
            policy: 'cG9saWN5',
            x_amz_algorithm: 'AWS4-HMAC-SHA256',
            x_amz_credential: 'AKIAABCDEFGHIJKLMNOP/20261214/eu-central-1/s3/aws4_request',
            x_amz_date: '20261214T100000Z',
            x_amz_signature: 'a'.repeat(64),
          },
        },
      });
    }
    if (method === 'POST' && (r = /^\/photos\/([0-9A-Z]{26})\/complete$/.exec(rest)) !== null) {
      const photoId = r[1] ?? '';
      const target = this.targets.get(photoId);
      if (target === undefined) return new Response(null, { status: 404 });
      if (!this.objects.has(photoId) && !this.uploaded.has(photoId)) return new Response(null, { status: 409 });
      this.objects.add(photoId);
      const draft = this.ensureDraft(id);
      if (target.step === undefined) draft.hero_photo_id = photoId;
      else {
        const step = draft.steps.find((x) => x.step_id === target.step);
        if (step !== undefined) step.photo_id = photoId;
      }
      return this.json(200, this.view(id));
    }
    if (method === 'DELETE' && (r = /^\/steps\/([a-z_0-9]+)\/photo$/.exec(rest)) !== null) {
      const draft = this.ensureDraft(id);
      const step = draft.steps.find((x) => x.step_id === r?.[1]);
      if (step !== undefined) delete step.photo_id;
      return this.json(200, this.view(id));
    }
    if (method === 'DELETE' && rest === '/hero_photo') {
      delete this.ensureDraft(id).hero_photo_id;
      return this.json(200, this.view(id));
    }
    if (method === 'POST' && (rest === '/publication/dry_run' || rest === '/publication')) {
      const b = body as { expected_revision: number; confirmation_id?: string };
      const view = this.view(id);
      const problem = this.publishProblem(view, b.expected_revision, published);
      if (problem) return new Response(null, { status: 409 });
      const draft = view.draft;
      if (draft === undefined) return new Response(null, { status: 409 });
      const diff = differenceOf(baselineOf(view), { heroPhotoId: draft.hero_photo_id, steps: draft.steps });
      if (rest === '/publication/dry_run') {
        return this.json(200, {
          confirmation_id: ulid(900),
          expires_at: '2026-12-14T10:10:00Z',
          effect: { items_affected: diff.steps, texts_changed: diff.texts, photos_changed: diff.photos, heroes_changed: diff.hero, to_revision: this.revision + 1 },
        });
      }
      if (b.confirmation_id !== ulid(900)) return new Response(null, { status: 409 });
      this.revision += 1;
      const s = this.stored.get(id);
      if (s?.draft !== undefined) {
        s.published = { revision: this.revision, published_at: '2026-12-14T10:05:00Z', ...(s.draft.hero_photo_id === undefined ? {} : { hero_photo_id: s.draft.hero_photo_id }), steps: s.draft.steps };
        // The reverse pointer of every picture the revision shows (M10-T26a); only a withdrawal deletes it.
        for (const photoId of [s.draft.hero_photo_id, ...s.draft.steps.map((x) => x.photo_id)]) if (photoId !== undefined) this.pointers.add(`${id}/${photoId}`);
        delete s.draft;
      }
      return this.json(200, { audit_id: ulid(901) });
    }
    if (method === 'POST' && (r = /^\/pictures\/([0-9A-Z]{26})\/withdrawal(\/dry_run)?$/.exec(rest)) !== null) {
      // M10-T26a, as backend/src/repository/tutorial-store.ts does it: a published picture of this method only; the
      // published state and the draft lose it, the published state under the next revision.
      const photoId = r[1] ?? '';
      const isDry = r[2] !== undefined;
      const b = body as { expected_revision: number; confirmation_id?: string };
      if (!this.pointers.has(`${id}/${photoId}`)) return new Response(null, { status: 404 });
      if (b.expected_revision !== published) return new Response(null, { status: 409 });
      const s = this.stored.get(id) ?? {};
      const pub = s.published;
      const stepsLosing = pub?.steps.filter((x) => x.photo_id === photoId).length ?? 0;
      const heroLosing = pub?.hero_photo_id === photoId ? 1 : 0;
      const changes = stepsLosing + heroLosing > 0;
      if (isDry) {
        return this.json(200, {
          confirmation_id: ulid(950),
          expires_at: '2026-12-14T10:10:00Z',
          effect: { items_affected: 1 + (changes ? 1 : 0), photos_changed: stepsLosing, heroes_changed: heroLosing, ...(changes ? { to_revision: this.revision + 1 } : {}) },
        });
      }
      if (b.confirmation_id !== ulid(950)) return new Response(null, { status: 409 });
      this.pointers.delete(`${id}/${photoId}`);
      const strip = (state: { hero_photo_id?: string; steps: { photo_id?: string }[] }): void => {
        if (state.hero_photo_id === photoId) delete state.hero_photo_id;
        for (const step of state.steps) if (step.photo_id === photoId) delete step.photo_id;
      };
      if (pub !== undefined && changes) {
        this.revision += 1;
        strip(pub);
        pub.revision = this.revision;
        if (s.draft !== undefined && s.draft.base_revision === published) s.draft.base_revision = this.revision;
      }
      if (s.draft !== undefined) strip(s.draft);
      return this.json(200, { audit_id: ulid(951) });
    }
    return new Response(null, { status: 404 });
  }

  /** The server's own reasons to refuse a publish (backend/src/repository/tutorial-store.ts), written out for the tests. */
  private publishProblem(view: TutorialMethod, expected: number, revision: number): boolean {
    const { draft } = view;
    if (draft === undefined || expected !== revision || draft.base_revision !== revision) return true;
    for (const [i, step] of draft.steps.entries()) {
      const seed = view.seed[i];
      if (seed === undefined) return true;
      const p = checkStep(view.method_id, seed.safety, step.text_en, step.text_de);
      if (p.en.length + p.de.length + p.pair.length > 0) return true;
      if ((step.text_en === seed.text_en) !== (step.text_de === seed.text_de)) return true;
    }
    const d = differenceOf(baselineOf(view), { heroPhotoId: draft.hero_photo_id, steps: draft.steps });
    return d.steps + d.hero === 0;
  }

  /** Photo ids whose upload reached storage. */
  public readonly uploaded = new Set<string>();
  /** `<method>/<photo id>` of every published picture that was not withdrawn (the server's reverse pointers). */
  public readonly pointers = new Set<string>();

  private list(): unknown {
    const methods = METHODS.map((id) => {
      const view = this.view(id);
      const shown = this.shown(id);
      const seed = seedOf(id);
      const base = baselineOf(view);
      return {
        method_id: id,
        revision: view.published?.revision ?? 0,
        unpublished_changes: view.draft !== undefined && differenceOf(base, shown).steps + differenceOf(base, shown).hero > 0,
        hero_present: shown.heroPhotoId !== undefined,
        steps: shown.steps.map((s, i) => ({ step_id: s.step_id, text_edited: s.text_en !== seed[i]?.text_en || s.text_de !== seed[i]?.text_de, photo_present: s.photo_id !== undefined })),
      };
    });
    const steps = methods.flatMap((x) => x.steps);
    return {
      revision: this.revision,
      totals: {
        methods: methods.length,
        methods_with_changes: methods.filter((x) => x.unpublished_changes).length,
        steps: steps.length,
        steps_text_edited: steps.filter((x) => x.text_edited).length,
        steps_with_photo: steps.filter((x) => x.photo_present).length,
        heroes: methods.filter((x) => x.hero_present).length,
      },
      methods,
    };
  }
}
