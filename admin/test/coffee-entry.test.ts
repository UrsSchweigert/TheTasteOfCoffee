import { describe, expect, it } from 'vitest';
import { coffee, coffeeServer, entry, id, openCoffees, press, rowsOf } from './coffees-helpers.ts';
import type { CoffeeServer } from './coffees-helpers.ts';
import { settle } from './helpers.ts';

const MAKER = { maker_id: id('M1'), name: 'Kaffeehaus', entries: 1, published: 0 };
const CURATED = coffee('B1', { barcode: '4006381333931', curated: entry('B1', { attributes: { roast_level: 'dark' } }), maker_name: 'Kaffeehaus' });
const SCANNED = coffee('B2', {
  open_food_facts: { name: 'OFF name', brand: 'OFF brand' },
  picked_attributes: { process: 'natural', roast_level: 'light' },
  operator_attributes: { roast_level: 'medium' },
});

async function open(server: CoffeeServer, edit?: number): Promise<HTMLElement> {
  const { root } = await openCoffees(server.handler);
  if (edit === undefined) await press(root, 'Add coffee');
  else await press(rowsOf(root)[edit] as HTMLElement, 'Edit');
  return root;
}
const control = (root: ParentNode, name: string): HTMLInputElement => root.querySelector(`form.coffee-form [name="${name}"]`) as HTMLInputElement;
function fill(root: ParentNode, values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    const node = control(root, name);
    node.value = value;
    node.dispatchEvent(new Event('change'));
  }
}
const message = (root: ParentNode): string => root.querySelector('form.coffee-form [role="alert"]')?.textContent ?? '';

