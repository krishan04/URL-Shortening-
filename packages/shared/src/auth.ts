import { ForbiddenError, UnauthorizedError } from "./errors.js";
import type { ActorContext } from "./types.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH_BITS = 256;
const PASSWORD_HASH_PREFIX = "pbkdf2_sha256";

export const ACTOR_ID_HEADER = "x-actor-id";
export const ACTOR_USERNAME_HEADER = "x-actor-username";
export const ACTOR_EMAIL_HEADER = "x-actor-email";
export const GATEWAY_SECRET_HEADER = "x-gateway-secret";

export interface JwtClaims {
  sub: string;
  jti?: string;
  ver?: number;
  username?: string;
  email?: string;
  iat?: number;
  exp?: number;
  [key: string]: unknown;
}

export interface VerifyBearerTokenOptions {
  isRevoked?: (jti: string) => Promise<boolean>;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBase64Url(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(paddingLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function importHmacKey(secret: string, usages: ("sign" | "verify")[]): Promise<CryptoKey> {
  if (!secret || secret.trim().length === 0) {
    throw new Error("AUTH_SECRET must be non-empty");
  }
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages
  );
}

/**
 * Generates a cryptographically random URL-safe opaque token.
 */
export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return encodeBase64Url(bytes);
}

/**
 * Computes a Base64URL SHA-256 digest (used for PKCE S256 challenges and refresh token hashes).
 */
export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return encodeBase64Url(new Uint8Array(digest));
}

/**
 * Hashes a user password using Web Crypto PBKDF2-SHA256 with a 16-byte random salt.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    PBKDF2_HASH_BITS
  );

  return `${PASSWORD_HASH_PREFIX}$${PBKDF2_ITERATIONS}$${encodeBase64Url(salt)}$${encodeBase64Url(new Uint8Array(derived))}`;
}

/**
 * Verifies a plaintext password against a stored PBKDF2-SHA256 hash in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== PASSWORD_HASH_PREFIX) {
    return false;
  }

  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
    return false;
  }

  let salt: Uint8Array;
  let expectedBytes: Uint8Array;
  try {
    salt = decodeBase64Url(parts[2]!);
    expectedBytes = decodeBase64Url(parts[3]!);
  } catch {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    expectedBytes.byteLength * 8
  );

  return timingSafeEqual(new Uint8Array(derived), expectedBytes);
}

/**
 * Signs an HS256 JWT containing `sub` (`ownerId`) and optional claims (`jti`, `ver`, `exp`, etc.).
 * Works identically in Cloudflare Workers and Node.js via Web Crypto.
 */
