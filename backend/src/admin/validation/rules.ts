// The rules of the on-demand bean validation (M4-T41; ADR 0048 point 9). Pure and deterministic:
// a bean's stored ids and flags in, at most one finding out. No model, no network, no clock, and
// no list of ids of its own: whether an id is valid is asked of the published vocabulary the bean
// names (src/vocabulary/check.ts), so a new vocabulary version needs no change here.
//
// A finding is a proposal for the operator, never a change: `suggest_hide` for a bean that cannot
// be right, `suggest_verify` for a bean that passes every rule and has the strongest evidence a
// user can give (a confirmed Open Food Facts hit with a barcode, and picked attributes). A bean
// that passes without that evidence gets no finding. Raise BEAN_RULES_VERSION (src/audit/writer.ts)
// when a rule changes, so its proposals are made afresh.
//
// Order: the first rule that fires decides, most serious first.
import type { AuditDecision, AuditReason } from '../../generated/audit.ts';
import { canonicalBarcode } from '../../repository/keys.ts';
import { conformsToVocabulary } from '../../vocabulary/check.ts';

/** What the rules read of one unverified bean. Ids, flags and the barcode only: no catalogue text. */
export interface ValidationBean {
  readonly beanId: string;
  readonly vocabularyVersion: number;
  readonly barcode: string | undefined;
  /** The user confirmed the Open Food Facts hit for the barcode. */
  readonly openFoodFactsMatch: boolean;
  /** The bean holds the cached Open Food Facts product (its text is never read here). */
  readonly hasOpenFoodFacts: boolean;
  readonly pickedAttributes: Readonly<Record<string, unknown>>;
}

/** What the rules ask of the table besides the bean: who owns its barcode. */
export interface ValidationContext {
  /** The bean id the barcode pointer names, or undefined when the barcode has no pointer. */
  readonly barcodeOwner: string | undefined;
}

export interface Finding {
  readonly decision: Extract<AuditDecision, 'suggest_hide' | 'suggest_verify'>;
  readonly reason: Extract<AuditReason, 'unknown_vocabulary_id' | 'impossible_combination' | 'duplicate_barcode' | 'data_error' | 'none'>;
}

/** The rule that fires for a bean, or undefined when the bean is left alone. */
export function evaluateBean(bean: ValidationBean, context: ValidationContext): Finding | undefined {
  // 1. Ids valid: every picked id belongs to the vocabulary version the bean names.
  if (!conformsToVocabulary('BeanAttributes', bean.pickedAttributes, bean.vocabularyVersion)) return { decision: 'suggest_hide', reason: 'unknown_vocabulary_id' };

  // 2. A barcode that is not a barcode is a data fault.
  let barcode: string | undefined;
  if (bean.barcode !== undefined) {
    try {
      barcode = canonicalBarcode(bean.barcode);
    } catch {
      return { decision: 'suggest_hide', reason: 'data_error' };
    }
  }

  // 3. Attribute combinations possible. A confirmed hit, or its product, needs a barcode, and a product is only
  //    the bean's if the user confirmed the hit (the API writes the three together or not at all).
  if (bean.openFoodFactsMatch && barcode === undefined) return { decision: 'suggest_hide', reason: 'impossible_combination' };
  if (bean.hasOpenFoodFacts && (!bean.openFoodFactsMatch || barcode === undefined)) return { decision: 'suggest_hide', reason: 'impossible_combination' };

  // 4. Duplicate barcode: the pointer for this bean's barcode names another bean.
  if (barcode !== undefined && context.barcodeOwner !== undefined && context.barcodeOwner !== bean.beanId) return { decision: 'suggest_hide', reason: 'duplicate_barcode' };

  // 5. Evidence enough to suggest verifying: a confirmed hit with its product and at least one picked attribute.
  if (barcode !== undefined && bean.openFoodFactsMatch && bean.hasOpenFoodFacts && Object.values(bean.pickedAttributes).some((value) => value !== undefined)) {
    return { decision: 'suggest_verify', reason: 'none' };
  }
  return undefined;
}
