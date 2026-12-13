// The nearby shops lookup (M11-T33; ADR 0088 addendum 5 points 2 to 6; contract
// GET /admin/nearby_shops of contracts/admin.openapi.yaml 0.6.0).
//
// The operator taps "Find my shop"; the page sends its position rounded to
// thousandths of a degree. This module asks one public OpenStreetMap Overpass
// instance for shops within 150 m and answers closed ids only: a shop kind, an
// optional chain and a distance band. Every OSM tag is read here, mapped by code
// and thrown away; the answer is built from closed lists and checked against the
// contract's strict schema before it leaves, so no name, address, id or other OSM
// text can reach a response.
//
// The position is never stored or logged: this module has no logger and no store.
// Its only memory is an in-process cache of closed-id answers for ten minutes
// (dies with the container) and the per-operator rate limit. No retry, one request
// in flight, three seconds, no key, no SDK (plain fetch).
import { ChainIdSchema, NearbyShopsSchema } from '../generated/admin.ts';
import type { ChainId, DistanceBand, NearbyShops, ShopKind } from '../generated/admin.ts';

/** The fixed outbound User-Agent: no personal data (addendum 5 point 4). */
export const OVERPASS_USER_AGENT = 'cupmark-operator-tools/1';
export const OVERPASS_TIMEOUT_MS = 3000;
export const SEARCH_RADIUS_M = 150;
export const MAX_CANDIDATES = 3;
export const CACHE_TTL_MS = 10 * 60 * 1000;
export const CACHE_MAX_ENTRIES = 64;
export const RATE_LIMIT_PER_MINUTE = 12;
/** An Overpass answer bigger than this is not read (`out ... 10` returns a few kilobytes). */
const MAX_ANSWER_BYTES = 256 * 1024;

