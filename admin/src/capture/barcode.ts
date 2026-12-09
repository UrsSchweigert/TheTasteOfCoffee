// Barcode digits: the GS1 check digit and the stored form (ADR 0088 addendum 3). The digits only
// ever come from a decoder reading a photo; nothing here parses typed input.

/** GS1 mod-10 check over the digits; the last digit is the check digit. */
export function gs1Valid(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) sum += Number(digits[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

/**
 * The code to store and ask about, or undefined when it is not one: 8, 12, 13 or 14 digits with a
 * valid GS1 check digit. A 12 digit code (UPC-A) becomes the 13 digit form, like the server does.
 */
export function normaliseCode(raw: string): string | undefined {
  if (!/^[0-9]{8,14}$/.test(raw) || ![8, 12, 13, 14].includes(raw.length) || !gs1Valid(raw)) return undefined;
  return raw.length === 12 ? `0${raw}` : raw;
}
