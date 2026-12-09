import { describe, it, expect } from "vitest";
import { loadEnvironment } from "../src/config/env.js";

describe("loadEnvironment", () => {
  it("parses a complete valid environment", () => {
    const env = loadEnvironment({
      NODE_ENV: "production",
      PORT: "8080",
      FRONTEND_ORIGIN: "https://example.com",
      DATABASE_URL: "postgresql://user:pass@host:5432/db",
    });

    expect(env.NODE_ENV).toBe("production");
    expect(env.PORT).toBe(8080);
    expect(env.FRONTEND_ORIGIN).toBe("https://example.com");
    expect(env.DATABASE_URL).toBe("postgresql://user:pass@host:5432/db");
  });

  it("applies defaults for NODE_ENV and PORT", () => {
    const env = loadEnvironment({
      FRONTEND_ORIGIN: "http://localhost:5173",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    });

    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(3000);
  });

  it("rejects an invalid PORT range", () => {
    expect(() =>
      loadEnvironment({
        PORT: "99999",
        FRONTEND_ORIGIN: "http://localhost:5173",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      })
    ).toThrow(/Invalid environment configuration/);
  });

  it("rejects a missing FRONTEND_ORIGIN", () => {
    expect(() =>
      loadEnvironment({
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      })
    ).toThrow(/FRONTEND_ORIGIN/);
  });

  it("rejects a missing DATABASE_URL", () => {
    expect(() =>
      loadEnvironment({
        FRONTEND_ORIGIN: "http://localhost:5173",
      })
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects an invalid FRONTEND_ORIGIN URL", () => {
    expect(() =>
      loadEnvironment({
        FRONTEND_ORIGIN: "not-a-url",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      })
    ).toThrow(/FRONTEND_ORIGIN/);
  });

  it("does not log or expose raw .env values in its error message", () => {
    const secret = "postgresql://supersecret:password@host:5432/db";
    let message = "";
    try {
      loadEnvironment({ FRONTEND_ORIGIN: "not-a-url", DATABASE_URL: secret });
    } catch (err) {
      message = (err as Error).message;
    }

    expect(message).not.toContain("supersecret");
    expect(message).not.toContain("password");
  });
});
