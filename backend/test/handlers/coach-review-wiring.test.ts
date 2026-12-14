// The wiring of the coach's session record store (M15-T19) in the two real Lambda entries: the API
// function (src/handlers/api.ts) passes the review store as `coachReview` (its deletions on a flag
// turned off and on DELETE /account), and the coach function (src/handlers/coach.ts) passes the
// store and the review switch as `review`. An unwired store would silently skip a deletion or a
// record; the types make `coachReview` and `review` required, and this test pins the real
// entries. The routers are replaced by stubs that keep what they were given; nothing reaches AWS.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiDependencies } from '../../src/api/router.ts';
import type { CoachApiDependencies } from '../../src/coach/api.ts';
import type * as CoachApiModule from '../../src/coach/api.ts';
import type * as RouterModule from '../../src/api/router.ts';
import { apiEvent } from '../api/helpers.ts';
import { CONFIG_JSON } from '../coach/support.ts';

const built = vi.hoisted(() => ({ api: [] as unknown[], coach: [] as unknown[] }));

vi.mock('../../src/api/router.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  createApi: (deps: unknown) => {
    built.api.push(deps);
    return () => Promise.resolve({ statusCode: 204 });
  },
}));

vi.mock('../../src/coach/api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof CoachApiModule>()),
  createCoachApi: (deps: unknown) => {
    built.coach.push(deps);
    return () => Promise.resolve({ statusCode: 204 });
  },
}));

const ENV = { TABLE_NAME: 'cupmark-test-main', AWS_REGION: 'eu-central-1' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  built.api.length = 0;
  built.coach.length = 0;
});

/** The store's class as the freshly loaded entry sees it (the modules are reset between tests). */
async function reviewClass(): Promise<unknown> {
  return (await import('../../src/repository/coach-review-repository.ts')).CoachReviewRepository;
}

function stubEnv(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

describe('the review store is wired in the real Lambda entries (M15-T19)', () => {
  it('the API function passes it as coachReview (PUT /profile and DELETE /account call it)', async () => {
    stubEnv(ENV);
    const { handler } = await import('../../src/handlers/api.ts');
    expect((await handler(apiEvent('GET', '/profile'))).statusCode).toBe(204);
    expect(built.api).toHaveLength(1);
    const deps = built.api[0] as ApiDependencies;
    expect(deps.coachReview).toBeInstanceOf(await reviewClass());
    expect(typeof deps.coachReview.deleteAllOf).toBe('function');
  });

  it('the coach function passes the store and the review switch as review; the switch is off without its parameter', async () => {
    stubEnv({ ...ENV, COACH_CONFIG: JSON.stringify(CONFIG_JSON) });
    const { handler } = await import('../../src/handlers/coach.ts');
    expect((await handler(apiEvent('GET', '/coach/status'))).statusCode).toBe(204);
    expect(built.coach).toHaveLength(1);
    const coach = (built.coach[0] as CoachApiDependencies).coach;
    expect(coach).toBeDefined();
    expect(coach?.review.records).toBeInstanceOf(await reviewClass());
    // No COACH_REVIEW_SWITCH_PARAMETER: off, without a read.
    expect(await coach?.review.enabled()).toBe(false);
  });

  it('the coach function reads the review switch from COACH_REVIEW_SWITCH_PARAMETER, not the coach switch', async () => {
    stubEnv({ ...ENV, COACH_CONFIG: JSON.stringify(CONFIG_JSON), COACH_SWITCH_PARAMETER: '/cupmark/dev/coach-review-enabled', COACH_REVIEW_SWITCH_PARAMETER: '/cupmark/dev/coach-enabled' });
    const { handler } = await import('../../src/handlers/coach.ts');
    await handler(apiEvent('GET', '/coach/status'));
    const coach = (built.coach[0] as CoachApiDependencies).coach;
    // Each name is of the other switch's form, so both readers refuse it without a read.
    expect(await coach?.enabled()).toBe(false);
    expect(await coach?.review.enabled()).toBe(false);
  });
});
