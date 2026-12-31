// Character classes from the MF2 ABNF, by code point.

/** `ws`: the only whitespace allowed outside text and quoted literals. */
export const isWhitespace = (code: number): boolean =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x3000;

/** `bidi`: ALM, LRM, RLM, LRI, RLI, FSI and PDI. */
export const isBidi = (code: number): boolean =>
  code === 0x061c || code === 0x200e || code === 0x200f || (code >= 0x2066 && code <= 0x2069);

const isAlpha = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;

// `name-start` above U+00A0: everything but whitespace, bidi controls,
// surrogates and noncharacters.
const isNameStartAboveLatin1 = (code: number): boolean =>
  code >= 0xa1 &&
  code <= 0x10fffd &&
  code !== 0x061c &&
  code !== 0x1680 &&
  !(code >= 0x2000 && code <= 0x200a) &&
  code !== 0x200e &&
  code !== 0x200f &&
  !(code >= 0x2028 && code <= 0x202f) &&
  code !== 0x205f &&
  !(code >= 0x2066 && code <= 0x2069) &&
  code !== 0x3000 &&
  !(code >= 0xd800 && code <= 0xdfff) &&
  !(code >= 0xfdd0 && code <= 0xfdef) &&
  (code & 0xfffe) !== 0xfffe;

/** `name-start`. */
export const isNameStart = (code: number): boolean =>
  isAlpha(code) || code === 0x2b || code === 0x5f || isNameStartAboveLatin1(code);

/** `name-char`. */
export const isNameChar = (code: number): boolean =>
  isNameStart(code) || isDigit(code) || code === 0x2d || code === 0x2e;
