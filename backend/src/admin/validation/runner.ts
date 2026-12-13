// The run of the on-demand bean validation (M4-T41; ADR 0048 point 9). Started by the operator,
// never on a schedule. It reads the unverified beans, applies the rules (rules.ts), and writes each
// finding as a proposal: an audit record with actor `rule`, process `bean_rules_validation`, mode
// `proposed`, the rule version and a reason id. It never changes a bean; the operator confirms or
// rejects a proposal at POST /admin/proposal_decisions.
//
// Two modes with one code path: a dry run reads and counts and writes nothing; the run does the same
// reads and writes the proposals. A proposal the same rule version already made for a bean (its marker
// exists) is counted as already made and not written again, so a second run changes nothing.
//
// Fail closed: a failed read stops the run with an error before the next write; a bean that cannot be
// read stops it. Proposals written before the failure stand, each complete with its marker, and a new
// run carries on without repeating them. A run looks at no more than BEANS_PER_RUN_CAP beans and says
// so (`truncated`), so one run stays inside the Lambda's time.
//
// Logs hold counts only: never a bean id, an attribute or a barcode.
import { BEAN_RULES_VERSION } from '../../audit/writer.ts';
import { AuditRecordSchema } from '../../audit/writer.ts';
import type { AuditRecord } from '../../audit/writer.ts';
import { newUlid } from '../../ids/ulid.ts';
import type { ValidationStore } from '../../repository/validation-repository.ts';
import { evaluateBean } from './rules.ts';
import type { Finding } from './rules.ts';

/** The most beans one run reads. At 100 a page this is ten queries and as many barcode reads. */
export const BEANS_PER_RUN_CAP = 1000;

export interface ValidationDependencies {
  readonly store: ValidationStore;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

export interface ValidationReport {
  /** The rule version the proposals carry. */
  readonly ruleVersion: string;
  readonly beansSeen: number;
  /** Proposals that are new: written by a run, or that a run would write. */
  readonly newProposals: number;
  /** Findings whose proposal this rule version made before. */
  readonly alreadyProposed: number;
  /** The new proposals by decision id and reason id, for the operator's count. */
  readonly byFinding: Readonly<Record<string, number>>;
  /** More unverified beans were left than one run reads. */
  readonly truncated: boolean;
  readonly dryRun: boolean;
}

function proposalOf(beanId: string, finding: Finding, at: Date): AuditRecord {
  return AuditRecordSchema.parse({
    audit_id: newUlid(at.getTime()),
    at: at.toISOString(),
    actor: 'rule',
    process_id: 'bean_rules_validation',
    subject_kind: 'bean',
    subject_id: beanId,
    mode: 'proposed',
    decision_id: finding.decision,
    reason_id: finding.reason,
    version: BEAN_RULES_VERSION,
  });
}

/** Runs the rules over the review queue. `dryRun` writes nothing. */
export async function runBeanValidation(deps: ValidationDependencies, options: { readonly dryRun: boolean }): Promise<ValidationReport> {
  const now = deps.now ?? ((): Date => new Date());
  const byFinding: Record<string, number> = {};
  let beansSeen = 0;
  let newProposals = 0;
  let alreadyProposed = 0;
  let truncated = false;
  let cursor: string | undefined;
  do {
    const page = await deps.store.unverifiedBeans(cursor);
    for (const bean of page.beans) {
      if (beansSeen >= BEANS_PER_RUN_CAP) {
        truncated = true;
        break;
      }
      beansSeen += 1;
      const owner = bean.barcode === undefined ? undefined : await deps.store.barcodeOwner(bean.barcode);
      const finding = evaluateBean(bean, { barcodeOwner: owner });
      if (finding === undefined) continue;
      if (await deps.store.hasProposal(bean.beanId, BEAN_RULES_VERSION, finding.decision, finding.reason)) {
        alreadyProposed += 1;
        continue;
      }
      if (!options.dryRun && !(await deps.store.propose(proposalOf(bean.beanId, finding, now())))) {
        // Another run wrote it between the check and the write.
        alreadyProposed += 1;
        continue;
      }
      newProposals += 1;
      const label = `${finding.decision}:${finding.reason}`;
      byFinding[label] = (byFinding[label] ?? 0) + 1;
    }
    cursor = truncated ? undefined : page.nextCursor;
    // Unseen beans remain when the cap was reached with a page still to read.
    if (!truncated && cursor !== undefined && beansSeen >= BEANS_PER_RUN_CAP) truncated = true;
  } while (cursor !== undefined && !truncated);
  return { ruleVersion: BEAN_RULES_VERSION, beansSeen, newProposals, alreadyProposed, byFinding, truncated, dryRun: options.dryRun };
}
