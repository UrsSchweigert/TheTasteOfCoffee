// The GS1 check digit of a scanned bag's barcode (M11-T26; ADR 0088 addendum 3).
// The digits come from a photo of the barcode and are never typed. The contract's
// `Ean` is 8 to 14 digits: EAN-8, UPC-A (12), EAN-13 and a 14-digit GTIN. The
// check digit is the last one; the weights 3 and 1 alternate from the right,
// starting with 3 for the digit next to the check digit.

/**
 * The code in its stored form, or undefined if it is not 8 to 14 digits, is of
 * a length GS1 does not define (9, 10, 11) or has a wrong check digit. A 12
 * digit code (UPC-A) is stored as 13 digits with a leading 0, as the app's
 * `Barcode` is; every other length is stored as it is.
 */
export function checkedEan(value: string): string | undefined {
  if (!/^[0-9]{8,14}$/.test(value)) return undefined;
  if (value.length !== 8 && value.length < 12) return undefined;
  const digits = Array.from(value, Number);
  const check = digits.pop();
  if (check === undefined) return undefined;
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const fromRight = digits.length - index; // 1 for the digit next to the check digit
    sum += (digits[index] ?? 0) * (fromRight % 2 === 1 ? 3 : 1);
  }
  if ((10 - (sum % 10)) % 10 !== check) return undefined;
  return value.length === 12 ? `0${value}` : value;
}

/** True for a code that `checkedEan` accepts. */
export function isCheckedEan(value: string): boolean {
  return checkedEan(value) !== undefined;
}
