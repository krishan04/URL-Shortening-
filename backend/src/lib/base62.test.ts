import { describe, it, expect } from "vitest";
import { encodeBase62, decodeBase62, isBase62 } from "../lib/base62.js";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

describe("encodeBase62", () => {
  it("encodes zero as the first alphabet character", () => {
    expect(encodeBase62(0n)).toBe("0");
  });

  it("encodes the largest single-digit value (61) as the last alphabet char", () => {
    expect(encodeBase62(61n)).toBe("Z");
  });

  it("encodes 62 as '10' (the first two-character value)", () => {
    expect(encodeBase62(62n)).toBe("10");
  });

  it("encodes 63 as '11'", () => {
    expect(encodeBase62(63n)).toBe("11");
  });

  it("encodes a large BigInt without converting to Number", () => {
    const value = 10n ** 30n;
    const encoded = encodeBase62(value);
    expect(encoded).toBe("kYxECrApQZVJq8bCw");
    expect(decodeBase62(encoded)).toBe(value);
  });

  it("encodes the maximum unsigned 64-bit integer", () => {
    const value = 2n ** 64n - 1n;
    const encoded = encodeBase62(value);
    expect(decodeBase62(encoded)).toBe(value);
  });

  it("is deterministic", () => {
    const value = 1234567890123456789n;
    expect(encodeBase62(value)).toBe(encodeBase62(value));
  });

  it("has no fixed-length padding", () => {
    expect(encodeBase62(0n)).toHaveLength(1);
    expect(encodeBase62(61n)).toHaveLength(1);
    expect(encodeBase62(62n)).toHaveLength(2);
  });

  it("rejects negative input", () => {
    expect(() => encodeBase62(-1n)).toThrow(RangeError);
    expect(() => encodeBase62(-100n)).toThrow(RangeError);
  });

  it("covers the full alphabet", () => {
    for (let i = 0; i < ALPHABET.length; i++) {
      expect(encodeBase62(BigInt(i))).toBe(ALPHABET[i]);
    }
  });
});

describe("decodeBase62", () => {
  it("decodes zero", () => {
    expect(decodeBase62("0")).toBe(0n);
  });

  it("decodes a multi-character code", () => {
    expect(decodeBase62("10")).toBe(62n);
    expect(decodeBase62("Z")).toBe(61n);
  });

  it("round-trips arbitrary values", () => {
    const values = [0n, 1n, 61n, 62n, 63n, 123456n, 2n ** 64n - 1n, 10n ** 30n];
    for (const value of values) {
      expect(decodeBase62(encodeBase62(value))).toBe(value);
    }
  });

  it("rejects characters outside the alphabet", () => {
    expect(() => decodeBase62("!")).toThrow(RangeError);
    expect(() => decodeBase62("ab!")).toThrow(RangeError);
    expect(() => decodeBase62(" ")).toThrow(RangeError);
  });

  it("rejects empty input", () => {
    expect(() => decodeBase62("")).toThrow(TypeError);
  });
});

describe("isBase62", () => {
  it("accepts valid codes", () => {
    expect(isBase62("0")).toBe(true);
    expect(isBase62("Z")).toBe(true);
    expect(isBase62("1tQyXl4Q7gM")).toBe(true);
  });

  it("rejects invalid codes", () => {
    expect(isBase62("")).toBe(false);
    expect(isBase62("!")).toBe(false);
    expect(isBase62("a!")).toBe(false);
  });
});
