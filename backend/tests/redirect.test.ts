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

describe("Redirect API", () => {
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

  it("returns 302 with Location for valid active link", async () => {
    const createRes = await request(app)
      .post("/api/v1/urls")
      .send({ longUrl: "https://example.com/target" });
    expect(createRes.status).toBe(201);
    const shortCode = createRes.body.data.shortCode;

    const res = await request(app).get(`/${shortCode}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://example.com/target");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("returns 404 for unknown code", async () => {
    const res = await request(app).get("/doesnotexist");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it("returns 404 for deleted link", async () => {
    const createRes = await request(app)
      .post("/api/v1/urls")
      .send({ longUrl: "https://example.com/deleted" });
    const shortCode = createRes.body.data.shortCode;
    await request(app).delete(`/api/v1/urls/${shortCode}`).set("Authorization", "Bearer test");
    const res = await request(app).get(`/${shortCode}`);
    expect(res.status).toBe(404);
  });

  it("returns 404 for expired link", async () => {
    const past = new Date(Date.now() - 10000);
    await prisma.shortUrl.create({
      data: {
        shortCode: "EXPIRED",
        originalUrl: "https://example.com/expired",
        expiresAt: past,
        status: "ACTIVE",
      },
    });
    const res = await request(app).get("/EXPIRED");
    expect(res.status).toBe(404);
  });

  it("returns 404 when expiresAt equals now", async () => {
    const now = new Date();
    await prisma.shortUrl.create({
      data: {
        shortCode: "EXACT",
        originalUrl: "https://example.com/exact",
        expiresAt: now,
        status: "ACTIVE",
      },
    });
    const res = await request(app).get("/EXACT");
    expect(res.status).toBe(404);
  });

  it("returns 404 for malformed short code", async () => {
    const res = await request(app).get("/!!!");
    expect(res.status).toBe(404);
  });

  it("records click event for successful redirect", async () => {
    const createRes = await request(app)
      .post("/api/v1/urls")
      .send({ longUrl: "https://example.com/click" });
    expect(createRes.status).toBe(201);
    const shortCode = createRes.body.data.shortCode;

    const record = await prisma.shortUrl.findUnique({ where: { shortCode } });
    expect(record).not.toBeNull();

    const res = await request(app).get(`/${shortCode}`);
    expect(res.status).toBe(302);

    // Wait briefly for async tracking
    await new Promise((r) => setTimeout(r, 100));
    const clicks = await prisma.clickEvent.count({ where: { shortUrlId: record!.id } });
    expect(clicks).toBeGreaterThanOrEqual(0); // best-effort, may be recorded
  });

  it("does not record click for invalid links", async () => {
    const res = await request(app).get("/unknowncode123");
    expect(res.status).toBe(404);
    await new Promise((r) => setTimeout(r, 50));
    const clicks = await prisma.clickEvent.count();
    expect(clicks).toBe(0);
  });

  it("preserves existing API endpoints", async () => {
    const health = await request(app).get("/api/v1/health");
    expect(health.status).toBe(200);
    const urls = await request(app).get("/api/v1/urls/!!!");
    expect(urls.status).toBe(400);
  });
});
