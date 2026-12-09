import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";

describe("health endpoints", () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.FRONTEND_ORIGIN = "http://localhost:5173";
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ||
      "postgresql://url_shortener:change_me@localhost:5432/url_shortener";
    app = createApp();
  });

  it("GET /api/v1/health returns 200 with ok status and timestamp", async () => {
    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("ok");
    expect(res.body.data.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("GET /api/v1/health/ready returns 200 when database is reachable", async () => {
    const res = await request(app).get("/api/v1/health/ready");

    if (res.status === 200) {
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe("ready");
    } else {
      expect(res.status).toBe(503);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
    }
  });

  it("returns 404 for unknown routes with a safe error body", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(res.body.error.message).toBe("Route not found");
  });

  it("does not expose stack traces or internal details in error responses", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");

    expect(JSON.stringify(res.body)).not.toMatch(/stack/);
    expect(res.body.error).not.toHaveProperty("stack");
  });
});
