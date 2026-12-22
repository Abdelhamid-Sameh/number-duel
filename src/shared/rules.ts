// Numbers are always strings, never integers: "0567" is a valid number.

export interface Options {
  digits: 4 | 5;
  duplicates: boolean;
}

export interface Score {
  correct: number;
  placed: number;
}

export interface ScoredGuess extends Score {
  value: string;
}

/** Returns a whole number from 0 up to, but not including, max. */
export type RandomInt = (max: number) => number;

/** "correct" counts every shared digit; "placed" is how many of those are in the right spot. */
export function score(secret: string, guess: string): Score {
  const left: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let correct = 0;
  let placed = 0;
  for (let i = 0; i < secret.length; i++) left[Number(secret[i])]!++;
  for (let i = 0; i < guess.length; i++) {
    const digit = Number(guess[i]);
    if (left[digit]! > 0) {
      left[digit]!--;
      correct++;
    }
    if (guess[i] === secret[i]) placed++;
  }
  return { correct, placed };
}

export function hasDuplicates(value: string): boolean {
  return new Set(value).size !== value.length;
}

export function isValidNumber(value: unknown, options: Options): value is string {
  return (
    typeof value === "string" &&
    value.length === options.digits &&
    /^[0-9]+$/.test(value) &&
    (options.duplicates || !hasDuplicates(value))
  );
}

export function randomNumber(options: Options, randomInt: RandomInt): string {
  const digits = [..."0123456789"];
  let value = "";
  while (value.length < options.digits) {
    const index = randomInt(digits.length);
    value += digits[index]!;
    if (!options.duplicates) digits.splice(index, 1);
  }
  return value;
}

/** Every number that agrees with all past results. This is what the computer picks from. */
export function candidates(options: Options, history: ScoredGuess[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < 10 ** options.digits; i++) {
    const value = String(i).padStart(options.digits, "0");
    if (!options.duplicates && hasDuplicates(value)) continue;
    const fits = history.every((past) => {
      const s = score(value, past.value);
      return s.correct === past.correct && s.placed === past.placed;
    });
    if (fits) result.push(value);
  }
  return result;
}

/** Converts Arabic-Indic and Persian digits to 0-9 and leaves everything else alone. */
export function toAsciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) & 15));
}
