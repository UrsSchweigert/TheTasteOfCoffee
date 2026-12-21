// The pure limit rules of the coach (M15-T6; ADR 0078 addendum of 2026-12-09, sections 1, 2, 5).
import { describe, expect, it } from 'vitest';
import { UNITS_PER_CREDIT } from '../../src/coach/config.ts';
import { EMPTY_ACCOUNT, NO_BRAKE, admit, brakeHolds, current, globalFits, globalWarning, settled, unitsLeft, withFailure } from '../../src/coach/limits.ts';
import type { CoachAccountState } from '../../src/coach/limits.ts';
import { testConfig } from './support.ts';

const config = testConfig();
const PAID = 500 * UNITS_PER_CREDIT;
const TRIAL = 150 * UNITS_PER_CREDIT;
const T0 = new Date('2026-12-14T10:00:00.000Z');
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function reserved(state: CoachAccountState, now: Date, lock: number, allowance = PAID): CoachAccountState {
  const admission = admit(state, now, config, allowance, id(lock));
  if (!admission.ok) throw new Error(`refused: ${admission.refusal.code}`);
  return admission.state;
}

describe('admit', () => {
  it('reserves the worst case (input bound + 5 x 500 = 4,000 units) everywhere and takes the lock', () => {
    const state = reserved(EMPTY_ACCOUNT, T0, 1);
    expect(state).toMatchObject({ monthUnits: 4000, dayUnits: 4000, lastStartMs: T0.getTime(), month: '2026-12', day: '2026-12-14' });
    expect(state.window).toEqual([{ id: id(1), atMs: T0.getTime(), units: 4000 }]);
    expect(state.lock).toMatchObject({ id: id(1), reservedUnits: 4000, untilMs: T0.getTime() + config.apiTimeoutMs });
  });

  it('refuses a second request while one is in flight, then within 10 seconds of the last start (busy, with the wait)', () => {
    const inFlight = reserved(EMPTY_ACCOUNT, T0, 1);
    expect(admit(inFlight, at(5), config, PAID, id(2))).toEqual({ ok: false, refusal: { code: 'busy', retryAfterSeconds: 24 } });
    const done = settled(inFlight, id(1), { kind: 'charged', units: 3000 }, at(3), config);
    expect(done).toBeDefined();
    expect(admit(done ?? EMPTY_ACCOUNT, at(4), config, PAID, id(2))).toEqual({ ok: false, refusal: { code: 'busy', retryAfterSeconds: 6 } });
    expect(admit(done ?? EMPTY_ACCOUNT, at(10), config, PAID, id(2)).ok).toBe(true);
  });

  it('a lock past the API timeout expires by itself: closed like a failed call (month released, windows keep the worst case)', () => {
    const crashed = reserved(EMPTY_ACCOUNT, T0, 1);
    const later = current(crashed, at(30), config);
    expect(later.lock).toBeUndefined();
    expect(later.monthUnits).toBe(0);
    expect(later.dayUnits).toBe(4000);
    expect(admit(crashed, at(30), config, PAID, id(2)).ok).toBe(true);
  });

  it('admits while the 3-minute window is under 6 credits and refuses at it, until the oldest entry leaves', () => {
    let state = settled(reserved(EMPTY_ACCOUNT, T0, 1), id(1), { kind: 'charged', units: 3000 }, at(1), config) ?? EMPTY_ACCOUNT;
    state = settled(reserved(state, at(10), 2), id(2), { kind: 'charged', units: 3000 }, at(11), config) ?? EMPTY_ACCOUNT;
    expect(admit(state, at(20), config, PAID, id(3))).toEqual({ ok: false, refusal: { code: 'short_window_limit', retryAfterSeconds: 160 } });
    expect(admit(state, at(180), config, PAID, id(3)).ok).toBe(true);
  });

  it('refuses at 60 credits a UTC day until the next UTC midnight', () => {
    const state: CoachAccountState = { ...EMPTY_ACCOUNT, month: '2026-12', day: '2026-12-14', dayUnits: 60_000, monthUnits: 60_000 };
    expect(admit(state, T0, config, PAID, id(1))).toEqual({ ok: false, refusal: { code: 'day_limit', retryAfterSeconds: 14 * 3600 } });
    expect(admit(state, new Date('2026-12-15T00:00:00.000Z'), config, PAID, id(1)).ok).toBe(true);
  });

  it('refuses when the worst case no longer fits the month allowance; 150 credits in the trial, 500 paid', () => {
    const nearlyUsed: CoachAccountState = { ...EMPTY_ACCOUNT, month: '2026-12', monthUnits: TRIAL - 3499 };
    expect(admit(nearlyUsed, T0, config, TRIAL, id(1))).toEqual({ ok: false, refusal: { code: 'allowance_used_up' } });
    expect(admit({ ...nearlyUsed, monthUnits: TRIAL - 4000 }, T0, config, TRIAL, id(1)).ok).toBe(true);
    expect(admit(nearlyUsed, T0, config, PAID, id(1)).ok).toBe(true);
  });

  it('a new UTC month starts a new allowance', () => {
    const used: CoachAccountState = { ...EMPTY_ACCOUNT, month: '2026-11', monthUnits: PAID, day: '2026-11-30', dayUnits: 0 };
    expect(admit(used, T0, config, PAID, id(1)).ok).toBe(true);
    expect(unitsLeft(used, T0, config, PAID)).toBe(PAID);
  });
});

