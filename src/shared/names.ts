/** No I, L, O or U, so a code is hard to misread. 32 symbols x 8 = 40 bits. */
export const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Accepts what people type or paste: lower case, spaces, dashes. Returns null if it cannot be a code. */
export function normaliseCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s-]/g, "");
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

/** Returns the cleaned nickname, or null if it is not allowed (SPEC.md 6.4). */
export function normaliseNickname(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  const name = value.normalize("NFC").trim();
  const length = [...name].length;
  if (length < 2 || length > 16) return null;
  if (!/^[\p{L}\p{M}\p{Nd} _-]+$/u.test(name)) return null;
  // Some "letters" are invisible, for example the Hangul filler U+3164.
  if (/\p{Default_Ignorable_Code_Point}/u.test(name)) return null;
  // At least one real letter or digit, so a name is never only marks or dashes.
  return /[\p{L}\p{Nd}]/u.test(name) ? name : null;
}

export function sameNickname(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
