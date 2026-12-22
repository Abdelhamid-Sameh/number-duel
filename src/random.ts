import type { RandomInt } from "./shared/rules";

/** Unbiased, unpredictable whole number from 0 up to (not including) max. Works in browser and Worker. */
export const secureRandomInt: RandomInt = (max) => {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer);
  while (buffer[0]! >= limit); // throw away the few values that would make small results more likely
  return buffer[0]! % max;
};
