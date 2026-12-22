// GET and PUT /profile with the three-state sharing switch: a switch that could not be read is 503, never "off".
import { describe, expect, it } from 'vitest';
import { FakeStore } from './fake-store.ts';
import { harness } from './helpers.ts';

const START = new Date('2026-11-25T12:00:00.000Z');
const body = { locale: 'en', consent: { contribute_to_aggregates: false } };

function world(state: () => Promise<'on' | 'off' | 'unread'>) {
  const store = new FakeStore();
  store.now = new Date(START);
  return harness({ store, now: () => new Date(store.now), sharingState: state });
}

describe('sharing switch reading on the profile routes', () => {
  it('on: GET carries sharing and agreements', async () => {
    const w = world(() => Promise.resolve('on'));
    await w.call('PUT', '/profile', { json: body });
    const get = await w.call('GET', '/profile');
    expect(get.status).toBe(200);
    expect(get.body).toHaveProperty('agreements');
    expect(get.body).toHaveProperty('sharing');
  });

  it('off: GET leaves both out, as before', async () => {
    const w = world(() => Promise.resolve('off'));
    await w.call('PUT', '/profile', { json: body });
    const get = await w.call('GET', '/profile');
    expect(get.status).toBe(200);
    expect(get.body).not.toHaveProperty('agreements');
    expect(get.body).not.toHaveProperty('sharing');
  });

  it('unread: GET is 503 with no agreements and no body', async () => {
    let state: 'on' | 'unread' = 'on';
    const w = world(() => Promise.resolve(state));
    await w.call('PUT', '/profile', { json: body });
    state = 'unread';
    const get = await w.call('GET', '/profile');
    expect(get.status).toBe(503);
    expect(JSON.stringify(get.body ?? '')).not.toContain('agreements');
  });

  it('unread: PUT is 503 and writes nothing', async () => {
    const w = world(() => Promise.resolve('unread'));
    const put = await w.call('PUT', '/profile', { json: body });
    expect(put.status).toBe(503);
    expect(w.store.calls).not.toContain('putProfile');
    expect(w.store.profiles.size).toBe(0);
  });

  it('a reader that throws counts as unread', async () => {
    let down = false;
    const w = world(() => (down ? Promise.reject(new Error('down')) : Promise.resolve('on')));
    await w.call('PUT', '/profile', { json: body });
    down = true;
    expect((await w.call('GET', '/profile')).status).toBe(503);
  });
});