describe('settled', () => {
  it('a charged answer counts its real units everywhere', () => {
    const state = settled(reserved(EMPTY_ACCOUNT, T0, 1), id(1), { kind: 'charged', units: 2800 }, at(2), config);
    expect(state).toMatchObject({ monthUnits: 2800, dayUnits: 2800, lock: undefined });
    expect(state?.window).toEqual([{ id: id(1), atMs: T0.getTime(), units: 2800 }]);
  });

  it('a dropped answer is released from the month and keeps its real units in the day and the window', () => {
    const state = settled(reserved(EMPTY_ACCOUNT, T0, 1), id(1), { kind: 'released', units: 2800 }, at(2), config);
    expect(state).toMatchObject({ monthUnits: 0, dayUnits: 2800 });
    expect(state?.window[0]?.units).toBe(2800);
  });

  it('a failed call without token counts is released from the month and keeps the worst case in the windows', () => {
    const state = settled(reserved(EMPTY_ACCOUNT, T0, 1), id(1), { kind: 'released' }, at(2), config);
    expect(state).toMatchObject({ monthUnits: 0, dayUnits: 4000 });
    expect(state?.window[0]?.units).toBe(4000);
  });

  it('does nothing for a lock that is no longer there', () => {
    expect(settled(EMPTY_ACCOUNT, id(1), { kind: 'charged', units: 1 }, T0, config)).toBeUndefined();
    expect(settled(reserved(EMPTY_ACCOUNT, T0, 1), id(2), { kind: 'charged', units: 1 }, T0, config)).toBeUndefined();
  });

  it('a reservation of last month settled in the new one leaves the new month alone', () => {
    const late = reserved(EMPTY_ACCOUNT, new Date('2026-11-30T23:59:55.000Z'), 1);
    const state = settled(late, id(1), { kind: 'charged', units: 3000 }, new Date('2026-12-01T00:00:05.000Z'), config);
    expect(state).toMatchObject({ month: '2026-12', monthUnits: 0, dayUnits: 0 });
  });
});

describe('the global cap and the brake', () => {
  it('fits while one more worst case stays at or under the cap; warns at 80 percent', () => {
    const worst = 1500 * 1100 + 500 * 5500;
    expect(globalFits(config.globalCapNano - worst, config)).toBe(true);
    expect(globalFits(config.globalCapNano - worst + 1, config)).toBe(false);
    expect(globalWarning(config.globalCapNano * 0.8 - 1, config)).toBe(false);
    expect(globalWarning(config.globalCapNano * 0.8, config)).toBe(true);
  });

  it('engages after 5 failures within 1 minute and holds for 5 minutes', () => {
    let brake = NO_BRAKE;
    for (let n = 0; n < 4; n += 1) brake = withFailure(brake, at(n * 10), config);
    expect(brakeHolds(brake, at(40))).toBe(false);
    brake = withFailure(brake, at(50), config);
    expect(brakeHolds(brake, at(50))).toBe(true);
    expect(brakeHolds(brake, at(50 + 299))).toBe(true);
    expect(brakeHolds(brake, at(50 + 300))).toBe(false);
  });

  it('failures older than a minute do not count', () => {
    let brake = NO_BRAKE;
    for (let n = 0; n < 5; n += 1) brake = withFailure(brake, at(n * 20), config);
    expect(brakeHolds(brake, at(80))).toBe(false);
  });
});

