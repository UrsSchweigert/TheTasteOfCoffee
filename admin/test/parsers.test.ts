import { describe, expect, it } from 'vitest';
import { parseApplied, parseDryRun, parsePlacementCounters, parseThresholdList } from '../src/api.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const dry = { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1 } };
const row = { placement_id: 'roaster_spotlight', day: '2026-12-08', counts: { shown: 1, tapped: 1, opened_in_store: 0 } };
const threshold = { setting_id: 'daily_cap', value: 5, minimum: 1, maximum: 10 };

describe('the write and read parsers of M4-T40a', () => {
  it('accept the contract shapes', () => {
    expect(parseDryRun(dry)?.confirmation_id).toBe(CONF);
    expect(parseApplied({ audit_id: CONF, created_id: CONF, run_id: CONF })).toEqual({ audit_id: CONF, created_id: CONF });
    expect(parsePlacementCounters({ items: [row] })).toHaveLength(1);
    expect(parseThresholdList({ items: [threshold] })).toHaveLength(1);
  });

  it('reject an unknown top-level property of a dry run', () => {
    expect(parseDryRun({ ...dry, extra: 1 })).toBeUndefined();
  });

  it('reject an unknown property of an applied answer, and a malformed created_id or run_id', () => {
    expect(parseApplied({ audit_id: CONF, extra: 1 })).toBeUndefined();
    expect(parseApplied({ audit_id: CONF, created_id: 'x' })).toBeUndefined();
    expect(parseApplied({ audit_id: CONF, run_id: 3 })).toBeUndefined();
  });

  it('reject extra keys in a counter row and in its counts', () => {
    expect(parsePlacementCounters({ items: [{ ...row, user: 'x' }] })).toBeUndefined();
    expect(parsePlacementCounters({ items: [{ ...row, counts: { ...row.counts, clicks: 1 } }] })).toBeUndefined();
  });

  it('bound counters at 1e9, in rows and in the dry run effect', () => {
    expect(parsePlacementCounters({ items: [{ ...row, counts: { ...row.counts, shown: 1e9 } }] })).toHaveLength(1);
    expect(parsePlacementCounters({ items: [{ ...row, counts: { ...row.counts, shown: 1e9 + 1 } }] })).toBeUndefined();
    expect(parseDryRun({ ...dry, effect: { items_affected: 1e9 + 1 } })).toBeUndefined();
  });

  it('check a counter day is a real calendar day', () => {
    expect(parsePlacementCounters({ items: [{ ...row, day: '2026-02-30' }] })).toBeUndefined();
    expect(parsePlacementCounters({ items: [{ ...row, day: '2026-13-01' }] })).toBeUndefined();
  });

  it('check minimum <= value <= maximum of a threshold, and refuse extra keys', () => {
    expect(parseThresholdList({ items: [{ ...threshold, value: 0 }] })).toBeUndefined();
    expect(parseThresholdList({ items: [{ ...threshold, value: 11 }] })).toBeUndefined();
    expect(parseThresholdList({ items: [{ ...threshold, minimum: 6 }] })).toBeUndefined();
    expect(parseThresholdList({ items: [{ ...threshold, value: 1 }, { ...threshold, setting_id: 'burst_count', value: 10 }] })).toHaveLength(2);
    expect(parseThresholdList({ items: [{ ...threshold, step: 1 }] })).toBeUndefined();
  });
});
