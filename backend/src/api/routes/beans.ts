// The bean catalogue: barcode lookups, the Open Food Facts lookup and beans. Shared, not user-scoped: the caller
// only has to be signed in.
import { IdSchema } from '../../generated/contract.ts';
import type { Bean } from '../../generated/contract.ts';
import type { UserId } from '../../auth/user-id.ts';
import { BarcodeParameterSchema, createBean, getBeanRecord, lookupBarcode, parseBeanCreate } from '../catalogue.ts';
import { withCatalogueCoffee } from '../catalogue-coffees.ts';
import { lookupGate, withoutLookup } from '../coffeedb-gate.ts';
import { empty, json, privateJson } from '../http.ts';
import { idempotencyKeyOf, idempotently } from '../idempotency.ts';
import type { ApiResult } from '../http.ts';
import { ENTITLEMENT_REQUIRED, hasPaidAccess, requirePaid } from '../paid.ts';
import { lookupOpenFoodFacts } from '../open-food-facts.ts';
import type { LookupResult } from '../open-food-facts.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf, run } from './kit.ts';
import type { RouteDef } from './kit.ts';
import type { ApiDependencies } from '../router.ts';
import type { BeanRecord } from '../../repository/index.ts';

/** A bean answer: `private, no-store` when it carries CoffeeDB text (M7-T13). */
export function beanAnswer(status: number, bean: Bean): ApiResult {
  return bean.catalogue_coffee === undefined ? json(status, bean) : privateJson(status, bean);
}

/**
 * A bean as answered on a read (ADR 0093 point 1, not gated: no 403). A bean from a catalogue coffee gets the live
 * lookup (the roaster, the current name) only for a caller with paid access; anyone else gets the kept name with no
 * CoffeeDB call at all. A bean that is not from a catalogue coffee costs no profile read.
 */
async function beanFor(record: BeanRecord, deps: ApiDependencies, user: UserId): Promise<Bean> {
  if (record.catalogueCoffee === undefined || deps.coffeeDb === undefined) return withCatalogueCoffee(record, deps.coffeeDb, user);
  const paid = await hasPaidAccess(deps.store, user, (deps.now ?? defaultNow)());
  return withCatalogueCoffee(record, paid ? deps.coffeeDb : withoutLookup(deps).coffeeDb, user);
}

const beanRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/barcodes/{barcode}',
    parameters: { barcode: BarcodeParameterSchema },
    operation: 'lookupBarcode',
    guard: 'bare',
    handle: async ({ user, params, deps }) => {
      return run(async () => {
        const found = await lookupBarcode(deps.store, params.barcode ?? '');
        return found === undefined ? empty(404) : beanAnswer(200, await beanFor(found, deps, user));
      });
    },
  },
  {
    method: 'GET',
    path: '/barcodes/{barcode}/open_food_facts',
    parameters: { barcode: BarcodeParameterSchema },
    operation: 'lookupOpenFoodFacts',
    guard: 'bare',
    handle: async ({ user, params, deps }) => {
      let found: LookupResult;
      try {
        found = await lookupOpenFoodFacts(deps.store, deps.openFoodFacts, deps.catalogueImages, user, params.barcode ?? '');
      } catch (error) {
        return outcomeOf(error);
      }
      const imageCode = found.status === 200 || found.status === 404 || found.status === 503 ? found.image : undefined;
      const image = imageCode === undefined ? {} : { image: imageCode };
      if (found.status === 200) return { result: json(200, found.product), ...image };
      return {
        result: empty(found.status),
        ...('error' in found ? { error: found.error } : {}),
        ...('reason' in found ? { reason: found.reason } : {}),
        ...image,
      };
    },
  },
  {
    method: 'POST',
    path: '/beans',
    parameters: {},
    operation: 'createBean',
    sharingConsent: true,
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps: given }) => {
      let deps = given;
      const input = parseBeanCreate(event);
      if (input === undefined) return BAD_REQUEST;
      const sent = idempotencyKeyOf(event);
      if (sent === undefined) return BAD_REQUEST;
      const now = (deps.now ?? defaultNow)();
      // A bean from a catalogue coffee reads CoffeeDB, so it is paid (ADR 0093 point 1); one without the field stays free.
      // The order is the token, the body (400), the CoffeeDB switch (off: the 404 of today), the entitlement (403), then the lookup.
      if (input.catalogue_coffee_id !== undefined) {
        if (await lookupGate.on(deps)) {
          const denied = await requirePaid(deps.store, user, now);
          if (denied !== undefined) return { result: denied.result, error: ENTITLEMENT_REQUIRED };
        } else {
          deps = lookupGate.off(deps);
        }
      }
      try {
        return await idempotently({
          store: deps.store,
          user,
          route: 'beans',
          key: sent.key,
          input,
          create: async (write) => beanAnswer(201, await attempt(() => createBean(deps.store, input, user, deps.coffeeDb, now, write), deps.retryDelayMs ?? jitteredDelay)),
          replay: async (id) => {
            const first = await getBeanRecord(deps.store, id);
            return first === undefined ? undefined : beanAnswer(200, await beanFor(first, deps, user));
          },
        });
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
  {
    method: 'GET',
    path: '/beans/{bean_id}',
    parameters: { bean_id: IdSchema },
    operation: 'getBean',
    guard: 'bare',
    handle: async ({ user, params, deps }) => {
      return run(async () => {
        const found = await getBeanRecord(deps.store, params.bean_id ?? '');
        return found === undefined ? empty(404) : beanAnswer(200, await beanFor(found, deps, user));
      });
    },
  },
];

export function beanRoutes(): readonly RouteDef[] {
  return beanRoutesTable;
}
