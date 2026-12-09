export type ShortUrlStatus = "ACTIVE" | "DISABLED";
export type UserStatus = "ACTIVE" | "DISABLED";
export type OAuthProvider = "google";

export interface ShortUrlRecord {
  id: number;
  shortCode: string;
  originalUrl: string;
  status: ShortUrlStatus;
  ownerId: string | null;
  expiresAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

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

export interface AllocatedId {
  id: string;
  shortCode: string;
}

export interface CachedUrlPayload {
  id: number;
  originalUrl: string;
  status: ShortUrlStatus;
  expiresAt: string | null;
  deletedAt: string | null;
}

export interface ClickEventMessage {
  shortUrlId: number;
  shortCode: string;
  clickedAt: string;
  country: string | null;
  referer: string | null;
  userAgent: string | null;
}

export interface AnalyticsSummaryData {
  shortCode: string;
  totalClicks: number;
  dailyClicks: Array<{ date: string; clicks: number }>;
  topCountries: Array<{ country: string; clicks: number }>;
  topReferers: Array<{ referer: string; clicks: number }>;
}

export interface ActorContext {
  ownerId: string;
  jti?: string;
  tokenVersion?: number;
  username?: string;
  email?: string;
}

export interface UserRecord {
  id: string;
  username: string | null;
  email: string | null;
  emailVerified: boolean;
  passwordHash: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  status: UserStatus;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  providers: Array<"password" | OAuthProvider>;
}

export interface OAuthAccountRecord {
  id: string;
  userId: string;
  provider: OAuthProvider;
  providerUserId: string;
  providerEmail: string | null;
  createdAt: string;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  userAgent: string | null;
  ipCountry: string | null;
  createdAt: string;
}

export interface AuthSessionData {
  user: PublicUser;
  accessToken: string;
  expiresInSeconds: number;
}
