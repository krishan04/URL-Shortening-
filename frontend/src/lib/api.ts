export interface HealthResponse {
  success: boolean;
  data?: {
    status: string;
    timestamp: string;
  };
  error?: {
    code: string;
    message: string;
  };
}

export type ShortUrlStatus = "ACTIVE" | "DISABLED";

export interface CreateUrlData {
  shortCode: string;
  shortUrl: string;
  longUrl: string;
  status: ShortUrlStatus;
  createdAt: string;
  expiresAt: string | null;
}

export interface UrlMetadataData {
  shortCode: string;
  longUrl: string;
  status: ShortUrlStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
}

export interface PaginatedUrlsData {
  items: CreateUrlData[];
  nextCursor: string | null;
}

export interface ShortCodeAvailabilityData {
  shortCode: string;
  available: boolean;
  reason?: string;
}

export interface AnalyticsSummaryData {
  shortCode: string;
  totalClicks: number;
  dailyClicks: Array<{ date: string; clicks: number }>;
  topCountries: Array<{ country: string; clicks: number }>;
  topReferers: Array<{ referer: string; clicks: number }>;
}

export interface PublicUser {
  id: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  providers: Array<"password" | "google">;
}

export interface AuthSessionData {
  user: PublicUser;
  accessToken: string;
  expiresInSeconds: number;
}

export interface AuthProvidersData {
  passwordEnabled: boolean;
  googleEnabled: boolean;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8787").replace(
  /\/+$/,
  ""
);

export function getShortUrlBase(): string {
  const configured = import.meta.env.VITE_SHORT_URL_BASE;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return "http://localhost:5173";
}

export function getGoogleStartUrl(): string {
  return `${API_BASE_URL}/api/v1/auth/google/start`;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/health`, { signal });
  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }
  return response.json() as Promise<HealthResponse>;
}

async function requestApi<T>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    credentials?: RequestCredentials;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token && options.token.trim().length > 0) {
    headers.Authorization = `Bearer ${options.token.trim()}`;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    credentials: options.credentials,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  let parsed: ApiEnvelope<T> | null = null;
  try {
    parsed = (await response.json()) as ApiEnvelope<T>;
  } catch {
    parsed = null;
  }

  if (!response.ok || !parsed?.success || parsed.data === undefined) {
    throw new ApiRequestError(
      response.status,
      parsed?.error?.code ?? "REQUEST_FAILED",
      parsed?.error?.message ?? `Request failed with status ${response.status}`
    );
  }

  return parsed.data;
}

export async function getAuthProviders(signal?: AbortSignal): Promise<AuthProvidersData> {
  return requestApi<AuthProvidersData>("/api/v1/auth/providers", { signal });
}

export async function registerUser(
  input: { username: string; password: string; email?: string; displayName?: string },
  signal?: AbortSignal
): Promise<AuthSessionData> {
  return requestApi<AuthSessionData>("/api/v1/auth/register", {
    method: "POST",
    body: input,
    credentials: "include",
    signal,
  });
}

export async function loginUser(
  input: { identifier: string; password: string },
  signal?: AbortSignal
): Promise<AuthSessionData> {
  return requestApi<AuthSessionData>("/api/v1/auth/login", {
    method: "POST",
    body: input,
    credentials: "include",
    signal,
  });
}

export async function refreshSession(signal?: AbortSignal): Promise<AuthSessionData> {
  return requestApi<AuthSessionData>("/api/v1/auth/refresh", {
    method: "POST",
    credentials: "include",
    signal,
  });
}

export async function logoutSession(token: string, signal?: AbortSignal): Promise<{ loggedOut: boolean }> {
  return requestApi<{ loggedOut: boolean }>("/api/v1/auth/logout", {
    method: "POST",
    token,
    credentials: "include",
    signal,
  });
}

export async function exchangeGoogleCode(
  code: string,
  signal?: AbortSignal
): Promise<AuthSessionData> {
  return requestApi<AuthSessionData>("/api/v1/auth/google/exchange", {
    method: "POST",
    body: { code },
    credentials: "include",
    signal,
  });
}

export async function listMyUrls(
  token: string,
  options: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal
): Promise<PaginatedUrlsData> {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  const query = params.toString();
  return requestApi<PaginatedUrlsData>(`/api/v1/urls${query ? `?${query}` : ""}`, {
    token,
    signal,
  });
}

export async function createUrl(
  input: { longUrl: string; expiresAt?: string; customCode?: string },
  token: string,
  signal?: AbortSignal
): Promise<CreateUrlData> {
  return requestApi<CreateUrlData>("/api/v1/urls", {
    method: "POST",
    token,
    body: input,
    signal,
  });
}

export async function checkShortCodeAvailability(
  shortCode: string,
  signal?: AbortSignal
): Promise<ShortCodeAvailabilityData> {
  return requestApi<ShortCodeAvailabilityData>(
    `/api/v1/urls/${encodeURIComponent(shortCode)}/availability`,
    { signal }
  );
}

export async function getUrlMetadata(
  shortCode: string,
  signal?: AbortSignal
): Promise<UrlMetadataData> {
  return requestApi<UrlMetadataData>(`/api/v1/urls/${encodeURIComponent(shortCode)}`, {
    signal,
  });
}

export async function disableUrl(
  shortCode: string,
  token: string,
  signal?: AbortSignal
): Promise<UrlMetadataData> {
  return requestApi<UrlMetadataData>(`/api/v1/urls/${encodeURIComponent(shortCode)}/disable`, {
    method: "PATCH",
    token,
    signal,
  });
}

export async function enableUrl(
  shortCode: string,
  token: string,
  signal?: AbortSignal
): Promise<UrlMetadataData> {
  return requestApi<UrlMetadataData>(`/api/v1/urls/${encodeURIComponent(shortCode)}/enable`, {
    method: "PATCH",
    token,
    signal,
  });
}

export async function updateExpiration(
  shortCode: string,
  expiresAt: string | null,
  token: string,
  signal?: AbortSignal
): Promise<UrlMetadataData> {
  return requestApi<UrlMetadataData>(`/api/v1/urls/${encodeURIComponent(shortCode)}/expiration`, {
    method: "PATCH",
    token,
    body: { expiresAt },
    signal,
  });
}

export async function softDeleteUrl(
  shortCode: string,
  token: string,
  signal?: AbortSignal
): Promise<{ deleted: boolean }> {
  return requestApi<{ deleted: boolean }>(`/api/v1/urls/${encodeURIComponent(shortCode)}`, {
    method: "DELETE",
    token,
    signal,
  });
}

export async function getAnalytics(
  shortCode: string,
  token: string,
  options: { days?: number; topLimit?: number } = {},
  signal?: AbortSignal
): Promise<AnalyticsSummaryData> {
  const params = new URLSearchParams();
  if (options.days) params.set("days", String(options.days));
  if (options.topLimit) params.set("topLimit", String(options.topLimit));
  const query = params.toString();
  const suffix = query ? `?${query}` : "";
  return requestApi<AnalyticsSummaryData>(
    `/api/v1/analytics/${encodeURIComponent(shortCode)}${suffix}`,
    {
      token,
      signal,
    }
  );
}
