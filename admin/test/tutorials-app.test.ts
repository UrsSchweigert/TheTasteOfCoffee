import { beforeEach, describe, expect, it } from 'vitest';
import { openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';
import { setLanguage } from '../src/labels.ts';

const TOTALS = { methods: 1, methods_with_changes: 0, steps: 5, steps_text_edited: 0, steps_with_photo: 0, heroes: 0 };
const LIST = {
  revision: 0,
  totals: TOTALS,
  methods: [{ method_id: 'v60', revision: 0, unpublished_changes: false, hero_present: false, steps: [{ step_id: 'heat_water', text_edited: false, photo_present: false }] }],
};

beforeEach(() => {
  window.sessionStorage.clear();
  setLanguage('en');
});

describe('the Tutorials tab', () => {
  it('is the fifth menu item and shows the list', async () => {
    const handler: Handler = (url) => (url.pathname === '/admin/tutorials' ? { status: 200, body: LIST } : { status: 404 });
    const { root } = await signedIn(handler);
    const items = [...root.querySelectorAll<HTMLButtonElement>('nav button')].map((b) => b.textContent);
    expect(items).toEqual(['Health', 'Audit', 'Shop visit', 'More', 'Coffees', 'Highlight pool', 'Lists', 'Tutorials', 'Placements', 'Deals', 'Thresholds', 'Proposals', 'Decisions', 'Moderated beans', 'People', 'Brands', 'Roasters', 'Contributions', 'Contributors', 'Unverified beans', 'Feedback', 'Coach ratings', 'Sign out']);
    await openView(root, 'Tutorials');
    await settle();
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Tutorials');
    expect(root.querySelector('[data-method="v60"] h3')?.textContent).toBe('V60');
  });

  it('shows the page\'s sign-in again on a 401', async () => {
    const { root } = await signedIn((url) => (url.pathname === '/admin/tutorials' ? { status: 401 } : { status: 404 }));
    await openView(root, 'Tutorials');
    await settle();
    expect(root.querySelector('.sign-in')?.textContent).toContain('Your session ended. Sign in again.');
  });

  it('is labelled in German when the page is German', async () => {
    setLanguage('de');
    const { root } = await signedIn(() => ({ status: 404 }));
    expect([...root.querySelectorAll('nav button')].map((b) => b.textContent)).toContain('Anleitungen');
  });
});
