import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { createApp } from "../src/app.js";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://url_shortener:change_me@localhost:5432/url_shortener_test";

function createTestClient(): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: TEST_DATABASE_URL } },
    log: [],
  });
}

describe("URL API", () => {
  let app: ReturnType<typeof createApp>;
  let prisma: PrismaClient;

  beforeAll(() => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "3000";
    process.env.FRONTEND_ORIGIN = "http://localhost:5173";
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.SHORT_URL_BASE = "http://localhost:3000";

    prisma = createTestClient();
    app = createApp({ prisma });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    await prisma.clickEvent.deleteMany({});
    await prisma.shortUrl.deleteMany({});
  });

  describe("POST /api/v1/urls", () => {
    it("creates a short URL with valid request and returns 201", async () => {
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/path/to/page" });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        shortCode: expect.any(String),
        shortUrl: expect.stringMatching(/^http:\/\/localhost:3000\//),
        longUrl: "https://example.com/path/to/page",
        status: "ACTIVE",
        createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        expiresAt: null,
      });
    });

    it("persists the record in PostgreSQL", async () => {
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/persist" });

      expect(res.status).toBe(201);
      const shortCode = res.body.data.shortCode;

      const record = await prisma.shortUrl.findUnique({ where: { shortCode } });
      expect(record).not.toBeNull();
      expect(record?.originalUrl).toBe("https://example.com/persist");
    });

    it("creates a short URL with optional expiration in the future", async () => {
      const futureDate = new Date(Date.now() + 3600000).toISOString();
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/expiring", expiresAt: futureDate });

      expect(res.status).toBe(201);
      expect(res.body.data.expiresAt).toBe(futureDate);
    });

    it("rejects malformed URLs", async () => {
      const res = await request(app).post("/api/v1/urls").send({ longUrl: "not-a-url" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects unsupported schemes", async () => {
      const res = await request(app).post("/api/v1/urls").send({ longUrl: "ftp://example.com" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects javascript: scheme", async () => {
      const res = await request(app).post("/api/v1/urls").send({ longUrl: "javascript:alert(1)" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects empty longUrl", async () => {
      const res = await request(app).post("/api/v1/urls").send({ longUrl: "" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects invalid expiration timestamp", async () => {
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com", expiresAt: "not-a-date" });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects expiration timestamp in the past", async () => {
      const pastDate = new Date(Date.now() - 3600000).toISOString();
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com", expiresAt: pastDate });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("INVALID_EXPIRES_AT");
    });

    it("rejects expiration timestamp equal to now (boundary)", async () => {
      const now = new Date();
      const res = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com", expiresAt: now.toISOString() });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("rejects malformed request body (invalid JSON)", async () => {
      const res = await request(app)
        .post("/api/v1/urls")
        .set("Content-Type", "application/json")
        .send("{ invalid json }");

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("INVALID_JSON");
    });
  });

  describe("Lifecycle management", () => {
    it("requires auth to disable a URL", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc1" });
      const shortCode = createRes.body.data.shortCode;
      const res = await request(app).patch(`/api/v1/urls/${shortCode}/disable`);
      expect(res.status).toBe(401);
    });

    it("disables active URL with auth", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc2" });
      const shortCode = createRes.body.data.shortCode;
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/disable`)
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it("re-enables disabled unexpired URL", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc3" });
      const shortCode = createRes.body.data.shortCode;
      await request(app)
        .patch(`/api/v1/urls/${shortCode}/disable`)
        .set("Authorization", "Bearer test");
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/enable`)
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("ACTIVE");
    });

    it("re-enabling expired URL does not restore redirects", async () => {
      const past = new Date(Date.now() - 10000).toISOString();
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc4", expiresAt: past });
      // Can't create expired via API (rejected), so direct DB case is tested below
      expect(createRes.status).toBe(400);
    });

    it("re-enables expired URL does not restore redirects (direct)", async () => {
      await prisma.shortUrl.create({
        data: {
          shortCode: "EXP1",
          originalUrl: "https://example.com/exp1",
          status: "DISABLED",
          expiresAt: new Date(Date.now() - 10000),
        },
      });
      const res = await request(app)
        .patch(`/api/v1/urls/EXP1/enable`)
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(200);
      // Redirect should still be blocked due to expiration
      const redir = await request(app).get("/EXP1");
      expect(redir.status).toBe(404);
    });

    it("re-enabling deleted URL is rejected", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc5" });
      const shortCode = createRes.body.data.shortCode;
      await request(app).delete(`/api/v1/urls/${shortCode}`).set("Authorization", "Bearer test");
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/enable`)
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(404);
    });

    it("soft delete blocks redirects", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc6" });
      const shortCode = createRes.body.data.shortCode;
      await request(app).delete(`/api/v1/urls/${shortCode}`).set("Authorization", "Bearer test");
      const redir = await request(app).get(`/${shortCode}`);
      expect(redir.status).toBe(404);
    });

    it("soft delete retains URL record and click history", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc7" });
      const shortCode = createRes.body.data.shortCode;
      const record = await prisma.shortUrl.findUnique({ where: { shortCode } });
      await prisma.clickEvent.create({ data: { shortUrlId: record!.id } });
      await request(app).delete(`/api/v1/urls/${shortCode}`).set("Authorization", "Bearer test");
      const stillExists = await prisma.shortUrl.findUnique({ where: { shortCode } });
      expect(stillExists).not.toBeNull();
      expect(stillExists?.deletedAt).not.toBeNull();
      const clicks = await prisma.clickEvent.count({ where: { shortUrlId: record!.id } });
      expect(clicks).toBe(1);
    });

    it("deleted URLs hidden from normal metadata retrieval", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc8" });
      const shortCode = createRes.body.data.shortCode;
      await request(app).delete(`/api/v1/urls/${shortCode}`).set("Authorization", "Bearer test");
      const res = await request(app).get(`/api/v1/urls/${shortCode}`);
      expect(res.status).toBe(404);
    });

    it("update expiration to valid future timestamp", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc9" });
      const shortCode = createRes.body.data.shortCode;
      const future = new Date(Date.now() + 3600000).toISOString();
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/expiration`)
        .set("Authorization", "Bearer test")
        .send({ expiresAt: future });
      expect(res.status).toBe(200);
      expect(res.body.data.expiresAt).toBe(future);
    });

    it("expiration clearing if supported", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({
          longUrl: "https://example.com/lc10",
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        });
      const shortCode = createRes.body.data.shortCode;
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/expiration`)
        .set("Authorization", "Bearer test")
        .send({ expiresAt: null });
      expect(res.status).toBe(200);
      expect(res.body.data.expiresAt).toBeNull();
    });

    it("rejects past expiration", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc11" });
      const shortCode = createRes.body.data.shortCode;
      const past = new Date(Date.now() - 10000).toISOString();
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/expiration`)
        .set("Authorization", "Bearer test")
        .send({ expiresAt: past });
      expect(res.status).toBe(400);
    });

    it("rejects invalid/malformed timestamps", async () => {
      const createRes = await request(app)
        .post("/api/v1/urls")
        .send({ longUrl: "https://example.com/lc12" });
      const shortCode = createRes.body.data.shortCode;
      const res = await request(app)
        .patch(`/api/v1/urls/${shortCode}/expiration`)
        .set("Authorization", "Bearer test")
        .send({ expiresAt: "not-a-date" });
      expect(res.status).toBe(400);
    });

    it("unknown URL behavior", async () => {
      const res = await request(app)
        .patch(`/api/v1/urls/doesnotexist/disable`)
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(404);
    });
  });
});
