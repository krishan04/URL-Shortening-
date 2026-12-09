import { describe, it, expect } from "vitest";
import {
  ACTOR_ID_HEADER,
  GATEWAY_SECRET_HEADER,
  assertOwner,
  buildForwardedActorHeaders,
  generateOpaqueToken,
  hashPassword,
  readTrustedActor,
  sha256Base64Url,
  signBearerToken,
  stripUntrustedActorHeaders,
  verifyBearerToken,
  verifyPassword,
} from "./auth.js";
import { createInMemoryAuthCache } from "./auth-cache.js";

describe("shared auth (Web Crypto HS256 & PBKDF2)", () => {
  const secret = "super-secret-signing-key-for-tests";

  it("signs and verifies a valid bearer token", async () => {
    const fixedNow = 1_700_000_000_000;
    const token = await signBearerToken(
      { sub: "user-42", jti: "jti-1", ver: 2, username: "alice", expiresInSeconds: 3600 },
      secret,
      () => fixedNow
    );

    const actor = await verifyBearerToken(`Bearer ${token}`, secret, () => fixedNow + 10_000);
    expect(actor).toEqual({
      ownerId: "user-42",
      jti: "jti-1",
      tokenVersion: 2,
      username: "alice",
    });
  });

  it("rejects revoked tokens via isRevoked hook", async () => {
    const fixedNow = 1_700_000_000_000;
    const cache = createInMemoryAuthCache(() => fixedNow);
    const token = await signBearerToken(
      { sub: "user-42", jti: "jti-revoked", expiresInSeconds: 3600 },
      secret,
      () => fixedNow
    );

    await cache.revokeJti("jti-revoked", 600);
    await expect(
      verifyBearerToken(`Bearer ${token}`, secret, () => fixedNow, {
        isRevoked: (jti) => cache.isJtiRevoked(jti),
      })
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("rejects missing or malformed authorization headers", async () => {
    await expect(verifyBearerToken(undefined, secret)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
    await expect(verifyBearerToken("Basic abc", secret)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
    await expect(verifyBearerToken("Bearer not.a.jwt.here", secret)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("rejects tampered tokens and expired tokens", async () => {
    const fixedNow = 1_700_000_000_000;
    const token = await signBearerToken(
      { sub: "user-42", expiresInSeconds: 60 },
      secret,
      () => fixedNow
    );

    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.invalid_sig`;
    await expect(
      verifyBearerToken(`Bearer ${tampered}`, secret, () => fixedNow)
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });

    await expect(
      verifyBearerToken(`Bearer ${token}`, secret, () => fixedNow + 60_000)
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      status: 401,
    });
  });

  it("hashes and verifies passwords with PBKDF2-SHA256", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash.startsWith("pbkdf2_sha256$100000$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery-staple", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
    expect(await verifyPassword("anything", "malformed-hash")).toBe(false);
  });

  it("generates opaque tokens and single-use OAuth state/code cache entries", async () => {
    let nowMs = 1_700_000_000_000;
    const cache = createInMemoryAuthCache(() => nowMs);
    const verifier = generateOpaqueToken(32);
    const challenge = await sha256Base64Url(verifier);
    expect(challenge.length).toBeGreaterThan(30);

    await cache.setOAuthState("state-1", {
      provider: "google",
      codeVerifier: verifier,
      nonce: "nonce-1",
      redirectTo: "/",
    });

    const consumed = await cache.consumeOAuthState("state-1");
    expect(consumed?.codeVerifier).toBe(verifier);
    expect(await cache.consumeOAuthState("state-1")).toBeNull();

    const rate1 = await cache.incrementRateLimit("login", "alice", 60);
    const rate2 = await cache.incrementRateLimit("login", "alice", 60);
    expect(rate1).toBe(1);
    expect(rate2).toBe(2);

    nowMs += 61_000;
    expect(await cache.incrementRateLimit("login", "alice", 60)).toBe(1);
  });

  it("enforces owner match with 403 Forbidden", () => {
    expect(() => assertOwner("user-1", "user-1")).not.toThrow();
    expect(() => assertOwner("user-1", "user-2")).toThrowError(/permission/i);
    expect(() => assertOwner(null, "user-1")).toThrowError(/permission/i);
  });

  it("propagates trusted actor headers and rejects spoofed x-actor-id without gateway secret", () => {
    const spoofed = new Headers({
      [ACTOR_ID_HEADER]: "victim-user",
      [GATEWAY_SECRET_HEADER]: "wrong-secret",
    });
    expect(() => readTrustedActor(spoofed, "gw-secret")).toThrowError(/authentication/i);

    const stripped = stripUntrustedActorHeaders(spoofed);
    expect(stripped.get(ACTOR_ID_HEADER)).toBeNull();
    expect(stripped.get(GATEWAY_SECRET_HEADER)).toBeNull();

    const forwarded = buildForwardedActorHeaders(
      spoofed,
      { ownerId: "real-user", username: "alice" },
      "gw-secret"
    );
    expect(readTrustedActor(forwarded, "gw-secret")).toEqual({
      ownerId: "real-user",
      username: "alice",
    });
  });
});
