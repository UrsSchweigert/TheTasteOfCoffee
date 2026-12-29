import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_BAR } from '../src/app.ts';
import { setLanguage } from '../src/labels.ts';
import { openView, settle, signedIn } from './helpers.ts';

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

const handler = (): { status: number } => ({ status: 404 });
const texts = (nodes: Iterable<Element>): (string | null)[] => [...nodes].map((n) => n.textContent);

describe('the bottom menu and More', () => {
  it('keeps the fixed row short: at most four items, More included', async () => {
    const { root } = await signedIn(handler);
    const row = root.querySelectorAll('nav > button');
    expect(row.length).toBeLessThanOrEqual(MAX_BAR);
    expect(texts(row)).toEqual(['Health', 'Audit', 'Shop visit', 'More']);
  });

  it('hides the list until More is tapped, then shows every other view and Sign out as large rows', async () => {
    const { root } = await signedIn(handler);
    const sheet = root.querySelector<HTMLElement>('#more');
    const more = root.querySelector<HTMLButtonElement>('nav > button[aria-controls="more"]');
    expect(sheet?.hidden).toBe(true);
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    more?.click();
    expect(sheet?.hidden).toBe(false);
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    expect(texts(sheet?.querySelectorAll('button') ?? [])).toEqual(['Coffees', 'Highlight pool', 'Lists', 'Tutorials', 'Placements', 'Deals', 'Thresholds', 'Proposals', 'Decisions', 'Moderated beans', 'People', 'Brands', 'Roasters', 'Contributions', 'Contributors', 'Unverified beans', 'Feedback', 'Coach ratings', 'Sign out']);
    expect([...(sheet?.querySelectorAll('button') ?? [])].every((b) => b.classList.contains('more-item'))).toBe(true);
    more?.click();
    expect(sheet?.hidden).toBe(true);
  });

  it('opens the chosen view and closes the list', async () => {
    const { root } = await signedIn(handler);
    root.querySelector<HTMLButtonElement>('nav > button[aria-controls="more"]')?.click();
    [...root.querySelectorAll<HTMLButtonElement>('#more button')].find((b) => b.textContent === 'Thresholds')?.click();
    await settle();
    expect(root.querySelector<HTMLElement>('#more')?.hidden).toBe(true);
    expect(root.querySelector('#view h2')?.textContent).toBe('Thresholds');
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Thresholds');
    expect(root.querySelector('nav > button[aria-controls="more"]')?.hasAttribute('data-active')).toBe(true);
  });

  it('marks More as not active while a bar view is open, and closes the list when a bar entry is chosen', async () => {
    const { root } = await signedIn(handler);
    const more = root.querySelector<HTMLButtonElement>('nav > button[aria-controls="more"]');
    more?.click();
    [...root.querySelectorAll<HTMLButtonElement>('nav > button')].find((b) => b.textContent === 'Audit')?.click();
    await settle();
    expect(root.querySelector<HTMLElement>('#more')?.hidden).toBe(true);
    expect(more?.hasAttribute('data-active')).toBe(false);
  });

  // ADR 0117 (M22-T21): the coach session review is gone from the page.
  it('never asks for coach sessions, on load or while opening every view', async () => {
    const { root, calls } = await signedIn((url) => (url.pathname === '/admin/coach_sessions' ? { status: 200, body: { enabled: true, items: [] } } : { status: 404 }));
    const names = texts(root.querySelectorAll('nav button')).filter((n): n is string => n !== 'More' && n !== 'Sign out' && n !== null);
    expect(names).not.toContain('Coach sessions');
    for (const name of names) await openView(root, name);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe(names.at(-1));
    expect(calls.map((call) => new URL(call.url).pathname)).not.toContain('/admin/coach_sessions');
  });
});
