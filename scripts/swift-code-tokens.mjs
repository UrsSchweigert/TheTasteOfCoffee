// The code of a Swift source with its comments left out (M19-T50), to prove that a comment sweep changed no code.
// Comments (`//`, `///`, `/* */` with nesting) become whitespace; string literals (plain, multi-line, raw with `#`,
// with `\(...)` interpolations) are kept untouched; whitespace is reduced to one space, or one newline when the run
// holds a newline (a newline ends a Swift statement, so it is code). Everything else is split into word, number and
// single-character tokens, so `a b` and `ab` differ.

/** The tokens of a Swift source as strings; a string literal is one token, a whitespace run is ' ' or '\n'. */
export function swiftCodeTokens(text) {
  const tokens = [];
  let i = 0;
  let space = '';
  const flush = () => {
    if (space) tokens.push(space);
    space = '';
  };
  const setSpace = (newline) => {
    space = newline || space === '\n' ? '\n' : ' ';
  };
  const n = text.length;

  /** The end index (exclusive) of the string literal that starts at `start`, interpolations included. */
  const stringEnd = (start) => {
    let j = start;
    let hashes = 0;
    while (text[j] === '#') {
      hashes += 1;
      j += 1;
    }
    const multi = text.startsWith('"""', j);
    j += multi ? 3 : 1;
    const close = `${multi ? '"""' : '"'}${'#'.repeat(hashes)}`;
    const interp = `\\${'#'.repeat(hashes)}(`;
    while (j < n) {
      if (text.startsWith(close, j)) return j + close.length;
      if (text.startsWith(interp, j)) {
        j = interpolationEnd(j + interp.length);
        continue;
      }
      if (text[j] === '\\') {
        j += 2;
        continue;
      }
      if (!multi && text[j] === '\n') return j; // unterminated: stop at the line end, the compiler would refuse it anyway
      j += 1;
    }
    return j;
  };

  /** The index after the `)` that closes an interpolation whose code starts at `start`. */
  const interpolationEnd = (start) => {
    let depth = 1;
    let j = start;
    while (j < n && depth > 0) {
      const c = text[j];
      if (c === '"' || (c === '#' && /^#+"/.test(text.slice(j, j + 8)))) j = stringEnd(j);
      else {
        if (c === '(') depth += 1;
        else if (c === ')') depth -= 1;
        j += 1;
      }
    }
    return j;
  };

  while (i < n) {
    const c = text[i];
    if (c === '\n') {
      setSpace(true);
      i += 1;
    } else if (/\s/.test(c)) {
      setSpace(false);
      i += 1;
    } else if (text.startsWith('//', i)) {
      while (i < n && text[i] !== '\n') i += 1;
      setSpace(false);
    } else if (text.startsWith('/*', i)) {
      let depth = 0;
      let newline = false;
      do {
        if (text.startsWith('/*', i)) {
          depth += 1;
          i += 2;
        } else if (text.startsWith('*/', i)) {
          depth -= 1;
          i += 2;
        } else {
          if (text[i] === '\n') newline = true;
          i += 1;
        }
      } while (depth > 0 && i < n);
      setSpace(newline);
    } else if (c === '"' || (c === '#' && /^#+"/.test(text.slice(i, i + 8)))) {
      flush();
      const end = stringEnd(i);
      tokens.push(text.slice(i, end));
      i = end;
    } else {
      flush();
      const word = /^[A-Za-z0-9_$@]+/.exec(text.slice(i, i + 200));
      const len = word ? word[0].length : 1;
      tokens.push(text.slice(i, i + len));
      i += len;
    }
  }
  flush();
  // A comment at the very start or end of the file leaves a lone whitespace token; trim both ends.
  while (tokens.length > 0 && /^\s+$/.test(tokens[0])) tokens.shift();
  while (tokens.length > 0 && /^\s+$/.test(tokens[tokens.length - 1])) tokens.pop();
  return tokens;
}
