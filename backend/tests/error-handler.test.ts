import { describe, it, expect, vi } from "vitest";
import { errorHandler } from "../src/shared/middleware/error-handler.js";
import { notFoundHandler } from "../src/shared/middleware/not-found.js";

function createMockResponse(headersSent = false) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json, headersSent });
  return { status, json, headersSent };
}

describe("errorHandler", () => {
  it("returns a safe 500 JSON body for unknown errors", () => {
    const res = createMockResponse();
    errorHandler(new Error("boom"), {} as never, res as never, vi.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
      },
    });
  });

  it("returns a 400 INVALID_JSON body for a JSON parse error", () => {
    const res = createMockResponse();
    const err = new SyntaxError("Unexpected token");
    (err as unknown as { status: number }).status = 400;
    errorHandler(err, {} as never, res as never, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON",
      },
    });
  });

  it("does not include stack traces or internal details", () => {
    const res = createMockResponse();
    const err = new Error("internal details here");
    errorHandler(err, {} as never, res as never, vi.fn());

    const body = JSON.stringify(res.json.mock.calls[0][0]);
    expect(body).not.toMatch(/stack/i);
    expect(body).not.toMatch(/internal details here/);
  });

  it("is a no-op when headers were already sent", () => {
    const res = createMockResponse(true);
    errorHandler(new Error("x"), {} as never, res as never, vi.fn());
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe("notFoundHandler", () => {
  it("returns a 404 with a NOT_FOUND error body", () => {
    const res = createMockResponse();
    notFoundHandler({} as never, res as never);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    });
  });
});