describe('the brew route’s window set', () => {
  function brewReserved(state: CoachAccountState, now: Date, lock: number): CoachAccountState {
    const admission = admit(state, now, config, PAID, id(lock), 'brew');
    if (!admission.ok) throw new Error(`refused: ${admission.refusal.code}`);
    return admission.state;
  }

  it('a brew reservation counts in the brew window and day, the month and the lock are shared', () => {
    const state = brewReserved(EMPTY_ACCOUNT, T0, 1);
    expect(state).toMatchObject({ monthUnits: 4000, dayUnits: 0, window: [], brewDay: '2026-12-14', brewDayUnits: 4000 });
    expect(state.brewWindow).toEqual([{ id: id(1), atMs: T0.getTime(), units: 4000 }]);
    expect(state.lock).toMatchObject({ id: id(1), windows: 'brew' });
    expect(admit(state, at(1), config, PAID, id(2))).toMatchObject({ ok: false, refusal: { code: 'busy' } });
  });

  it('the brew limits are 12 credits in the window and 100 a day, the explanation limits 6 and 60, each on its own set', () => {
    const fullBrew: CoachAccountState = { ...EMPTY_ACCOUNT, month: '2026-12', day: '2026-12-14', brewDay: '2026-12-14', brewWindow: [{ id: id(1), atMs: T0.getTime(), units: 12_000 }] };
    expect(admit(fullBrew, at(20), config, PAID, id(2), 'brew')).toMatchObject({ ok: false, refusal: { code: 'short_window_limit' } });
    expect(admit(fullBrew, at(20), config, PAID, id(2)).ok).toBe(true);
    const underBrew: CoachAccountState = { ...fullBrew, brewWindow: [{ id: id(1), atMs: T0.getTime(), units: 11_999 }], window: [{ id: id(3), atMs: T0.getTime(), units: 6000 }] };
    expect(admit(underBrew, at(20), config, PAID, id(2), 'brew').ok).toBe(true);
    expect(admit(underBrew, at(20), config, PAID, id(2))).toMatchObject({ ok: false, refusal: { code: 'short_window_limit' } });
    const brewDay: CoachAccountState = { ...EMPTY_ACCOUNT, month: '2026-12', day: '2026-12-14', dayUnits: 60_000, brewDay: '2026-12-14', brewDayUnits: 100_000 };
    expect(admit(brewDay, at(20), config, PAID, id(2), 'brew')).toMatchObject({ ok: false, refusal: { code: 'day_limit' } });
    expect(admit({ ...brewDay, brewDayUnits: 99_999 }, at(20), config, PAID, id(2), 'brew').ok).toBe(true);
    expect(admit({ ...brewDay, brewDayUnits: 99_999 }, at(20), config, PAID, id(2))).toMatchObject({ ok: false, refusal: { code: 'day_limit' } });
  });

  it('the brew day rolls over at the UTC day and is not set by an explanation', () => {
    const state = brewReserved(EMPTY_ACCOUNT, T0, 1);
    const nextDay = current(state, new Date('2026-12-15T00:00:01.000Z'), config);
    expect(nextDay).toMatchObject({ brewDay: undefined, brewDayUnits: 0 });
    expect(reserved(EMPTY_ACCOUNT, T0, 2)).toMatchObject({ brewDay: undefined, brewDayUnits: 0, brewWindow: [] });
  });

  it('a released brew call gives the month back and keeps its units in the brew set only', () => {
    const state = brewReserved(EMPTY_ACCOUNT, T0, 1);
    const after = settled(state, id(1), { kind: 'released', units: 3000 }, at(5), config);
    expect(after).toMatchObject({ monthUnits: 0, dayUnits: 0, window: [], brewDayUnits: 3000, lock: undefined });
    expect(after?.brewWindow).toEqual([{ id: id(1), atMs: T0.getTime(), units: 3000 }]);
  });
});