/** The switch parameter: exactly the stage's own, so no other project's parameter can be named (invariant 9). */
export const NEARBY_SWITCH_PARAMETER = /^\/cupmark\/(?:dev|prod)\/nearby-shops-enabled$/;
export const NEARBY_SWITCH_PARAMETER_ENV = 'NEARBY_SHOPS_PARAMETER';
export const OVERPASS_HOST_ENV = 'OVERPASS_HOST';
/** A bare host name; any other value (or none) means there is no host and the lookup answers available false: no fallback to another host. */
const HOST_NAME = /^(?=.{1,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// ---- tags to closed ids (by code only) ----

type Tags = Readonly<Record<string, string>>;

/** brand:wikidata ids, checked before the names. Verify against Wikidata when changing. */
const WIKIDATA: Readonly<Record<string, ChainId>> = {
  Q125054: 'aldi',
  Q41171373: 'aldi',
  Q41171672: 'aldi',
  Q151954: 'lidl',
  Q16968817: 'rewe',
  Q701755: 'edeka',
  Q685967: 'kaufland',
  Q284688: 'penny',
  Q879858: 'netto',
  Q266572: 'dm',
  Q316004: 'rossmann',
};

/** Lower case, umlauts and sharp s spelt out, so "Müller" and "MUELLER" meet. Fixed patterns run on this. */
function fold(text: string): string {
  return text.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss');
}

const NAME_PATTERNS: readonly (readonly [ChainId, RegExp])[] = [
  ['aldi', /\baldi\b/],
  ['lidl', /\blidl\b/],
  ['rewe', /\brewe\b/],
  ['edeka', /\bedeka\b/],
  ['kaufland', /\bkaufland\b/],
  ['penny', /\bpenny\b/],
  ['netto', /\bnetto\b/],
  ['dm', /^dm\b|\bdm-drogerie/],
  ['rossmann', /\brossmann\b/],
  ['tegut', /\btegut\b/],
  ['denns', /\bdenn['’]?s\b/],
  ['alnatura', /\balnatura\b/],
  ['globus', /\bglobus\b/],
  ['real', /^real\b/],
  ['marktkauf', /\bmarktkauf\b/],
  ['nahkauf', /\bnahkauf\b/],
  ['budni', /\bbudni(?:kowsky)?\b/],
  ['mueller', /^mueller\b/],
];

function chainOf(tags: Tags): ChainId | undefined {
  const wikidata = tags['brand:wikidata'];
  if (wikidata !== undefined && Object.hasOwn(WIKIDATA, wikidata)) return WIKIDATA[wikidata];
  // brand first, then name.
  for (const text of [tags.brand, tags.name]) {
    if (text === undefined) continue;
    const folded = fold(text);
    for (const [chain, pattern] of NAME_PATTERNS) if (pattern.test(folded)) return chain;
  }
  // A brand that matches no pattern is "other"; no brand and no match: no chain.
  return tags.brand === undefined ? undefined : 'other';
}

const DISCOUNTERS: ReadonlySet<ChainId> = new Set<ChainId>(['aldi', 'lidl', 'penny', 'netto']);
const SUPERMARKET_SHOPS: ReadonlySet<string> = new Set(['supermarket', 'convenience', 'department_store', 'general', 'wholesale', 'greengrocer']);
const ROASTER_SHOPS: ReadonlySet<string> = new Set(['coffee', 'tea']);
/** Other food and drugstore shops that are worth suggesting as "other"; any other `shop` value is dropped. */
const OTHER_SHOPS: ReadonlySet<string> = new Set(['variety_store', 'chemist', 'deli', 'health_food', 'organic', 'bakery', 'butcher', 'confectionery', 'beverages', 'kiosk']);

interface Classified {
  readonly kind: ShopKind;
  readonly chain: ChainId | undefined;
}

/** The kind and chain of one OSM element, or undefined when it is not a place the operator could be buying beans. */
export function classify(tags: Tags): Classified | undefined {
  const shop = tags.shop;
  let kind: ShopKind;
  if (tags.craft === 'roaster' || (shop !== undefined && ROASTER_SHOPS.has(shop))) kind = 'roaster_shop';
  else if (tags.amenity === 'cafe') kind = 'cafe';
  else if (shop === 'discount') kind = 'discounter';
  else if (shop !== undefined && SUPERMARKET_SHOPS.has(shop)) kind = 'supermarket';
  else if (shop !== undefined && OTHER_SHOPS.has(shop)) kind = 'other';
  else return undefined;
  const chain = chainOf(tags);
  // A discounter chain wins over the OSM tag, which is often just `supermarket`; only for a food shop, never a cafe or a roastery.
  if (chain !== undefined && DISCOUNTERS.has(chain) && (kind === 'supermarket' || kind === 'other')) kind = 'discounter';
  return { kind, chain };
}

// ---- distance ----

const EARTH_RADIUS_M = 6_371_000;

export function distanceMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bandOf(metres: number): DistanceBand | undefined {
  if (metres <= 50) return 'under_50m';
  if (metres <= 100) return 'under_100m';
  if (metres <= SEARCH_RADIUS_M) return 'under_250m';
  return undefined;
}

// ---- Overpass ----

/** The shop values the mapping can use, as one constant regex for the query (so the 10 results are useful). Built from the mapping's own sets. */
const WANTED_SHOPS = `^(${[...SUPERMARKET_SHOPS, ...ROASTER_SHOPS, ...OTHER_SHOPS, 'discount'].join('|')})$`;

function overpassQuery(lat: number, lon: number): string {
  const around = `(around:${String(SEARCH_RADIUS_M)},${lat.toFixed(3)},${lon.toFixed(3)})`;
  return `[out:json][timeout:3];(nwr${around}["shop"~"${WANTED_SHOPS}"];nwr${around}["amenity"="cafe"];nwr${around}["craft"="roaster"];);out tags center 10;`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Reads the answer defensively; anything unexpected in an element drops that element. Returns undefined if the whole answer is not an Overpass answer. */
function candidatesFrom(answer: unknown, lat: number, lon: number): NearbyShops['candidates'] | undefined {
  if (!isRecord(answer) || !Array.isArray(answer.elements)) return undefined;
  const found: { metres: number; kind: ShopKind; chain: ChainId | undefined }[] = [];
  for (const element of answer.elements as unknown[]) {
    if (!isRecord(element) || !isRecord(element.tags)) continue;
    const tags: Record<string, string> = {};
    for (const [name, value] of Object.entries(element.tags)) if (typeof value === 'string') tags[name] = value;
    const center = isRecord(element.center) ? element.center : element;
    const elementLat = finite(center.lat);
    const elementLon = finite(center.lon);
    if (elementLat === undefined || elementLon === undefined) continue;
    const classified = classify(tags);
    const metres = distanceMetres(lat, lon, elementLat, elementLon);
    if (classified === undefined || bandOf(metres) === undefined) continue;
    found.push({ metres, kind: classified.kind, chain: classified.chain });
  }
  found.sort((a, b) => a.metres - b.metres || a.kind.localeCompare(b.kind) || (a.chain ?? '').localeCompare(b.chain ?? ''));
  const out: NearbyShops['candidates'] = [];
  const seen = new Set<string>();
  for (const entry of found) {
    const band = bandOf(entry.metres);
    if (band === undefined) continue;
    const key = `${entry.kind}/${entry.chain ?? ''}/${band}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ shop_kind: entry.kind, ...(entry.chain === undefined ? {} : { chain_id: ChainIdSchema.parse(entry.chain) }), distance_band: band });
    if (out.length === MAX_CANDIDATES) break;
  }
  return out;
}

// ---- the lookup ----

export interface FetchedAnswer {
  readonly ok: boolean;
  /** The Content-Length header, if any. */
  readonly headers?: { get(name: string): string | null };
  /** The body as a stream, read with a cap; absent: `text()` is used. */
  readonly body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

export type FetchLike = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<FetchedAnswer>;

/** The answer's text, or undefined if it is larger than the cap (Content-Length first, then the stream is cut off at the cap). */
async function readCapped(response: FetchedAnswer): Promise<string | undefined> {
  const declared = Number(response.headers?.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_ANSWER_BYTES) return undefined;
  const stream = response.body;
  if (stream === undefined || stream === null) {
    const text = await response.text();
    return Buffer.byteLength(text, 'utf8') > MAX_ANSWER_BYTES ? undefined : text;
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ANSWER_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export interface NearbyShopsOptions {
  /** True while the switch is on. Called once per lookup; the caller caches it (once per container). */
  readonly enabled: () => Promise<boolean>;
  readonly fetch: FetchLike;
  /** The Overpass host name; absent or not a bare host name: no lookup is made (available false). */
  readonly host?: string | undefined;
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
}

export type NearbyOutcome = { readonly kind: 'answer'; readonly body: NearbyShops } | { readonly kind: 'rate_limited' };

export interface NearbyShopsLookup {
  lookup(operator: string, latMilli: number, lonMilli: number): Promise<NearbyOutcome>;
}

const UNAVAILABLE: NearbyShops = { available: false, candidates: [] };

export function createNearbyShops(options: NearbyShopsOptions): NearbyShopsLookup {
  const now = options.now ?? Date.now;
  const host = options.host !== undefined && HOST_NAME.test(options.host) ? options.host : undefined;
  const cache = new Map<string, { readonly body: NearbyShops; readonly until: number }>();
  const recent = new Map<string, number[]>();
  let inFlight = false;

  const limited = (operator: string, at: number): boolean => {
    for (const [name, list] of recent) if (name !== operator && list.every((time) => at - time >= 60_000)) recent.delete(name);
    const times = (recent.get(operator) ?? []).filter((time) => at - time < 60_000);
    if (times.length >= RATE_LIMIT_PER_MINUTE) {
      recent.set(operator, times);
      return true;
    }
    times.push(at);
    recent.set(operator, times);
    return false;
  };

  const ask = async (host: string, latMilli: number, lonMilli: number): Promise<NearbyShops> => {
    const lat = latMilli / 1000;
    const lon = lonMilli / 1000;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('timeout'));
      }, OVERPASS_TIMEOUT_MS);
    });
    // The racing promise that loses must not become an unhandled rejection.
    timeout.catch(() => undefined);
    try {
      const run = async (): Promise<NearbyShops> => {
        const response = await options.fetch(`https://${host}/api/interpreter`, {
          method: 'POST',
          headers: { 'user-agent': OVERPASS_USER_AGENT, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({ data: overpassQuery(lat, lon) }).toString(),
          signal: controller.signal,
        });
        if (!response.ok) return UNAVAILABLE;
        const text = await readCapped(response);
        if (text === undefined) return UNAVAILABLE;
        const candidates = candidatesFrom(JSON.parse(text) as unknown, lat, lon);
        return candidates === undefined ? UNAVAILABLE : NearbyShopsSchema.parse({ available: true, candidates });
      };
      // A fetch that ignores the signal still ends at the timeout.
      return await Promise.race([run(), timeout]);
    } catch {
      // A timeout, a network error or a non-JSON answer: never an error status, and nothing of it is kept.
      return UNAVAILABLE;
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async lookup(operator, latMilli, lonMilli) {
      const at = now();
      if (limited(operator, at)) return { kind: 'rate_limited' };
      if (host === undefined || !(await options.enabled())) return { kind: 'answer', body: UNAVAILABLE };
      // The key is the rounded point itself, not a wider tile: a neighbour in the same kilometre must get its own distances.
      const key = `${String(latMilli)},${String(lonMilli)}`;
      const hit = cache.get(key);
      if (hit !== undefined && at < hit.until) return { kind: 'answer', body: hit.body };
      cache.delete(key);
      // At most one request in flight per container.
      if (inFlight) return { kind: 'answer', body: UNAVAILABLE };
      inFlight = true;
      try {
        const body = await ask(host, latMilli, lonMilli);
        if (body.available) {
          if (cache.size >= CACHE_MAX_ENTRIES) {
            const oldest = cache.keys().next();
            if (oldest.done !== true) cache.delete(oldest.value);
          }
          cache.set(key, { body, until: at + CACHE_TTL_MS });
        }
        return { kind: 'answer', body };
      } finally {
        inFlight = false;
      }
    },
  };
}

/**
 * The switch, read once per container (addendum 5 point 5): on only when the value is exactly
 * `on`; no name, a name that is not this stage's parameter, a missing or unreadable parameter,
 * or any other value is off. The SDK error is dropped.
 */
export function onceSwitch(
  parameterName: string | undefined,
  read: (name: string) => Promise<string | undefined>,
  /** The only name accepted: the nearby shops switch unless another switch gives its own pattern (the analysis, M11-T19). */
  allowed: RegExp = NEARBY_SWITCH_PARAMETER,
): () => Promise<boolean> {
  let value: Promise<boolean> | undefined;
  return () => {
    if (parameterName === undefined || !allowed.test(parameterName)) return Promise.resolve(false);
    value ??= read(parameterName).then(
      (text) => text === 'on',
      () => false,
    );
    return value;
  };
}
