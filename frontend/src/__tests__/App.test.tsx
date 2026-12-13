import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import App from "../App";
import * as api from "../lib/api";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ApiRequestError: actual.ApiRequestError,
    fetchHealth: vi.fn(),
    getAuthProviders: vi.fn(),
    registerUser: vi.fn(),
    loginUser: vi.fn(),
    refreshSession: vi.fn(),
    logoutSession: vi.fn(),
    exchangeGoogleCode: vi.fn(),
    getGoogleStartUrl: vi.fn(() => "http://localhost:8787/api/v1/auth/google/start"),
    listMyUrls: vi.fn(),
    createUrl: vi.fn(),
    checkShortCodeAvailability: vi.fn(),
    getShortUrlBase: vi.fn(() => "http://localhost:5173"),
    getUrlMetadata: vi.fn(),
    disableUrl: vi.fn(),
    enableUrl: vi.fn(),
    updateExpiration: vi.fn(),
    softDeleteUrl: vi.fn(),
    getAnalytics: vi.fn(),
  };
});

const fetchHealth = vi.mocked(api.fetchHealth);
const getAuthProviders = vi.mocked(api.getAuthProviders);
const loginUser = vi.mocked(api.loginUser);
const refreshSession = vi.mocked(api.refreshSession);
const logoutSession = vi.mocked(api.logoutSession);
const exchangeGoogleCode = vi.mocked(api.exchangeGoogleCode);
const listMyUrls = vi.mocked(api.listMyUrls);
const createUrl = vi.mocked(api.createUrl);
const checkShortCodeAvailability = vi.mocked(api.checkShortCodeAvailability);
const getUrlMetadata = vi.mocked(api.getUrlMetadata);
const disableUrl = vi.mocked(api.disableUrl);
const enableUrl = vi.mocked(api.enableUrl);
const updateExpiration = vi.mocked(api.updateExpiration);
const softDeleteUrl = vi.mocked(api.softDeleteUrl);
const getAnalytics = vi.mocked(api.getAnalytics);

const ok = () => ({ success: true, data: { status: "ok", timestamp: "2026-01-01T00:00:00.000Z" } });

