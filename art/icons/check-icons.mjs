// Checks for the exported icon SVGs (M14-T43): the rules of docs/design/icon-system.md section 2.
// `checkSvg(text)` returns a list of problems (empty when the file is fine).

export function checkSvg(text) {
  const problems = [];
  if (!/<svg\b[^>]*\bviewBox="0 0 24 24"/.test(text)) problems.push('viewBox is not "0 0 24 24"');
  if (/<image\b/i.test(text)) problems.push('contains <image>');
  if (/<text\b/i.test(text)) problems.push('contains <text>');
  if (/<(linear|radial)Gradient\b/i.test(text) || /url\(#/.test(text)) problems.push('contains a gradient or paint server');
  if (/\bopacity\s*[=:]/i.test(text) || /fill-opacity|stroke-opacity/i.test(text)) problems.push('contains opacity');
  if (/\bstroke(-width)?\s*=/.test(text) || /stroke\s*:/.test(text)) problems.push('contains a stroke (strokes must be outlined to fills)');
  const colours = new Set();
  for (const m of text.matchAll(/\b(?:fill|stop-color|color)\s*[=:]\s*"?([^";\s>]+)/gi)) {
    const v = m[1].toLowerCase();
    if (v === 'none') continue;
    colours.add(v === 'black' ? '#000' : v === '#000000' ? '#000' : v);
  }
  if (colours.size > 1) problems.push(`more than one colour: ${[...colours].join(', ')}`);
  if (colours.size === 1 && ![...colours][0].startsWith('#000')) problems.push(`the colour is not black: ${[...colours][0]}`);
  return problems;
}
