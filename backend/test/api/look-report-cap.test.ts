// LOOK_REPORT_DAILY_CAP (M7-T156; ADR 0095 addendum): the daily cap of the look reports is read from the environment
// like PICTURE_DAILY_CAP. Missing, empty or invalid values give the contract's default (30); a plain decimal 1 to 10000 is
// used as it is. The route itself is tested in test/coffeedb/look-reports.test.ts.
import { describe, expect, it } from 'vitest';
import { lookReportCapFromEnv, MAX_LOOK_REPORT_DAILY_CAP } from '../../src/api/config.ts';
import { LOOK_REPORT_DAILY_CAP } from '../../src/api/look-result.ts';

describe('lookReportCapFromEnv (M7-T156)', () => {
  it('is undefined when the variable is missing, so the default applies', () => {
    expect(lookReportCapFromEnv(undefined)).toBeUndefined();
    expect(LOOK_REPORT_DAILY_CAP).toBe(30);
  });

  it('takes a plain decimal from 1 to the largest accepted value, spaces around it trimmed', () => {
    expect(lookReportCapFromEnv('1000')).toBe(1000);
    expect(lookReportCapFromEnv(' 30 ')).toBe(30);
    expect(lookReportCapFromEnv('1')).toBe(1);
    expect(lookReportCapFromEnv(String(MAX_LOOK_REPORT_DAILY_CAP))).toBe(MAX_LOOK_REPORT_DAILY_CAP);
  });

  it('is undefined for anything else: empty, zero, negative, a fraction, letters, too large, a sign or leading zeros', () => {
    for (const value of ['', ' ', '0', '-5', '1.5', 'abc', '1e3', '10001', '+10', '007', '1000 000', 'true']) {
      expect(lookReportCapFromEnv(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});
