import { describe, it, expect } from "vitest";
import {
  parseCreateUrlRequest,
  parseCustomCode,
  parseShortCodeParam,
  parseUpdateExpirationRequest,
  validateExpirationUpdatePolicy,
  validateExpiresAtPolicy,
} from "./validation.js";

describe("shared validation", () => {
  it("accepts http/https URLs and rejects javascript/ftp", () => {
    expect(parseCreateUrlRequest({ longUrl: "https://example.com/a" }).success).toBe(true);
    expect(
      parseCreateUrlRequest({ longUrl: "https://example.com/a", customCode: "my-launch_26" })
        .success
    ).toBe(true);
    expect(parseCreateUrlRequest({ longUrl: "https://example.com/a", customCode: "" }).success).toBe(
      true
    );
    expect(parseCreateUrlRequest({ longUrl: "ftp://example.com" }).success).toBe(false);
    expect(parseCreateUrlRequest({ longUrl: "javascript:alert(1)" }).success).toBe(false);
  });

  it("enforces strict future timestamp policy with injectable clock", () => {
    const fixedNow = Date.parse("2026-06-01T12:00:00.000Z");
    expect(validateExpiresAtPolicy("2026-06-01T12:00:00.001Z", () => fixedNow)).toBeNull();
    expect(validateExpiresAtPolicy("2026-06-01T12:00:00.000Z", () => fixedNow)).toMatch(/future/);
    expect(validateExpirationUpdatePolicy(null, () => fixedNow)).toBeNull();
  });

  it("validates shortCode, customCode, and strict expiration update body", () => {
    expect(parseShortCodeParam("q0U").success).toBe(true);
    expect(parseShortCodeParam("my-launch_1").success).toBe(true);
    expect(parseShortCodeParam("-bad").success).toBe(false);
    expect(parseShortCodeParam("bad!").success).toBe(false);

    expect(parseCustomCode("docs-v2").success).toBe(true);
    expect(parseCustomCode("ab").success).toBe(false);
    expect(parseCustomCode("health").success).toBe(false);
    expect(parseCustomCode("API").success).toBe(false);
    expect(parseCustomCode("-leading").success).toBe(false);

    expect(parseUpdateExpirationRequest({ expiresAt: null }).success).toBe(true);
    expect(parseUpdateExpirationRequest({ expiresAt: null, extra: 1 }).success).toBe(false);
  });
});
