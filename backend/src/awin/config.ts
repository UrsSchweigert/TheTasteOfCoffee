// The stage settings of the Awin scan (ADR 0121 point 1): the public
// publisher id and the merchants whose offers may be published. Both come from
// the function's environment (infra), so a new merchant needs a
// reviewed change. The redirect checks hosts against the same list.
import { z } from 'zod';
import { AwinScanError } from './errors.ts';

export const AWIN_PUBLISHER_ID_ENV = 'AWIN_PUBLISHER_ID';
/** JSON: `[{"id": <advertiser id>, "hosts": ["<shop host>", ...]}, ...]`. */
export const AWIN_MERCHANTS_ENV = 'AWIN_MERCHANTS';
export const AWIN_FEED_ID_ENV = 'AWIN_FEED_ID';
/** JSON: `["<picture host>", ...]`. */
export const AWIN_PICTURE_HOSTS_ENV = 'AWIN_PICTURE_HOSTS';

const PUBLISHER_ID = /^[0-9]{1,10}$/;
const FEED_ID = /^[0-9]{1,12}$/;
/** A lower-case host name: no scheme, port, path, user or trailing dot. */
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const merchants = z
  .array(z.strictObject({ id: z.int().min(1).max(9_999_999_999), hosts: z.array(z.string().regex(HOST)).min(1).max(10) }))
  .max(20);

const pictureHosts = z.array(z.string().regex(HOST)).min(1).max(10);

/** Advertiser id to the shop hosts its links may point to. */
export type AwinMerchants = ReadonlyMap<number, ReadonlySet<string>>;

export function parseMerchants(value: string | undefined): AwinMerchants {
  let json: unknown;
  try {
    json = JSON.parse(value ?? '');
  } catch {
    throw new AwinScanError('merchant_list');
  }
  const parsed = merchants.safeParse(json);
  if (!parsed.success || new Set(parsed.data.map((entry) => entry.id)).size !== parsed.data.length) throw new AwinScanError('merchant_list');
  return new Map(parsed.data.map((entry) => [entry.id, new Set(entry.hosts)]));
}

/** The id of the merchant's product feed, or undefined when it is empty or unset (no bags). */
export function parseFeedId(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!FEED_ID.test(value)) throw new AwinScanError('feed_id');
  return value;
}

/** The hosts the bag pictures may be downloaded from: a JSON list of host names. */
export function parsePictureHosts(value: string | undefined): ReadonlySet<string> {
  let json: unknown;
  try {
    json = JSON.parse(value ?? '');
  } catch {
    throw new AwinScanError('picture_hosts');
  }
  const parsed = pictureHosts.safeParse(json);
  if (!parsed.success) throw new AwinScanError('picture_hosts');
  return new Set(parsed.data);
}

/** The publisher id, or undefined when it is empty or unset (prod: no scan). Any other shape is a configuration fault. */
export function parsePublisherId(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!PUBLISHER_ID.test(value)) throw new AwinScanError('publisher_id');
  return value;
}
