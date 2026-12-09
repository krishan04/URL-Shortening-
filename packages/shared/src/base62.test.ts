import { describe, it, expect } from "vitest";
import { encodeBase62, decodeBase62, isBase62 } from "./base62.js";

describe("shared base62", () => {
  it("round-trips values including 100000n and 64-bit max", () => {
    for (const value of [0n, 61n, 62n, 100000n, 2n ** 64n - 1n]) {
      const code = encodeBase62(value);
      expect(isBase62(code)).toBe(true);
      expect(decodeBase62(code)).toBe(value);
    }
  });

  it("rejects negative numbers and invalid strings", () => {
    expect(() => encodeBase62(-1n)).toThrow(RangeError);
    expect(() => decodeBase62("")).toThrow(TypeError);
    expect(() => decodeBase62("bad!")).toThrow(RangeError);
    expect(isBase62("bad!")).toBe(false);
  });
});
