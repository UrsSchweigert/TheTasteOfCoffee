// The plausibility thresholds the operator can see (ADR 0051, "Thresholds"): the
// current values are the constants of src/aggregation/config.ts; the bounds are
// contracts/audit/ `settings`. M4-T37 adds stored changes; until then the
// current value is the code's. A stored change is shown here but is NOT yet in
// force: the nightly rebuild still reads the constants (see BACKLOG, the task that
// wires CONFIG#THRESHOLDS into it).
import {
  BAG_DOSE_MARGIN_PERCENT,
  BURST_COUNT,
  BURST_WINDOW_MS,
  DAILY_CAP,
  FUTURE_SKEW_MS,
  STRAIGHT_LINING_MIN_BREWS,
} from '../aggregation/config.ts';
import { AUDIT_SETTINGS, AUDIT_SETTING_BOUNDS } from '../generated/audit.ts';
import type { AuditSetting } from '../generated/audit.ts';
import type { Threshold } from '../generated/admin.ts';

/** The value of each setting in `config.ts`. Typed over every setting id, so a new id in the contract fails the build until it is mapped. */
export const CONFIGURED_VALUES: Readonly<Record<AuditSetting, number>> = {
  daily_cap: DAILY_CAP,
  future_skew_ms: FUTURE_SKEW_MS,
  burst_window_ms: BURST_WINDOW_MS,
  burst_count: BURST_COUNT,
  bag_dose_margin_percent: BAG_DOSE_MARGIN_PERCENT,
  straight_lining_min_brews: STRAIGHT_LINING_MIN_BREWS,
};

/** The stored changes (M4-T37), by setting id; a setting with none is at its configured value. */
export type StoredThresholds = Readonly<Partial<Record<AuditSetting, number>>>;

/** The value in force for the operator's page: the stored change if there is one, else the configured one. */
export function currentThreshold(id: AuditSetting, stored: StoredThresholds): number {
  return stored[id] ?? CONFIGURED_VALUES[id];
}

export function listThresholds(stored: StoredThresholds = {}): Threshold[] {
  return AUDIT_SETTINGS.map((id) => {
    const bounds = AUDIT_SETTING_BOUNDS[id];
    return { setting_id: id, value: currentThreshold(id, stored), minimum: bounds.minimum, maximum: bounds.maximum };
  });
}

/** True if `value` is inside the bounds of `id` and on its step (the contract's closed range; anything else is 400). */
export function thresholdInBounds(id: AuditSetting, value: number): boolean {
  const bounds = AUDIT_SETTING_BOUNDS[id];
  return Number.isInteger(value) && value >= bounds.minimum && value <= bounds.maximum && (value - bounds.minimum) % bounds.step === 0;
}
