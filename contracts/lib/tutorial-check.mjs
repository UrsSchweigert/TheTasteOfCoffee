// The shared checker of one tutorial step text (ADR 0092 point 4, task M10-T11).
// A pure module: no imports, no file or network access, so the lint of the shipped texts, the backend
// (M10-T13) and the admin page (M10-T20) run the same code. It gets the rules
// (contracts/reference/tutorial-rules.v1.json) and, for the number check, the typical ranges of
// contracts/reference/recipes.v1.json as arguments; it holds no limit and no word list of its own.
// A refused text returns reason ids (the `reasons` list of the rules file) and a plain message for
// a person to read; the text itself is never put in a message by the server's audit (ADR 0048).

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LEFT = '(?<![\\p{L}\\p{N}_])';
const RIGHT = '(?![\\p{L}\\p{N}_])';

/** One alternation of whole words (own bounds both sides) and prefix words (left bound only). */
function termGroup(group) {
  const parts = [
    ...group.whole.map((w) => `${LEFT}${escapeRegex(w)}${RIGHT}`),
    ...group.prefix.map((w) => `${LEFT}${escapeRegex(w)}`),
  ];
  return parts.length === 0 ? null : `(?:${parts.join('|')})`;
}

const inRanges = (code, ranges) => ranges.some(([from, to]) => code >= from && code <= to);
const toNumber = (n) => Number(n.replace(',', '.'));

/** Turns the rules file into what the checks use. Throws nothing; a broken file shows in the tests. */
export function compileRules(rules) {
  const safety = {};
  const negated = {};
  for (const lang of Object.keys(rules.safety.words)) {
    safety[lang] = new RegExp(termGroup(rules.safety.words[lang]), 'iu');
    const n = rules.safety.negated[lang];
    const alternatives = [];
    const before = termGroup(n.before);
    const after = termGroup(n.after);
    if (before && after) alternatives.push(`${before}\\p{L}* ${after}`);
    const phrases = termGroup(n.phrases);
    if (phrases) alternatives.push(phrases);
    negated[lang] = new RegExp(alternatives.join('|'), 'iu');
  }
  const unitNames = Object.keys(rules.numbers.units).map(escapeRegex).join('|');
  const joiners = rules.numbers.joiners.map(escapeRegex).join('|');
  const num = '(\\d+(?:[.,]\\d+)?)';
  const range = new RegExp(`${num} (?:${joiners}) ${num} (${unitNames})(?![\\p{L}])`, 'gu');
  const words = (list) => new RegExp(`(?<![\\p{L}])(?:${list.map(escapeRegex).join('|')})`, 'iu');
  const gramWords = Object.fromEntries(Object.entries(rules.numbers.gram_words).map(([field, list]) => [field, words(list)]));
  return { rules, safety, negated, range, gramWords };
}

/** Which recipe field a gram range measures, from the words after it: coffee (dose_g), water or cup (water_g), or null. */
export function gramField(after, compiled) {
  const hits = Object.entries(compiled.gramWords)
    .map(([field, re]) => [field, after.search(re)])
    .filter(([, at]) => at !== -1)
    .sort((a, b) => a[1] - b[1]);
  return hits.length === 0 ? null : hits[0][0];
}

/** The ranges written in a text as { from, to, unit, after }, and the text with them cut out. */
export function rangesIn(text, compiled) {
  const window = compiled.rules.numbers.gram_window;
  const ranges = [...text.matchAll(compiled.range)].map((m) => ({
    from: toNumber(m[1]), to: toNumber(m[2]), unit: m[3], after: text.slice(m.index + m[0].length, m.index + m[0].length + window),
  }));
  return { ranges, rest: text.replace(compiled.range, '') };
}

/** Numbers written in a text; a decimal comma counts as a point. */
export const numbersIn = (text) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(toNumber);

/** The ranges of a text in a form that is the same in both languages: [from, to, canonical unit]. */
export const canonicalRanges = (text, compiled) => rangesIn(text, compiled).ranges.map((r) => [r.from, r.to, compiled.rules.numbers.units[r.unit].canonical]);

/** Problems of the numbers, as { reason, message }. `typical` is recipes.typical_ranges[method]. */
export function numberChecks(text, method, typical, compiled) {
  const out = [];
  const { ranges, rest } = rangesIn(text, compiled);
  for (const r of ranges) {
    const unit = compiled.rules.numbers.units[r.unit];
    const from = r.from * unit.factor;
    const to = r.to * unit.factor;
    let fields = unit.fields;
    if (r.unit === 'g') {
      const field = gramField(r.after, compiled);
      if (!field) { out.push({ reason: 'number_unit_unclear', message: `the range ${r.from} to ${r.to} g does not say whether it is coffee or water` }); continue; }
      fields = [field];
    }
    const fits = fields.some((field) => {
      const range = typical?.[field];
      return range && range.p10 <= from && from < to && to <= range.p90;
    });
    if (!fits) out.push({ reason: 'number_range', message: `the range ${r.from} to ${r.to} ${r.unit} is not inside the 10th to 90th percentile of the reference recipes for ${method} (${fields.join(' or ')})` });
  }
  for (const n of rest.match(/\d+(?:[.,]\d+)?/g) ?? []) out.push({ reason: 'number_shape', message: `the number ${n} is not part of a range of the form "<a> to <b> <unit>"` });
  return out;
}

