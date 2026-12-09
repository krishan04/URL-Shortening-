import { z } from "zod";

export const MAX_LONG_URL_LENGTH = 2048;
export const MAX_SHORT_CODE_LENGTH = 64;
export const MIN_CUSTOM_CODE_LENGTH = 3;
export const MAX_CUSTOM_CODE_LENGTH = 32;

export const RESERVED_SHORT_CODES = new Set([
  "api",
  "health",
  "auth",
  "login",
  "register",
  "assets",
  "src",
  "favicon",
  "robots",
  "sitemap",
  "admin",
]);

const ISO_8601_UTC = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
    "expiresAt must be an ISO 8601 timestamp ending in Z (UTC)"
  );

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
  ISO_8601_UTC.refine(
    (value) => {
      const date = new Date(value);
      return !Number.isNaN(date.getTime());
    },
    { message: "expiresAt is not a valid date" }
  ),
  z.null(),
]);

export const shortCodeParamSchema = z
  .string()
  .min(1, "shortCode is required")
  .max(MAX_SHORT_CODE_LENGTH, `shortCode must be at most ${MAX_SHORT_CODE_LENGTH} characters`)
  .refine(
    (value) => /^[0-9A-Za-z]([0-9A-Za-z_-]{0,62}[0-9A-Za-z])?$/.test(value),
    "shortCode must start and end with a letter or digit and contain only letters, numbers, '-' or '_'"
  );

export const customCodeSchema = z
  .string()
  .trim()
  .min(MIN_CUSTOM_CODE_LENGTH, `customCode must be at least ${MIN_CUSTOM_CODE_LENGTH} characters`)
  .max(MAX_CUSTOM_CODE_LENGTH, `customCode must be at most ${MAX_CUSTOM_CODE_LENGTH} characters`)
  .regex(
    /^[0-9A-Za-z][0-9A-Za-z_-]{1,30}[0-9A-Za-z]$/,
    "customCode must start and end with a letter or digit and use only letters, numbers, '-' or '_'"
  )
  .refine((value) => !RESERVED_SHORT_CODES.has(value.toLowerCase()), {
    message: "This short code is reserved",
  });

export const createUrlRequestSchema = z.object({
  longUrl: longUrlSchema,
  expiresAt: expiresAtSchema,
  customCode: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    customCodeSchema.optional()
  ),
});

export type CreateUrlRequest = z.infer<typeof createUrlRequestSchema>;

export const updateExpirationRequestSchema = z
  .object({
    expiresAt: expiresAtUpdateSchema,
  })
  .strict();

export type UpdateExpirationRequest = z.infer<typeof updateExpirationRequestSchema>;

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "username must be at least 3 characters")
  .max(32, "username must be at most 32 characters")
  .regex(/^[a-zA-Z0-9_.-]+$/, "username may contain letters, numbers, '.', '_', and '-'");

export const passwordSchema = z
  .string()
  .min(8, "password must be at least 8 characters")
  .max(128, "password must be at most 128 characters");

export const registerRequestSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  email: z.string().trim().email("email must be valid").optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  identifier: z.string().trim().min(1, "username or email is required").max(255),
  password: z.string().min(1, "password is required").max(128),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const googleExchangeRequestSchema = z.object({
  code: z.string().trim().min(1, "code is required").max(256),
});

export type GoogleExchangeRequest = z.infer<typeof googleExchangeRequestSchema>;

export function parseCreateUrlRequest(body: unknown) {
  return createUrlRequestSchema.safeParse(body);
}

export function parseUpdateExpirationRequest(body: unknown) {
  return updateExpirationRequestSchema.safeParse(body);
}

export function parseShortCodeParam(value: unknown) {
  return shortCodeParamSchema.safeParse(value);
}

export function parseCustomCode(value: unknown) {
  return customCodeSchema.safeParse(value);
}

export function parseRegisterRequest(body: unknown) {
  return registerRequestSchema.safeParse(body);
}

export function parseLoginRequest(body: unknown) {
  return loginRequestSchema.safeParse(body);
}

export function parseGoogleExchangeRequest(body: unknown) {
  return googleExchangeRequestSchema.safeParse(body);
}

function checkFutureUtcTimestamp(value: string, now: () => number): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "expiresAt is not a valid date";
  }
  if (date.getTime() <= now()) {
    return "expiresAt must be in the future";
  }
  return null;
}

export function validateExpiresAtPolicy(
  expiresAt: string | undefined,
  now: () => number = Date.now
): string | null {
  if (expiresAt === undefined) {
    return null;
  }
  return checkFutureUtcTimestamp(expiresAt, now);
}

export function validateExpirationUpdatePolicy(
  expiresAt: string | null,
  now: () => number = Date.now
): string | null {
  if (expiresAt === null) {
    return null;
  }
  return checkFutureUtcTimestamp(expiresAt, now);
}
