// Whether the app can still show a stored coffee, from the parts of its row of GET /admin/coffees:
// the same rule the server applies on a save (a hidden or blocked coffee is not, and one with no
// published entry, catalogue coffee or Open Food Facts name has no name left). A rejected bean has
// no row at all.
import type { AdminCoffee } from '../api.ts';

export function isListable(coffee: AdminCoffee | undefined): boolean {
  if (coffee === undefined || coffee.state !== 'visible') return false;
  return coffee.curated?.published_revision !== undefined || coffee.coffeedb !== undefined || coffee.open_food_facts?.name !== undefined;
}
