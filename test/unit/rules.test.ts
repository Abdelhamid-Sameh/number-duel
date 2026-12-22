import { describe, expect, test } from "vitest";
import { normaliseCode, normaliseNickname } from "../../src/shared/names";
import { candidates, isValidNumber, randomNumber, score, toAsciiDigits, type Options } from "../../src/shared/rules";

const plain: Options = { digits: 4, duplicates: false };

test.each([
  ["1234", "1243", 4, 2],
  ["1123", "1111", 2, 2],
  ["1223", "2212", 3, 1],
  ["0567", "1234", 0, 0],
])("score of secret %s and guess %s", (secret, guess, correct, placed) => {
  expect(score(secret, guess)).toEqual({ correct, placed });
});

test("valid numbers", () => {
  expect(isValidNumber("0123", plain)).toBe(true);
  for (const bad of ["123", "12345", "1123", "12a4", "١٢٣٤", " 123", "", 1234, null]) {
    expect(isValidNumber(bad, plain), String(bad)).toBe(false);
  }
  expect(isValidNumber("1123", { digits: 4, duplicates: true })).toBe(true);
  expect(isValidNumber("01234", { digits: 5, duplicates: false })).toBe(true);
});

test("random numbers follow the options", () => {
  for (const digits of [4, 5] as const) {
    for (const duplicates of [true, false]) {
      for (let i = 0; i < 200; i++) {
        const value = randomNumber({ digits, duplicates }, (max) => Math.floor(Math.random() * max));
        expect(isValidNumber(value, { digits, duplicates })).toBe(true);
      }
    }
  }
});

describe("candidates", () => {
  test("counts all numbers", () => {
    expect(candidates(plain, [])).toHaveLength(10 * 9 * 8 * 7);
    expect(candidates({ digits: 5, duplicates: true }, [])).toHaveLength(100_000);
  });

  test("always keeps the real secret and reaches it", () => {
    const secret = "4071";
    const history = [];
    let guess = "0123";
    while (guess !== secret) {
      history.push({ value: guess, ...score(secret, guess) });
      const left = candidates(plain, history);
      expect(left).toContain(secret);
      guess = left[0]!;
    }
    expect(history.length).toBeLessThan(12);
  });
});

test("Arabic and Persian digits become 0-9", () => {
  expect(toAsciiDigits("٠١٢٣٤٥٦٧٨٩ ۰۹ a7")).toBe("0123456789 09 a7");
});

test("room codes", () => {
  expect(normaliseCode("abcd-ef 23")).toBe("ABCDEF23");
  for (const bad of ["ABCDEFG", "ABCDEFGHJ", "ABCDEFGI", "ABCDEFGL", "ABCDEFGO", "ABCDEFGU", "ABCDEF/."]) {
    expect(normaliseCode(bad), bad).toBeNull();
  }
});

test("nicknames", () => {
  expect(normaliseNickname("  Sara_1 ")).toBe("Sara_1");
  expect(normaliseNickname("مُحمّد ٣")).toBe("مُحمّد ٣");
  expect(normaliseNickname("e\u0301va")).toBe("\u00e9va");
  const bad = ["a", "a".repeat(17), "<b>hi</b>", "ab\u202Ecd", "ab\u200Bcd", "\u3164\u3164", "a\nb", "--", "😀😀", 5, null];
  for (const name of bad) expect(normaliseNickname(name), String(name)).toBeNull();
});
