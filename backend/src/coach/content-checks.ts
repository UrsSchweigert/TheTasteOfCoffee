// The content checks of the explanation routes (ADR 0078, addendum on the server's content checks). The answer form
// check (answer.ts) says whether the output is the fixed form; these checks say whether what the text says holds
// against the request, for the two failures the quality runs showed again and again at temperature 0.3:
//
//  - dial-in: a number in the text that is not in the request's data (the prompt's data text) and no exact
//    conversion of one ("90 °C instead of 94 °C" when only 94 was given);
//  - brew step: a number of the text that is not one of the request's numbers (or an exact conversion), or a text that
//    names another step of the method (an id or a distinctive action word, brew.ts);
//  - shop: the positions listed out of the order of the ranks, or a bag named in the text that the request does
//    not have.
//
// The rules are the same code as the quality evaluation's (numbers.ts, shop-order.ts). A failure is a drop like any
// other form drop: the same retry once, then the fixed fallback, and no charge to the month. The drop's id is a
// fixed id, never the text.
//
// Pure. Nothing here logs.
import type { CoachBrewStepRequest, CoachShopRequest } from '../generated/contract.ts';
import { checkAnswer, checkBrewAnswer, checkShopAnswer } from './answer.ts';
import type { AnswerCheck, CheckedAnswer, CheckedBrewAnswer, CheckedShopAnswer, DropRule } from './answer.ts';
import { brewNumbersInvented, strayedToAnotherStep } from './brew.ts';
import { inventedNumbers } from './numbers.ts';
import { repeatsQuestion } from './question.ts';
import { foreignBagPositions, listedInRankOrder } from './shop-order.ts';

export type DialinContentCheck = { readonly ok: true; readonly answer: CheckedAnswer } | { readonly ok: false; readonly rule: DropRule };
export type BrewContentCheck = { readonly ok: true; readonly answer: CheckedBrewAnswer } | { readonly ok: false; readonly rule: DropRule };
export type ShopContentCheck = { readonly ok: true; readonly answer: CheckedShopAnswer } | { readonly ok: false; readonly rule: DropRule };

/** The dial-in answer: the form check, then the numbers of the text against the prompt's data. `promptUser` is the user text of the prompt that was sent. */
export function checkDialinAnswer(output: { readonly text: string; readonly stopReason: string }, request: Parameters<typeof checkAnswer>[1], promptUser: string): DialinContentCheck {
  const checked: AnswerCheck = checkAnswer(output, request);
  if (!checked.ok) return checked;
  if (checked.answer.text !== undefined && inventedNumbers(checked.answer.text, promptUser).length > 0) return { ok: false, rule: 'invented_numbers' };
  return checked;
}

/** The shop answer: the form check, then the listed order, then the bags the text names. */
export function checkShopContent(output: { readonly text: string; readonly stopReason: string }, request: CoachShopRequest): ShopContentCheck {
  const checked = checkShopAnswer(output, request);
  if (!checked.ok) return checked;
  if (!listedInRankOrder(checked.answer.candidate_positions, request)) return { ok: false, rule: 'positions_out_of_order' };
  if (checked.answer.text !== undefined && foreignBagPositions(checked.answer.text, request, request.language).length > 0) return { ok: false, rule: 'bag_not_in_request' };
  return checked;
}

/** The brew step's answer: the form check, then the numbers against the request's own, then the other steps of the method (not for a question about the equipment), then (when the request has a question) the question's own words. */
export function checkBrewContent(output: { readonly text: string; readonly stopReason: string }, request: CoachBrewStepRequest, earlierQuestions: readonly string[] = []): BrewContentCheck {
  const checked = checkBrewAnswer(output, request);
  if (!checked.ok) return checked;
  if (checked.answer.text === undefined) return checked;
  if (brewNumbersInvented(checked.answer.text, request)) return { ok: false, rule: 'invented_numbers' };
  if (strayedToAnotherStep(checked.answer.text, request, earlierQuestions)) return { ok: false, rule: 'other_step' };
  const { text } = checked.answer;
  const asked = [...(request.question === undefined ? [] : [request.question]), ...earlierQuestions];
  if (asked.some((question) => repeatsQuestion(text, question))) return { ok: false, rule: 'question_echo' };
  return checked;
}