describe("App health status", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.localStorage?.clear();
    getAuthProviders.mockResolvedValue({ passwordEnabled: true, googleEnabled: true });
    refreshSession.mockRejectedValue(new Error("no session"));
    listMyUrls.mockResolvedValue({ items: [], nextCursor: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows loading then healthy when backend responds ok", async () => {
    fetchHealth.mockResolvedValue(ok());
    render(<App />);
    expect(screen.getByText(/checking backend status/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());
  });

  it("shows unavailable and a retry button on network failure", async () => {
    fetchHealth.mockRejectedValue(new Error("boom"));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/unavailable/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("shows unavailable when response is not successful", async () => {
    fetchHealth.mockResolvedValue({ success: false, error: { code: "X", message: "m" } });
    render(<App />);
    await waitFor(() => expect(screen.getByText(/unavailable/i)).toBeInTheDocument());
  });

  it("re-fetches health when retry is clicked", async () => {
    let calls = 0;
    fetchHealth.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error("boom");
      }
      return ok();
    });
    render(<App />);
    await waitFor(() => expect(screen.getByText(/unavailable/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());
    expect(fetchHealth).toHaveBeenCalledTimes(2);
  });
});

describe("URL Shortener dashboard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.localStorage?.clear();
    fetchHealth.mockResolvedValue(ok());
    getAuthProviders.mockResolvedValue({ passwordEnabled: true, googleEnabled: true });
    refreshSession.mockRejectedValue(new Error("no session"));
    listMyUrls.mockResolvedValue({ items: [], nextCursor: null });
    checkShortCodeAvailability.mockResolvedValue({ shortCode: "launch-26", available: true });
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("requires a token to create a short URL and supports creation + copy", async () => {
    createUrl.mockResolvedValue({
      shortCode: "q0U",
      shortUrl: "https://sho.rt/q0U",
      longUrl: "https://example.com/long",
      status: "ACTIVE",
      createdAt: "2026-06-01T12:00:00.000Z",
      expiresAt: null,
    });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/destination url/i), {
      target: { value: "https://example.com/long" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create short url/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/enter a bearer token/i);

    fireEvent.change(screen.getByLabelText(/api bearer token/i), {
      target: { value: "jwt-token-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create short url/i }));

    await waitFor(() => expect(screen.getByText("https://sho.rt/q0U")).toBeInTheDocument());
    expect(createUrl).toHaveBeenCalledWith(
      { longUrl: "https://example.com/long", expiresAt: undefined },
      "jwt-token-123"
    );

    fireEvent.click(screen.getByRole("button", { name: /copy/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /copied/i })).toBeInTheDocument()
    );
  });

  it("looks up a short code and executes disable, enable, expiration clear, and soft delete", async () => {
    getUrlMetadata.mockResolvedValue({
      shortCode: "q0U",
      longUrl: "https://example.com/long",
      status: "ACTIVE",
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:00:00.000Z",
      expiresAt: "2026-06-05T00:00:00.000Z",
    });
    disableUrl.mockResolvedValue({
      shortCode: "q0U",
      longUrl: "https://example.com/long",
      status: "DISABLED",
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:01:00.000Z",
      expiresAt: "2026-06-05T00:00:00.000Z",
    });
    enableUrl.mockResolvedValue({
      shortCode: "q0U",
      longUrl: "https://example.com/long",
      status: "ACTIVE",
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:02:00.000Z",
      expiresAt: "2026-06-05T00:00:00.000Z",
    });
    updateExpiration.mockResolvedValue({
      shortCode: "q0U",
      longUrl: "https://example.com/long",
      status: "ACTIVE",
      createdAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:03:00.000Z",
      expiresAt: null,
    });
    softDeleteUrl.mockResolvedValue({ deleted: true });

    render(<App />);
    fireEvent.change(screen.getByLabelText(/api bearer token/i), {
      target: { value: "jwt-token-123" },
    });
    fireEvent.change(screen.getByLabelText(/^short code$/i), {
      target: { value: "q0U" },
    });
    fireEvent.click(screen.getByRole("button", { name: /lookup/i }));

    await waitFor(() => expect(screen.getByText("https://example.com/long")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^disable$/i }));
    await waitFor(() => expect(screen.getByText(/short url disabled/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^enable$/i }));
    await waitFor(() => expect(screen.getByText(/short url enabled/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /clear expiration/i }));
    await waitFor(() => expect(screen.getByText(/expiration cleared/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /soft delete/i }));
    await waitFor(() => expect(screen.getByText(/soft-deleted q0U/i)).toBeInTheDocument());
  });

  it("loads and renders click analytics breakdown", async () => {
    getAnalytics.mockResolvedValue({
      shortCode: "q0U",
      totalClicks: 42,
      dailyClicks: [{ date: "2026-06-01", clicks: 42 }],
      topCountries: [{ country: "IN", clicks: 30 }],
      topReferers: [{ referer: "https://github.com", clicks: 25 }],
    });

    render(<App />);
    fireEvent.change(screen.getByLabelText(/api bearer token/i), {
      target: { value: "jwt-token-123" },
    });
    fireEvent.change(screen.getByLabelText(/analytics short code/i), {
      target: { value: "q0U" },
    });
    fireEvent.click(screen.getByRole("button", { name: /load analytics/i }));

    await waitFor(() => expect(screen.getByText(/total clicks \(q0U\)/i)).toBeInTheDocument());
    expect(screen.getByRole("img", { name: /daily click trend for q0U/i })).toBeInTheDocument();
    expect(screen.getByText("https://github.com")).toBeInTheDocument();
    expect(screen.getByText("IN")).toBeInTheDocument();
  });

  it("supports token visibility toggle, input clear button, expiration presets, and theme toggle", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());

    const tokenInput = screen.getByLabelText(/api bearer token/i) as HTMLInputElement;
    expect(tokenInput.type).toBe("password");

    fireEvent.change(tokenInput, { target: { value: "secret-jwt" } });
    fireEvent.click(screen.getByRole("button", { name: /show token/i }));
    expect(tokenInput.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: /clear api bearer token/i }));
    expect(tokenInput.value).toBe("");

    const expiryInput = screen.getByLabelText(/expiration \(optional, local time\)/i) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: /24 hours/i }));
    expect(expiryInput.value).not.toBe("");

    fireEvent.click(screen.getByRole("button", { name: /no expiry/i }));
    expect(expiryInput.value).toBe("");

    const initialTheme = document.documentElement.dataset.theme;
    fireEvent.click(screen.getByRole("button", { name: /switch to/i }));
    expect(document.documentElement.dataset.theme).not.toBe(initialTheme);
  });

  it("supports username/password sign-in, loads My Links, and signs out", async () => {
    loginUser.mockResolvedValue({
      user: {
        id: "user-1",
        username: "alice",
        email: "alice@example.com",
        displayName: "Alice",
        avatarUrl: null,
        providers: ["password"],
      },
      accessToken: "fresh-jwt-token",
      expiresInSeconds: 900,
    });
    listMyUrls.mockResolvedValue({
      items: [
        {
          shortCode: "mY1",
          shortUrl: "http://localhost:8787/mY1",
          longUrl: "https://example.com/saved",
          status: "ACTIVE",
          createdAt: "2026-12-08T10:00:00.000Z",
          expiresAt: null,
        },
      ],
      nextCursor: null,
    });
    logoutSession.mockResolvedValue({ loggedOut: true });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /continue with google/i })).toBeEnabled();

    fireEvent.change(screen.getByLabelText(/username or email/i), {
      target: { value: "alice" },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: "strong-password-123" },
    });

    const dialog = screen.getByRole("dialog");
    const submitBtn = dialog.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.click(submitBtn);

    await waitFor(() => expect(screen.getByText("Alice")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("/mY1")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^sign in$/i })).toBeInTheDocument());
  });

  it("checks custom alias availability and submits customCode", async () => {
    checkShortCodeAvailability.mockResolvedValue({ shortCode: "launch-26", available: true });
    createUrl.mockResolvedValue({
      shortCode: "launch-26",
      shortUrl: "http://localhost:5173/launch-26",
      longUrl: "https://example.com/custom",
      status: "ACTIVE",
      createdAt: "2026-12-08T12:00:00.000Z",
      expiresAt: null,
    });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/api bearer token/i), {
      target: { value: "jwt-token-123" },
    });
    fireEvent.change(screen.getByLabelText(/destination url/i), {
      target: { value: "https://example.com/custom" },
    });
    fireEvent.change(screen.getByLabelText(/custom alias/i), {
      target: { value: "launch-26" },
    });

    await waitFor(() => expect(checkShortCodeAvailability).toHaveBeenCalledWith("launch-26", expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByText("Available")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /create short url/i }));
    await waitFor(() =>
      expect(screen.getByText("http://localhost:5173/launch-26")).toBeInTheDocument()
    );
    expect(createUrl).toHaveBeenCalledWith(
      {
        longUrl: "https://example.com/custom",
        expiresAt: undefined,
        customCode: "launch-26",
      },
      "jwt-token-123"
    );
  });

  it("exchanges oauth_code once under StrictMode and signs in immediately without manual refresh", async () => {
    window.history.replaceState(null, "", "/?oauth_code=strictmode-code-1");
    exchangeGoogleCode.mockResolvedValue({
      user: {
        id: "google-user-1",
        username: null,
        email: "krishan@example.com",
        displayName: "Krishan",
        avatarUrl: null,
        providers: ["google"],
      },
      accessToken: "google-jwt-token",
      expiresInSeconds: 900,
    });
    listMyUrls.mockResolvedValue({ items: [], nextCursor: null });

    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => expect(screen.getByText("Krishan")).toBeInTheDocument());
    expect(exchangeGoogleCode).toHaveBeenCalledTimes(1);
    expect(exchangeGoogleCode).toHaveBeenCalledWith("strictmode-code-1");
    expect(window.location.search).toBe("");
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("shows rate-limit warning when custom alias availability check returns 429", async () => {
    checkShortCodeAvailability.mockRejectedValue(
      new api.ApiRequestError(429, "TOO_MANY_REQUESTS", "Too many availability checks")
    );

    render(<App />);
    await waitFor(() => expect(screen.getByText(/healthy/i)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/custom alias/i), {
      target: { value: "burst-slug" },
    });

    await waitFor(() =>
      expect(screen.getByText(/too many availability checks — wait a moment/i)).toBeInTheDocument()
    );
  });
});
