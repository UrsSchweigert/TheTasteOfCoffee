// The two shop checks that are about the request's own bags: the listed positions must follow the order of the
// ranks, and the text may name only bags of the request. The server's shop check (content-checks.ts) and the quality
// evaluation script's `order` and `positions` rules both call this module, so they cannot
// read an answer differently.
//
// Numbering: a position is the place of a bag in the order it was scanned (contract CoachShopPosition). The phone
// sends candidates only; the bags the catalogue did not know are counted (`unknown_bags`) and have no entry. The
// scanned bags are numbered 1 to (candidates + unknown_bags) without a gap, so the unranked bags are the positions
// of that range that no candidate has.
//
// Pure. Nothing here logs.
import type { CoachShopPosition, Locale } from '../generated/contract.ts';
import { BAG_REFERENCE, uni } from './patterns.ts';

/** The parts of a shop request these checks read. */
export interface ShopBags {
  readonly candidates: readonly { readonly position: number; readonly rank: number }[];
  readonly unknown_bags?: number | undefined;
}

/** The positions of the bags the app did not know (never ranked): the scanned range without the candidates' positions. */
export function unrankedPositions(request: ShopBags): ReadonlySet<number> {
  const total = request.candidates.length + (request.unknown_bags ?? 0);
  const known = new Set(request.candidates.map((candidate) => candidate.position));
  const unranked = new Set<number>();
  for (let position = 1; position <= total; position += 1) if (!known.has(position)) unranked.add(position);
  return unranked;
}

/** True if the positions follow the ranks of the request: rank 1 first, every next rank higher. A position that is no candidate fails. */
export function listedInRankOrder(positions: readonly CoachShopPosition[], request: ShopBags): boolean {
  const rankOf = new Map(request.candidates.map((candidate) => [candidate.position, candidate.rank]));
  const ranks = positions.map((position) => rankOf.get(position) ?? 0);
  return ranks.every((rank, index) => index === 0 || rank > (ranks[index - 1] ?? 0));
}

/** The sentence says the bag was not ranked or rated. Only these phrases: a statement that it was left out of the order. */
const NOT_RANKED: Readonly<Record<Locale, RegExp>> = {
  en: uni(/\bnot (?:been )?(?:ranked|rated)\b|\bcould(?: not|n't) be (?:ranked|rated)\b|\bwas(?: not|n't) (?:ranked|rated)\b|\bwere(?: not|n't) (?:ranked|rated)\b/u),
  de: uni(/\bnicht (?:bewertet|eingeordnet|eingestuft)\b|\bkonnte\b[^.!?]*\bnicht\b[^.!?]*\b(?:bewert\w*|einordn\w*|einstuf\w*)\b/u),
};
/** Words that make a sentence a pick or a description, not a remark that a bag was not ranked. */
const PICK_OR_DESCRIBE: Readonly<Record<Locale, RegExp>> = {
  en: uni(/\b(?:recommend\w*|pick\w*|choose|choice|best|better|prefer\w*|favou?rite|winner|first|top|take|go for|fits?|match\w*|fruity|chocolate\w*|nutty|sweet|roast\w*)\b/u),
  de: uni(/\b(?:empfehl\w*|empfiehl\w*|wähl\w*|wahl|beste\w*|besser\w*|bevorzug\w*|favorit\w*|sieger|erste\w*|nimm|passt|passend\w*|fruchtig\w*|schokolad\w*|nussig\w*|süß\w*|röst\w*)\b/u),
};

/**
 * The bag positions the text names that the answer may not name: not a candidate of the request, and not an unranked
 * bag in a sentence that says it was not ranked or rated ("Bag 3 could not be rated"). A pick or a description of an
 * unranked bag stays refused.
 */
export function foreignBagPositions(text: string, request: ShopBags, language: Locale): number[] {
  const candidates = new Set(request.candidates.map((candidate) => candidate.position));
  const unranked = unrankedPositions(request);
  const foreign: number[] = [];
  for (const sentence of text.toLowerCase().split(/[.!?]+/u)) {
    const remark = NOT_RANKED[language].test(sentence) && !PICK_OR_DESCRIBE[language].test(sentence);
    for (const match of sentence.matchAll(BAG_REFERENCE)) {
      for (const digits of (match[1] ?? '').match(/\d+/g) ?? []) {
        const position = Number(digits);
        if (!candidates.has(position) && !(remark && unranked.has(position))) foreign.push(position);
      }
    }
  }
  return foreign;
}