export async function signBearerToken(
  options: {
    sub: string;
    expiresInSeconds?: number;
    jti?: string;
    ver?: number;
    username?: string;
    email?: string;
  },
  secret: string,
  now: () => number = Date.now
): Promise<string> {
  if (!options.sub || options.sub.trim().length === 0) {
    throw new Error("Token subject (sub) must be non-empty");
  }

  const iat = Math.floor(now() / 1000);
  const payload: JwtClaims = {
    sub: options.sub,
    iat,
    ...(options.jti !== undefined ? { jti: options.jti } : {}),
    ...(options.ver !== undefined ? { ver: options.ver } : {}),
    ...(options.username !== undefined ? { username: options.username } : {}),
    ...(options.email !== undefined ? { email: options.email } : {}),
    ...(options.expiresInSeconds !== undefined ? { exp: iat + options.expiresInSeconds } : {}),
  };

  const headerSegment = encodeBase64Url(
    textEncoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  );
  const payloadSegment = encodeBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerSegment}.${payloadSegment}`;

  const key = await importHmacKey(secret, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(signingInput));
  const signatureSegment = encodeBase64Url(new Uint8Array(signature));

  return `${signingInput}.${signatureSegment}`;
}

/**
 * Verifies an `Authorization: Bearer <jwt>` header using HMAC-SHA256.
 * Throws `401 Unauthorized` if missing, malformed, tampered, expired, or revoked.
 */
export async function verifyBearerToken(
  authHeader: string | undefined | null,
  secret: string,
  now: () => number = Date.now,
  options: VerifyBearerTokenOptions = {}
): Promise<ActorContext> {
  if (!authHeader) {
    throw UnauthorizedError("Authentication required");
  }

  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match) {
    throw UnauthorizedError("Invalid authorization header");
  }

  const parts = match[1]!.split(".");
  if (parts.length !== 3) {
    throw UnauthorizedError("Invalid token format");
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts as [string, string, string];

  let header: { alg?: string; typ?: string };
  let payload: JwtClaims;
  let signatureBytes: Uint8Array;
  try {
    header = JSON.parse(textDecoder.decode(decodeBase64Url(headerSegment))) as {
      alg?: string;
      typ?: string;
    };
    payload = JSON.parse(textDecoder.decode(decodeBase64Url(payloadSegment))) as JwtClaims;
    signatureBytes = decodeBase64Url(signatureSegment);
  } catch {
    throw UnauthorizedError("Malformed token");
  }

  if (header.alg !== "HS256") {
    throw UnauthorizedError("Unsupported token algorithm");
  }

  const key = await importHmacKey(secret, ["verify"]);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    toArrayBuffer(signatureBytes),
    textEncoder.encode(`${headerSegment}.${payloadSegment}`)
  );

  if (!valid) {
    throw UnauthorizedError("Invalid token signature");
  }

  if (typeof payload.exp === "number" && payload.exp * 1000 <= now()) {
    throw UnauthorizedError("Token expired");
  }

  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    throw UnauthorizedError("Token missing subject");
  }

  if (typeof payload.jti === "string" && options.isRevoked) {
    const revoked = await options.isRevoked(payload.jti);
    if (revoked) {
      throw UnauthorizedError("Token revoked");
    }
  }

  return {
    ownerId: payload.sub,
    ...(typeof payload.jti === "string" ? { jti: payload.jti } : {}),
    ...(typeof payload.ver === "number" ? { tokenVersion: payload.ver } : {}),
    ...(typeof payload.username === "string" ? { username: payload.username } : {}),
    ...(typeof payload.email === "string" ? { email: payload.email } : {}),
  };
}

/**
 * Verifies an internal gateway request forwarded by `auth-service` and extracts the trusted actor.
 * Rejects missing/mismatched `x-gateway-secret` so spoofed `x-actor-id` headers are never trusted.
 */
export function readTrustedActor(
  headers: Headers,
  expectedGatewaySecret: string
): ActorContext {
  if (!expectedGatewaySecret || expectedGatewaySecret.trim().length === 0) {
    throw UnauthorizedError("Gateway authentication is not configured");
  }

  const providedSecret = headers.get(GATEWAY_SECRET_HEADER) ?? "";
  if (
    !timingSafeEqual(
      textEncoder.encode(providedSecret),
      textEncoder.encode(expectedGatewaySecret)
    )
  ) {
    throw UnauthorizedError("Authentication required");
  }

  const ownerId = headers.get(ACTOR_ID_HEADER)?.trim() ?? "";
  if (!ownerId) {
    throw UnauthorizedError("Authentication required");
  }

  const username = headers.get(ACTOR_USERNAME_HEADER)?.trim();
  const email = headers.get(ACTOR_EMAIL_HEADER)?.trim();

  return {
    ownerId,
    ...(username ? { username } : {}),
    ...(email ? { email } : {}),
  };
}

/**
 * Strips any client-supplied internal actor/gateway headers and attaches verified actor identity.
 */
export function buildForwardedActorHeaders(
  sourceHeaders: Headers,
  actor: ActorContext,
  gatewaySecret: string
): Headers {
  const headers = new Headers(sourceHeaders);
  headers.delete(ACTOR_ID_HEADER);
  headers.delete(ACTOR_USERNAME_HEADER);
  headers.delete(ACTOR_EMAIL_HEADER);
  headers.delete(GATEWAY_SECRET_HEADER);

  headers.set(ACTOR_ID_HEADER, actor.ownerId);
  headers.set(GATEWAY_SECRET_HEADER, gatewaySecret);
  if (actor.username) {
    headers.set(ACTOR_USERNAME_HEADER, actor.username);
  }
  if (actor.email) {
    headers.set(ACTOR_EMAIL_HEADER, actor.email);
  }
  return headers;
}

/**
 * Strips untrusted internal actor/gateway headers before forwarding a public request.
 */
export function stripUntrustedActorHeaders(sourceHeaders: Headers): Headers {
  const headers = new Headers(sourceHeaders);
  headers.delete(ACTOR_ID_HEADER);
  headers.delete(ACTOR_USERNAME_HEADER);
  headers.delete(ACTOR_EMAIL_HEADER);
  headers.delete(GATEWAY_SECRET_HEADER);
  return headers;
}

/**
 * Enforces ownership on protected URL lifecycle and analytics operations.
 */
export function assertOwner(recordOwnerId: string | null, actorOwnerId: string): void {
  if (recordOwnerId === null || recordOwnerId !== actorOwnerId) {
    throw ForbiddenError("You do not have permission to modify this short URL");
  }
}
