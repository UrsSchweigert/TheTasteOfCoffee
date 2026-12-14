// The dial-in rules the coach request is checked against (ADR 0078 point 4, ADR 0083 point e;
// M15-T5). Loaded from contracts/reference/dialin.v1.json, never copied: a change id is allowed
// for a request only if the file lists it for the request's method under one of the rated
// readings (criterion or intensity dimension, and its direction). The phone's advisor chose the
// changes from the same file; the server refuses anything the file would not have given.
import dialin from '../../../contracts/reference/dialin.v1.json' with { type: 'json' };
import type { CoachExplanationRequest, DialinChange } from '../generated/contract.ts';

interface Rule {
  readonly criterion: string;
  readonly direction: string;
  readonly changes: readonly string[];
}

const rules: Readonly<Record<string, readonly Rule[]>> = dialin.rules;

/** Each change id with the brew field it moves and whether it raises or lowers it, as the file states. */
export const DIALIN_CHANGES: ReadonlyMap<string, { readonly field: string; readonly effect: string }> = new Map(
  dialin.changes.map((change) => [change.id, { field: change.field, effect: change.effect }]),
);

/** The change ids the file allows for the request's method and readings. */
export function allowedChanges(request: Pick<CoachExplanationRequest, 'parameters' | 'criteria' | 'intensities'>): ReadonlySet<string> {
  const method = request.parameters.method;
  const methodRules = Object.hasOwn(rules, method) ? (rules[method] ?? []) : [];
  const readings = [
    ...(request.criteria ?? []).map((reading) => ({ id: reading.criterion, direction: reading.direction })),
    ...(request.intensities ?? []).map((reading) => ({ id: reading.dimension, direction: reading.direction })),
  ];
  const allowed = new Set<string>();
  for (const reading of readings) {
    for (const rule of methodRules) {
      if (rule.criterion === reading.id && rule.direction === reading.direction) for (const change of rule.changes) allowed.add(change);
    }
  }
  return allowed;
}

/** True if every change id of the request is allowed by the file for its method and readings. */
export function changesAllowed(request: Pick<CoachExplanationRequest, 'parameters' | 'criteria' | 'intensities' | 'change_ids'>): boolean {
  const allowed = allowedChanges(request);
  return request.change_ids.every((change: DialinChange) => allowed.has(change));
}
