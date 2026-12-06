// What our own lists make of a CoffeeDB coffee (M7-T22; ADR 0053 point 5): the
// prefill attributes of the confirm screen, and our English name of a roaster
// country. Both come only from the generated tables of
// contracts/mappings/coffeedb (src/generated/coffeedb-mappings.ts), never from
// a list written here (CLAUDE.md, invariant 2). A value that does not map, or
// whose target is not in the mapping's vocabulary version, is left out, so the
// prefill may be empty. Pure functions: no table, no clock, no CoffeeDB call.
import { BeanAttributesSchema } from '../generated/contract.ts';
import type { BeanAttributes, VocabularyVersion } from '../generated/contract.ts';
import {
  COFFEEDB_COUNTRY_LABELS,
  COFFEEDB_MAPPING_VOCABULARY_VERSION,
  COFFEEDB_ORIGINS,
  COFFEEDB_PROCESSES,
  COFFEEDB_ROAST_LEVELS,
  COFFEEDB_VARIETIES,
} from '../generated/coffeedb-mappings.ts';
import { publishedVocabularies } from '../generated/vocabulary.ts';

/** The CoffeeDB values a prefill is made from (LookupCoffee has them). */
export interface PrefillSource {
  readonly originCountryCode: string | undefined;
  readonly varietyId: string | undefined;
  readonly processId: string | undefined;
  readonly roastLevel: string | undefined;
}

export interface Prefill {
  /** The vocabulary version the ids belong to: the mapping's. */
  readonly vocabularyVersion: VocabularyVersion;
  readonly attributes: BeanAttributes;
}

function mapped(table: ReadonlyMap<string, string>, list: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const target = table.get(value.toLowerCase());
  if (target === undefined) return undefined;
  // The contract's tests hold every target to the named version; checked again so a drift can never reach a response.
  return publishedVocabularies[COFFEEDB_MAPPING_VOCABULARY_VERSION]?.lists[list]?.includes(target) === true ? target : undefined;
}

/** The prefill attributes of a coffee, in the mapping's vocabulary version. */
export function prefillOf(coffee: PrefillSource): Prefill {
  const candidate = {
    process: mapped(COFFEEDB_PROCESSES, 'processes', coffee.processId),
    roast_level: mapped(COFFEEDB_ROAST_LEVELS, 'roast_levels', coffee.roastLevel),
    origin: mapped(COFFEEDB_ORIGINS, 'origins', coffee.originCountryCode),
    variety: mapped(COFFEEDB_VARIETIES, 'varieties', coffee.varietyId),
  };
  const present = Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined));
  const parsed = BeanAttributesSchema.safeParse(present);
  return { vocabularyVersion: COFFEEDB_MAPPING_VOCABULARY_VERSION, attributes: parsed.success ? parsed.data : {} };
}

/** RoasterCountry.label: our English name where the country is in the vocabulary, else CoffeeDB's (cleaned) name. */
export function countryLabel(countryCode: string, sourceName: string): string {
  return COFFEEDB_COUNTRY_LABELS.get(countryCode) ?? sourceName;
}