/** Number words are refused (write a digit range), except the allow-listed phrases. */
export function numberWordChecks(text, lang, compiled) {
  let rest = text;
  for (const phrase of compiled.rules.numbers.number_word_allow_list) rest = rest.split(phrase).join(' ');
  const out = [];
  for (const word of compiled.rules.numbers.number_words[lang] ?? []) {
    if (new RegExp(`(?<![\\p{L}])${escapeRegex(word)}(?![\\p{L}])`, 'iu').test(rest)) {
      out.push({ reason: 'number_word', message: `the number word "${word}" is not allowed; write a range with digits, or use the allow-list` });
    }
  }
  return out;
}

/**
 * The form of a text, before anything else is read: one line, trimmed, NFC, single spaces, no control
 * or bidirectional character, no link or address, 1 to max_length code points.
 */
export function formChecks(text, compiled) {
  const { rules } = compiled;
  if (typeof text !== 'string' || text.trim() === '') return [{ reason: 'empty', message: 'the text is empty' }];
  const out = [];
  const points = [...text];
  if (points.length > rules.max_length) out.push({ reason: 'too_long', message: `the text has ${points.length} characters, the limit is ${rules.max_length}` });
  if (text !== text.normalize('NFC')) out.push({ reason: 'not_nfc', message: 'the text is not in Unicode normal form NFC' });
  const codes = points.map((c) => c.codePointAt(0));
  if (codes.some((c) => inRanges(c, rules.form.line_break))) out.push({ reason: 'line_break', message: 'the text has a line break; it is one line' });
  if (codes.some((c) => !inRanges(c, rules.form.line_break) && inRanges(c, rules.form.control))) out.push({ reason: 'control_character', message: 'the text has a control character' });
  if (codes.some((c) => inRanges(c, rules.form.bidi))) out.push({ reason: 'bidi_control', message: 'the text has a bidirectional control character' });
  if (text !== text.trim()) out.push({ reason: 'not_trimmed', message: 'the text starts or ends with white space' });
  if (/ {2,}/.test(text)) out.push({ reason: 'stray_space', message: 'the text has two spaces in a row' });
  const lower = text.toLowerCase();
  for (const pattern of rules.forbidden_patterns) {
    if (lower.includes(pattern)) out.push({ reason: 'forbidden_pattern', message: `the text has "${pattern}"; links, addresses and markup are not allowed` });
  }
  return out;
}

/**
 * All checks of one text. `context` is { lang, method, safety }; `typical` is
 * recipes.typical_ranges[method] (undefined for a method without numbers). Returns
 * [{ reason, message }]; empty means the text passes. An empty or malformed text returns only `empty`.
 */
export function checkTutorialText(text, context, compiled, typical) {
  const form = formChecks(text, compiled);
  if (form.some((p) => p.reason === 'empty')) return form;
  const out = [...form, ...numberChecks(text, context.method, typical, compiled), ...numberWordChecks(text, context.lang, compiled)];
  if (context.safety === true) {
    if (compiled.negated[context.lang].test(text)) out.push({ reason: 'safety_negated', message: `flagged as a safety step, but the ${context.lang} text says there is no hazard` });
    if (!compiled.safety[context.lang].test(text)) out.push({ reason: 'safety_word_missing', message: `flagged as a safety step, but the ${context.lang} text has no hot, steam, flame, heat or pressure word` });
  }
  return out;
}

/** The reason ids of a check, without repeats and in the order of the rules file. */
export const reasonIds = (problems, compiled) => compiled.rules.reasons.filter((id) => problems.some((p) => p.reason === id));

/**
 * One step, both languages: each text by checkTutorialText, and the ranges must be the same in both.
 * Returns { en: [...], de: [...], pair: [...] } of { reason, message }.
 */
export function checkStepTexts(texts, context, compiled, typical) {
  const result = {};
  for (const lang of Object.keys(compiled.safety)) result[lang] = checkTutorialText(texts[lang], { ...context, lang }, compiled, typical);
  const [a, b] = Object.keys(compiled.safety);
  result.pair = [];
  if (typeof texts[a] === 'string' && typeof texts[b] === 'string' && JSON.stringify(canonicalRanges(texts[a], compiled)) !== JSON.stringify(canonicalRanges(texts[b], compiled))) {
    result.pair.push({ reason: 'ranges_differ', message: `the ranges in the ${a} and ${b} texts differ` });
  }
  return result;
}
