// Made-up CoffeeDB data for the tests. No real record, text or key: the
// repository is public and CoffeeDB data is not used before the written reply.

/** Has the shape of a key and is none; built here so no key-like literal is in the repository. */
export const FAKE_KEY = `cdb_live_${'0123456789abcdef'.repeat(4)}`;

export const LOT_ID = '00000000-0000-4000-8000-000000000001';
export const OTHER_LOT_ID = '00000000-0000-4000-8000-000000000002';

export const ROASTER_ID = '00000000-0000-4000-8000-0000000000a1';

export const roasterRecord = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: ROASTER_ID,
  slug: 'example-roasters',
  name: 'Example Roasters',
  city: 'Exampletown',
  country_code: 'de',
  website: 'https://roaster.example',
  coffeedb_url: 'https://coffeedb.pro/roasters/example-roasters',
  ...fields,
});

export const lotRecord = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: LOT_ID,
  roaster_id: ROASTER_ID,
  roaster_slug: 'example-roasters',
  roaster_name: 'Example Roasters',
  roaster_logo_url: null,
  name: 'Example Lot',
  available: true,
  archived: false,
  is_enriched: true,
  coffeedb_url: `https://coffeedb.pro/coffees/${LOT_ID}`,
  country_code: 'ET',
  variety_id: 'example-variety',
  process_id: 'washed',
  roast_level: 'light',
  tasting_notes: ['peach', 'black tea'],
  image_url: 'https://images.example/lot.jpg',
  ...fields,
});
