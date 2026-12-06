// Made-up CoffeeDB data for the tests. No real record, text or key: the
// repository is public and CoffeeDB data is not used before the written reply.

/** Has the shape of a key and is none; built here so no key-like literal is in the repository. */
export const FAKE_KEY = `cdb_live_${'0123456789abcdef'.repeat(4)}`;

export const COFFEE_ID = '00000000-0000-4000-8000-000000000001';
export const OTHER_COFFEE_ID = '00000000-0000-4000-8000-000000000002';

export const ROASTER_SLUG = 'example-roasters';
export const OTHER_ROASTER_SLUG = 'other-example-roasters';

export const countryRecord = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  iso_code: 'DE',
  name: 'Exampleland',
  macro_region: 'Example Region',
  ...fields,
});

export const roasterRecord = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  slug: ROASTER_SLUG,
  name: 'Example Roasters',
  city: 'Exampletown',
  country_code: 'de',
  website: 'https://roaster.example',
  coffeedb_url: `https://coffeedb.pro/roasters/${ROASTER_SLUG}`,
  logo_image_url: 'https://images.example/logo.png',
  ...fields,
});

export const coffeeRecord = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: COFFEE_ID,
  roaster_id: '00000000-0000-4000-8000-0000000000a1',
  roaster_slug: ROASTER_SLUG,
  roaster_name: 'Example Roasters',
  name: 'Example Coffee',
  available: true,
  archived: false,
  coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}`,
  country_code: 'ET',
  variety_id: 'example-variety',
  process_id: 'washed',
  roast_level: 'light',
  tasting_notes: ['peach', 'black tea'],
  image_url: 'https://images.example/coffee.jpg',
  price: '12.50',
  ...fields,
});
