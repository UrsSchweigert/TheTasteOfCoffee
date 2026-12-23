// A made-up CoffeeDB for the "New today" tests (M7-T100): newest-offered lots, single
// coffees and roasters, behind a fake fetch. No real record, text or key.
import { coffeeRecord, roasterRecord } from './fixtures.ts';

export const T0 = Date.parse('2026-12-07T10:00:00.000Z');
export const DAY = 24 * 3600 * 1000;

export interface LotSpec {
  n: number;
  roaster?: number;
  /** The roaster's country as the lot carries it; default DE. */
  country?: string | null;
  daysAgo?: number;
  picture?: boolean;
  available?: boolean;
  name?: string;
  /** The roaster's description, given only by a one-coffee read that asks for the field; null or absent: none. */
  description?: string | null;
}

export const uuidOf = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const slugOf = (r: number): string => `roaster-${String(r).padStart(3, '0')}`;
export const NAMES = (n: number): string => `Coffee ${String(n)} Example`;

function lotRecord(spec: LotSpec): Record<string, unknown> {
  const r = spec.roaster ?? spec.n;
  return coffeeRecord({
    id: uuidOf(spec.n),
    roaster_slug: slugOf(r),
    name: spec.name ?? NAMES(spec.n),
    available: spec.available ?? true,
    released_at: new Date(T0 - (spec.daysAgo ?? 3) * DAY).toISOString(),
    image_url: spec.picture === true ? `https://images.example/lot-${String(spec.n)}.jpg` : null,
    roaster: spec.country === null ? null : { slug: slugOf(r), country_code: spec.country ?? 'DE' },
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '900' } });
}
const page = (data: unknown[], hasMore = false): Response => json({ data, pagination: { has_more: hasMore } });

export interface World {
  lots: LotSpec[];
  /** Coffees the single-coffee read no longer finds. */
  gone: Set<number>;
  roasterGone: Set<string>;
  /** The slugs the German roaster list names; by default the roasters of the lots that say DE. */
  germanRoasters?: string[];
  down: boolean;
  /** List offsets whose page fails (a 500). */
  failOffsets?: Set<number>;
  /** Every one-coffee read, in order: the coffee's number and whether the description field was asked. */
  singleReads?: { n: number; described: boolean }[];
  /** Coffees whose one-coffee read fails (a 500). */
  failSingle?: Set<number>;
}

export function respondWith(world: World): (url: URL) => Response {
  return (url) => {
    if (world.down) return json({ error: { code: 'unavailable' } }, 500);
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/coffee-lots') {
      const offset = Number(url.searchParams.get('offset'));
      if (world.failOffsets?.has(offset) === true) return json({ error: { code: 'unavailable' } }, 500);
      const limit = Number(url.searchParams.get('limit'));
      const offered = world.lots.filter((l) => l.available !== false);
      return page(offered.slice(offset, offset + limit).map(lotRecord), offset + limit < offered.length);
    }
    const one = /^\/coffee-lots\/(.+)$/.exec(path);
    if (one !== null) {
      const spec = world.lots.find((l) => uuidOf(l.n) === one[1]);
      if (spec === undefined || world.gone.has(spec.n)) return json({ error: { code: 'not_found' } }, 404);
      const described = (url.searchParams.get('fields') ?? '').split(',').includes('description');
      world.singleReads?.push({ n: spec.n, described });
      if (world.failSingle?.has(spec.n) === true) return json({ error: { code: 'unavailable' } }, 500);
      return json({ data: described && spec.description !== undefined ? { ...lotRecord(spec), description: spec.description } : lotRecord(spec) });
    }
    const roaster = /^\/roasters\/(.+)$/.exec(path);
    if (roaster !== null) {
      const slug = roaster[1] ?? '';
      return world.roasterGone.has(slug) ? json({ error: { code: 'not_found' } }, 404) : json({ data: roasterRecord({ slug, name: `Roaster ${slug} Example`, city: 'Exampletown' }) });
    }
    if (path === '/roasters') {
      const slugs = world.germanRoasters ?? world.lots.filter((l) => (l.country ?? 'DE') === 'DE').map((l) => slugOf(l.roaster ?? l.n));
      return page([...new Set(slugs)].map((slug) => roasterRecord({ slug, name: `Roaster ${slug} Example` })));
    }
    return json({ error: { code: 'not_found' } }, 404);
  };
}

/** `count` German lots, each of its own roaster, newest first. */
export const germanLots = (count: number, from = 1, extra: Partial<LotSpec> = {}): LotSpec[] => Array.from({ length: count }, (_, i) => ({ n: from + i, daysAgo: 1 + (i % 20), ...extra }));


export const newWorld = (lots: LotSpec[]): World => ({ lots, gone: new Set<number>(), roasterGone: new Set<string>(), down: false });
