import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  FRONTEND_ORIGIN: z.string().url(),

  DATABASE_URL: z.string().min(1),

  /**
   * Base URL used to build canonical short URLs in responses. It is validated
   * to be an http(s) URL with no trailing slash and is never derived from the
   * request's Host header. In production this must be set explicitly; the
   * localhost default is only a development convenience.
   */
  SHORT_URL_BASE: z
    .string()
    .url()
    .default("http://localhost:3000")
    .refine(
      (value) => {
        try {
          const url = new URL(value);
          return url.protocol === "http:" || url.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "SHORT_URL_BASE must be an http or https URL" }
    )
    .refine((value) => !value.endsWith("/"), {
      message: "SHORT_URL_BASE must not have a trailing slash",
    })
    .refine(
      (value) => {
        if (process.env.NODE_ENV !== "production") {
          return true;
        }
        const url = new URL(value);
        return url.hostname !== "localhost" && url.hostname !== "127.0.0.1";
      },
      { message: "SHORT_URL_BASE must be set explicitly in production" }
    ),
});

export type AppEnvironment = z.infer<typeof envSchema>;

export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): AppEnvironment {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");

    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}
