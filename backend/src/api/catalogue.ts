// The bean catalogue routes (task M1-T4a; docs/04-specification.md F1,
// docs/05-system-design.md Barcode lookup): GET /barcodes/{barcode},
// POST /beans and GET /beans/{bean_id}. The Open Food Facts lookup is in
// open-food-facts.ts (M1-T4b).
//
// The catalogue is shared: any signed-in user may read any bean that is not
// rejected, verified or not (F1 step 3: unverified entries are shown right
// away, ADR 0005). A rejected bean is answered 404 as if it did not exist; its
// barcode pointer is gone (Repository.rejectBean), so a scan can submit a fresh
// entry. The caller's user id is never stored on a bean, so the response
// cannot carry another user's id because the bean holds none. POST /beans
// passes it to the repository only for the tombstone check of a deleted
// account (ADR 0017, Addendum), and, for a bean from a catalogue coffee
// (M7-T23), to the CoffeeDB lookup for the caller's day cap.
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { BeanCreateSchema } from '../generated/contract.ts';
import type { Bean, BeanCreate, OpenFoodFactsProduct } from '../generated/contract.ts';
import { InvalidKeyError, OpenFoodFactsHitMissingError, canonicalBarcode } from '../repository/index.ts';
import type { BeanRecord, IdempotencyWrite, Repository } from '../repository/index.ts';
import { createBeanFromCatalogueCoffee } from './catalogue-coffees.ts';
import type { CoffeeDbDependencies } from './catalogue-coffees.ts';
import { parseBody } from './http.ts';
import type { ApiEvent } from './http.ts';

/** The part of the repository the catalogue routes use. */
export type CatalogueStore = Pick<Repository, 'createBean' | 'getBean' | 'getBeanByBarcode' | 'getOpenFoodFactsCache'>;

function hasValidCheckDigit(value: string): boolean {
  try {
    canonicalBarcode(value);
    return true;
  } catch (error) {
    if (error instanceof InvalidKeyError) return false;
    throw error;
  }
}

/**
 * The `{barcode}` path parameter: the contract's `Barcode` (12 or 13 digits)
 * with a correct GS1 check digit. Anything else is 400 before the store is
 * asked.
 */
export const BarcodeParameterSchema: z.ZodType<string> = z.string().refine(hasValidCheckDigit);

/** Parses and validates a POST /beans body: schema, vocabulary version, then the check digit. Undefined is 400. */
export function parseBeanCreate(event: ApiEvent): BeanCreate | undefined {
  return parseBody(event, BeanCreateSchema, 'BeanCreate', acceptsBeanCreate);
}

/** Checks beyond the schema and the vocabulary: a barcode in the body must have a correct check digit. */
export function acceptsBeanCreate(input: BeanCreate): boolean {
  return input.barcode === undefined || hasValidCheckDigit(input.barcode);
}

/** The record as users may see it, or undefined for a rejected bean or one with only a curated draft (404; ADR 0069 point 1). */
function visible(record: BeanRecord | undefined): BeanRecord | undefined {
  if (record === undefined || record.status === 'rejected' || record.status === 'draft') return undefined;
  // CoffeeDB stays apart (ADR 0061, ADR 0069 point 1): an entry is never made on a catalogue-coffee bean, and if one were stored
  // anyway it would never be answered, so a curated value can never replace or sit beside a CoffeeDB one.
  if (record.catalogueCoffee !== undefined && record.bean.curated !== undefined) {
    return { ...record, bean: Object.fromEntries(Object.entries(record.bean).filter(([name]) => name !== 'curated')) as Bean };
  }
  return record;
}

/** GET /barcodes/{barcode}: the record the canonical EAN-13 points to; undefined is 404. The router joins catalogue_coffee (M7-T13). */
export async function lookupBarcode(store: Pick<CatalogueStore, 'getBeanByBarcode'>, barcode: string): Promise<BeanRecord | undefined> {
  return visible(await store.getBeanByBarcode(canonicalBarcode(barcode)));
}

/** GET /beans/{bean_id}: the record; undefined (404) if there is none or it was rejected. The router joins catalogue_coffee (M7-T13). */
export async function getBeanRecord(store: Pick<CatalogueStore, 'getBean'>, beanId: string): Promise<BeanRecord | undefined> {
  return visible(await store.getBean(beanId));
}

/** The bean as stored, for the routes that only need to know it exists (community, top recipes); undefined if there is none or it was rejected. */
export async function getBean(store: Pick<CatalogueStore, 'getBean'>, beanId: string): Promise<Bean | undefined> {
  return (await getBeanRecord(store, beanId))?.bean;
}

/**
 * POST /beans: a new unverified bean. Every picked attribute goes into
 * `picked_attributes` (source "user"); `operator_attributes` starts empty.
 *
 * With `open_food_facts_confirmed: true` (the schema makes it need a barcode)
 * the server reads its own Open Food Facts cache for the barcode (M1-T4b) and
 * copies the hit's name and brand into the `open_food_facts` group, whose name
 * is the source tag of each field in it (D5, ODbL), with
 * `open_food_facts_match: true`. No cached entry, or a cached miss, is
 * OpenFoodFactsHitMissingError (409): the app must call GET
 * /barcodes/{barcode}/open_food_facts first. Hits never expire and are never
 * overwritten, so the copy cannot go stale between the read and the write.
 * `false` is the same as leaving it out. A barcode that already points to a
 * bean is BarcodeTakenError (409), from the repository's transaction.
 *
 * With a `catalogue_coffee_id` (never with a barcode: the schema refuses the
 * pair) the bean is made from that coffee (M7-T23, catalogue-coffees.ts).
 */
export async function createBean(
  store: CatalogueStore,
  input: BeanCreate,
  caller: UserId,
  coffeeDb?: CoffeeDbDependencies,
  now: Date = new Date(),
  idempotency?: IdempotencyWrite,
): Promise<Bean> {
  const catalogueCoffeeId = input.catalogue_coffee_id;
  if (catalogueCoffeeId !== undefined) return createBeanFromCatalogueCoffee(store, coffeeDb, { ...input, catalogue_coffee_id: catalogueCoffeeId }, caller, now, idempotency);
  const barcode = input.barcode === undefined ? undefined : canonicalBarcode(input.barcode);
  let openFoodFacts: OpenFoodFactsProduct | undefined;
  if (input.open_food_facts_confirmed === true) {
    const cached = barcode === undefined ? undefined : await store.getOpenFoodFactsCache(barcode);
    if (cached?.kind !== 'hit') throw new OpenFoodFactsHitMissingError('no cached Open Food Facts hit');
    openFoodFacts = cached.product;
  }
  const record = await store.createBean({
    vocabularyVersion: input.vocabulary_version,
    ...(barcode === undefined ? {} : { barcode }),
    openFoodFactsMatch: openFoodFacts !== undefined,
    ...(openFoodFacts === undefined ? {} : { openFoodFacts }),
    pickedAttributes: input.attributes,
  }, caller, idempotency);
  return record.bean;
}