describe('add and edit a coffee', () => {
  it('has exactly three typed inputs, with their limits', async () => {
    const root = await open(coffeeServer([], [MAKER]));
    const inputs = [...root.querySelectorAll('input, textarea')];
    expect(inputs.map((i) => [i.getAttribute('name'), i.getAttribute('maxlength')])).toEqual([['barcode', '13'], ['name', '80'], ['new_maker', '60']]);
    expect(control(root, 'barcode').getAttribute('inputmode')).toBe('numeric');
  });

  it('sends nothing while a field breaks its limit', async () => {
    const server = coffeeServer([], [MAKER]);
    const root = await open(server);
    await press(root, 'Save');
    expect(message(root)).toContain('name of 1 to 80');
    fill(root, { name: 'x'.repeat(81) });
    await press(root, 'Save');
    expect(message(root)).toContain('name of 1 to 80');
    fill(root, { name: 'Blend', barcode: '123' });
    await press(root, 'Save');
    expect(message(root)).toContain('12 or 13 digits');
    fill(root, { barcode: '' });
    await press(root, 'Save');
    expect(message(root)).toBe('Choose a maker.');
    fill(root, { maker: 'new', new_maker: 'y'.repeat(61) });
    await press(root, 'Save');
    expect(message(root)).toContain('maker a name of 1 to 60');
    fill(root, { new_maker: 'kaffeehaus' });
    await press(root, 'Save');
    expect(message(root)).toContain('exists already');
    expect(server.posts).toEqual([]);
  });

  it('saves a new coffee after the dry run and shows it in the table', async () => {
    const server = coffeeServer([], [MAKER]);
    server.onApply = () => {
      server.coffees = [CURATED];
    };
    const root = await open(server);
    fill(root, { barcode: '4006381333931', name: '  House blend ', maker: id('M1'), origin: 'kenya' });
    await press(root, 'Save');
    const edit = { barcode: '4006381333931', maker_id: id('M1'), name: 'House blend', vocabulary_version: 8, attributes: { origin: 'kenya' } };
    expect(server.posts).toEqual([{ path: '/admin/curated_entries/dry_run', body: edit }]);
    await press(root, 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/curated_entries', body: { ...edit, confirmation_id: id('C1') } });
    await press(root, 'Close');
    expect(root.querySelector('form.coffee-form')).toBeNull();
    expect(rowsOf(root)).toHaveLength(1);
  });

  it('creates a new maker first, then saves the coffee with its id', async () => {
    const server = coffeeServer([]);
    const root = await open(server);
    fill(root, { name: 'Blend', maker: 'new', new_maker: 'Nord' });
    await press(root, 'Save');
    await press(root, 'Confirm');
    await press(root, 'Close');
    await press(root, 'Confirm');
    expect(server.posts.map((p) => p.path)).toEqual(['/admin/curated_makers/dry_run', '/admin/curated_makers', '/admin/curated_entries/dry_run', '/admin/curated_entries']);
    expect(server.posts[1]?.body).toEqual({ name: 'Nord', confirmation_id: id('C1') });
    expect(server.posts[3]?.body).toMatchObject({ maker_id: id('N1') });
  });

  it('does not create the maker twice when the coffee save is cancelled', async () => {
    const server = coffeeServer([]);
    const root = await open(server);
    fill(root, { name: 'Blend', maker: 'new', new_maker: 'Nord' });
    await press(root, 'Save');
    await press(root, 'Confirm');
    await press(root, 'Close');
    await press(root.querySelector('[role="dialog"]') as HTMLElement, 'Cancel');
    expect(control(root, 'maker').value).toBe(id('N1'));
    await press(root, 'Save');
    expect(server.posts.filter((p) => p.path === '/admin/curated_makers')).toHaveLength(1);
  });

  it('fills an edit from the entry and keeps the barcode the coffee has', async () => {
    const server = coffeeServer([CURATED], [MAKER]);
    const root = await open(server, 0);
    expect([control(root, 'name').value, control(root, 'maker').value, control(root, 'roast_level').value, control(root, 'barcode').value]).toEqual(['House blend', id('M1'), 'dark', '4006381333931']);
    expect(control(root, 'barcode').readOnly).toBe(true);
    await press(root, 'Save');
    expect(server.posts[0]?.body).toEqual({ bean_id: id('B1'), maker_id: id('M1'), name: 'House blend', vocabulary_version: 8, attributes: { roast_level: 'dark' }, expected_revision: 2 });
  });

  it('fills a coffee without an entry from the operator values and picks, never from Open Food Facts', async () => {
    const root = await open(coffeeServer([SCANNED], [MAKER]), 0);
    expect(control(root, 'name').value).toBe('');
    expect(control(root, 'new_maker').value).toBe('');
    expect(control(root, 'maker').value).toBe('');
    expect(control(root, 'process').value).toBe('natural');
    expect(control(root, 'roast_level').value).toBe('medium');
    expect(root.querySelector('form.coffee-form')?.textContent).not.toContain('OFF');
  });

  it('says a stale revision and loads the entry again', async () => {
    const server = coffeeServer([CURATED], [MAKER]);
    server.dryStatus = 409;
    const root = await open(server, 0);
    server.coffees = [coffee('B1', { curated: entry('B1', { revision: 3, name: 'Renamed' }), maker_name: 'Kaffeehaus' })];
    await press(root, 'Save');
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('changed elsewhere');
    await press(root, 'Close');
    await settle();
    expect(message(root)).toContain('changed in the meantime');
    expect(control(root, 'name').value).toBe('Renamed');
  });

  it('keeps what was entered when another reason refuses the save', async () => {
    const server = coffeeServer([], [MAKER]);
    server.dryStatus = 409;
    const root = await open(server);
    fill(root, { name: 'Blend', maker: id('M1') });
    await press(root, 'Save');
    await press(root, 'Close');
    expect(message(root)).toContain('Not saved');
    expect(control(root, 'name').value).toBe('Blend');
  });

  it('offers no Edit for a CoffeeDB coffee', async () => {
    const { root } = await openCoffees(coffeeServer([coffee('B3', { coffeedb: { name: 'Sidamo' } })]).handler);
    expect([...root.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Edit');
  });
});
