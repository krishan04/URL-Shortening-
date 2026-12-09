import { z } from "zod";

/**
 * Maximum accepted destination URL length, in characters. This is a documented
 * policy limit applied after URL parsing.
 */
export const MAX_LONG_URL_LENGTH = 2048;

/**
 * Maximum accepted short-code length, in characters. Base62 of a 64-bit
 * identifier is at most 19 characters, so 64 is generous headroom.
 */
export const MAX_SHORT_CODE_LENGTH = 64;

/**
 * Strict ISO 8601 timestamp parser.
 *
 * Requires a UTC designator ("Z") so the parsed value is unambiguous and
 * always interpretable as an absolute instant. The "must be in the future"
 * check is intentionally NOT part of this schema: it depends on a clock that
 * must be injectable for deterministic boundary tests, so it is applied by
 * the service after parsing.
 */
const ISO_8601_UTC = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
    "expiresAt must be an ISO 8601 timestamp ending in Z (UTC)"
  );

/**
 * Destination URL validator. Accepts only http: and https: schemes; rejects
 * empty strings, malformed URLs, and anything over the documented length.
 */
export const longUrlSchema = z
  .string()
  .min(1, "longUrl is required")
  .max(MAX_LONG_URL_LENGTH, `longUrl must be at most ${MAX_LONG_URL_LENGTH} characters`)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "longUrl must be a valid http or https URL" }
  );

/**
 * Optional expiration timestamp. Validates format and parseability only; the
 * "must be in the future" policy is enforced by the service with an
 * injectable clock.
 */
export const expiresAtSchema = z.optional(
  ISO_8601_UTC.refine(
    (value) => {
      const date = new Date(value);
      return !Number.isNaN(date.getTime());
    },
    { message: "expiresAt is not a valid date" }
  )
);

export const expiresAtUpdateSchema = z.union([
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, "expiresAt must be an ISO 8601 timestamp ending in Z (UTC)")
    .refine(
      (value) => {
        const date = new Date(value);
        return !Number.isNaN(date.getTime());
      },
      { message: "expiresAt is not a valid date" }
    ),
  z.null(),
]);

/**
 * Path parameter for short codes. Must consist solely of Base62 characters and
 * stay within the documented length.
 */
export const shortCodeParamSchema = z
  .string()
  .min(1, "shortCode is required")
  .max(MAX_SHORT_CODE_LENGTH, `shortCode must be at most ${MAX_SHORT_CODE_LENGTH} characters`)
  .refine(
    (value) => /^[0-9A-Za-z]+$/.test(value),
    "shortCode must contain only Base62 characters (0-9, a-z, A-Z)"
  );

export const createUrlRequestSchema = z.object({
  longUrl: longUrlSchema,
  expiresAt: expiresAtSchema,
});

export type CreateUrlRequest = z.infer<typeof createUrlRequestSchema>;

export const updateExpirationRequestSchema = z
  .object({
    expiresAt: expiresAtUpdateSchema,
  })
  .strict();

/**
 * Parse a request body, returning either a validated request or a list of
 * Zod issues suitable for surfacing as a 400.
 */
export function parseCreateUrlRequest(body: unknown) {
  return createUrlRequestSchema.safeParse(body);
}

export function parseUpdateExpirationRequest(body: unknown) {
  return updateExpirationRequestSchema.safeParse(body);
}

/**
 * Parse a short-code path parameter.
 */
export function parseShortCodeParam(value: unknown) {
  return shortCodeParamSchema.safeParse(value);
}

/**
 * Enforce the expiration policy against an injectable clock.
 *
 * Policy: the timestamp must parse as a valid UTC instant and must be strictly
 * greater than the clock value at validation time. Equality with "now" is
 * rejected.
 *
 * @returns `null` when valid, or an error message when rejected.
 */
export function validateExpiresAtPolicy(
  expiresAt: string | undefined,
  now: () => number = Date.now
): string | null {
  if (expiresAt === undefined) {
    return null;
  }

  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return "expiresAt is not a valid date";
  }

  if (date.getTime() <= now()) {
    return "expiresAt must be in the future";
  }

  return null;
}

export function validateExpirationUpdatePolicy(
  expiresAt: string | null,
  now: () => number = Date.now
): string | null {
  if (expiresAt === null) {
    return null;
  }

  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return "expiresAt is not a valid date";
  }

  if (date.getTime() <= now()) {
    return "expiresAt must be in the future";
  }

  return null;
}
