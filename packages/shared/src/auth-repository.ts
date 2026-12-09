import type {
  OAuthAccountRecord,
  OAuthProvider,
  PublicUser,
  RefreshTokenRecord,
  UserRecord,
  UserStatus,
} from "./types.js";

interface UserRow {
  id: string;
  username: string | null;
  email: string | null;
  email_verified: number;
  password_hash: string | null;
  display_name: string | null;
  avatar_url: string | null;
  status: string;
  token_version: number;
  created_at: string;
  updated_at: string;
}

interface OAuthAccountRow {
  id: string;
  user_id: string;
  provider: string;
  provider_user_id: string;
  provider_email: string | null;
  created_at: string;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  user_agent: string | null;
  ip_country: string | null;
  created_at: string;
}

function mapUserRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    emailVerified: row.email_verified === 1,
    passwordHash: row.password_hash,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    status: row.status as UserStatus,
    tokenVersion: Number(row.token_version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOAuthRow(row: OAuthAccountRow): OAuthAccountRecord {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider as OAuthProvider,
    providerUserId: row.provider_user_id,
    providerEmail: row.provider_email,
    createdAt: row.created_at,
  };
}

function mapRefreshTokenRow(row: RefreshTokenRow): RefreshTokenRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    userAgent: row.user_agent,
    ipCountry: row.ip_country,
    createdAt: row.created_at,
  };
}

export function toPublicUser(
  user: UserRecord,
  oauthProviders: OAuthProvider[]
): PublicUser {
  const providers: Array<"password" | OAuthProvider> = [];
  if (user.passwordHash) {
    providers.push("password");
  }
  for (const p of oauthProviders) {
    if (!providers.includes(p)) {
      providers.push(p);
    }
  }

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    providers,
  };
}

export interface CreatePasswordUserInput {
  id: string;
  username: string;
  email: string | null;
  passwordHash: string;
  displayName: string | null;
}

export interface UpsertGoogleUserInput {
  newUserId: string;
  oauthAccountId: string;
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface CreateRefreshTokenInput {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  userAgent: string | null;
  ipCountry: string | null;
}

export interface D1AuthRepository {
  findUserById(id: string): Promise<UserRecord | null>;
  findUserByUsernameOrEmail(identifier: string): Promise<UserRecord | null>;
  createPasswordUser(input: CreatePasswordUserInput): Promise<UserRecord>;
  listUserOAuthProviders(userId: string): Promise<OAuthProvider[]>;
  upsertGoogleUser(input: UpsertGoogleUserInput): Promise<UserRecord>;
  createRefreshToken(input: CreateRefreshTokenInput): Promise<RefreshTokenRecord>;
  findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  revokeRefreshTokenById(id: string): Promise<void>;
  revokeAllRefreshTokensForUser(userId: string): Promise<void>;
}

const USER_COLUMNS = `id, username, email, email_verified, password_hash, display_name, avatar_url, status, token_version, created_at, updated_at`;

export function createD1AuthRepository(
  db: D1Database,
  options: { nowIso?: () => string } = {}
): D1AuthRepository {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  return {
    async findUserById(id) {
      const row = await db
        .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<UserRow>();
      return row ? mapUserRow(row) : null;
    },

    async findUserByUsernameOrEmail(identifier) {
      const normalized = identifier.trim().toLowerCase();
      const row = await db
        .prepare(
          `SELECT ${USER_COLUMNS}
           FROM users
           WHERE lower(username) = ? OR lower(email) = ?
           LIMIT 1`
        )
        .bind(normalized, normalized)
        .first<UserRow>();
      return row ? mapUserRow(row) : null;
    },

    async createPasswordUser(input) {
      const timestamp = nowIso();
      const row = await db
        .prepare(
          `INSERT INTO users (id, username, email, email_verified, password_hash, display_name, status, token_version, created_at, updated_at)
           VALUES (?, ?, ?, 0, ?, ?, 'ACTIVE', 1, ?, ?)
           RETURNING ${USER_COLUMNS}`
        )
        .bind(
          input.id,
          input.username.trim(),
          input.email ? input.email.trim().toLowerCase() : null,
          input.passwordHash,
          input.displayName,
          timestamp,
          timestamp
        )
        .first<UserRow>();

      if (!row) {
        throw new Error("Failed to create user in D1");
      }

      return mapUserRow(row);
    },

    async listUserOAuthProviders(userId) {
      const res = await db
        .prepare(`SELECT provider FROM oauth_accounts WHERE user_id = ?`)
        .bind(userId)
        .all<{ provider: string }>();
      return (res.results ?? []).map((r) => r.provider as OAuthProvider);
    },

    async upsertGoogleUser(input) {
      const timestamp = nowIso();
      const existingOAuth = await db
        .prepare(
          `SELECT id, user_id, provider, provider_user_id, provider_email, created_at
           FROM oauth_accounts
           WHERE provider = 'google' AND provider_user_id = ?
           LIMIT 1`
        )
        .bind(input.providerUserId)
        .first<OAuthAccountRow>();

      if (existingOAuth) {
        const mapped = mapOAuthRow(existingOAuth);
        const updatedUser = await db
          .prepare(
            `UPDATE users
             SET display_name = COALESCE(display_name, ?),
                 avatar_url = COALESCE(?, avatar_url),
                 email = COALESCE(email, ?),
                 email_verified = CASE WHEN ? = 1 THEN 1 ELSE email_verified END,
                 updated_at = ?
             WHERE id = ?
             RETURNING ${USER_COLUMNS}`
          )
          .bind(
            input.displayName,
            input.avatarUrl,
            input.email ? input.email.toLowerCase() : null,
            input.emailVerified ? 1 : 0,
            timestamp,
            mapped.userId
          )
          .first<UserRow>();

        if (!updatedUser) {
          throw new Error("Linked user record missing");
        }
        return mapUserRow(updatedUser);
      }

      // Only auto-link by email if Google confirms email_verified === true
      if (input.email && input.emailVerified) {
        const normalizedEmail = input.email.toLowerCase();
        const existingByEmail = await db
          .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = ? LIMIT 1`)
          .bind(normalizedEmail)
          .first<UserRow>();

        if (existingByEmail) {
          await db
            .prepare(
              `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, provider_email, created_at)
               VALUES (?, ?, 'google', ?, ?, ?)`
            )
            .bind(
              input.oauthAccountId,
              existingByEmail.id,
              input.providerUserId,
              normalizedEmail,
              timestamp
            )
            .run();

          const updated = await db
            .prepare(
              `UPDATE users
               SET email_verified = 1,
                   display_name = COALESCE(display_name, ?),
                   avatar_url = COALESCE(avatar_url, ?),
                   updated_at = ?
               WHERE id = ?
               RETURNING ${USER_COLUMNS}`
            )
            .bind(input.displayName, input.avatarUrl, timestamp, existingByEmail.id)
            .first<UserRow>();

          return mapUserRow(updated ?? existingByEmail);
        }
      }

      const normalizedEmail = input.email ? input.email.toLowerCase() : null;
      const inserted = await db
        .prepare(
          `INSERT INTO users (id, username, email, email_verified, password_hash, display_name, avatar_url, status, token_version, created_at, updated_at)
           VALUES (?, NULL, ?, ?, NULL, ?, ?, 'ACTIVE', 1, ?, ?)
           RETURNING ${USER_COLUMNS}`
        )
        .bind(
          input.newUserId,
          normalizedEmail,
          input.emailVerified ? 1 : 0,
          input.displayName,
          input.avatarUrl,
          timestamp,
          timestamp
        )
        .first<UserRow>();

      if (!inserted) {
        throw new Error("Failed to insert Google SSO user");
      }

      await db
        .prepare(
          `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, provider_email, created_at)
           VALUES (?, ?, 'google', ?, ?, ?)`
        )
        .bind(
          input.oauthAccountId,
          inserted.id,
          input.providerUserId,
          normalizedEmail,
          timestamp
        )
        .run();

      return mapUserRow(inserted);
    },

    async createRefreshToken(input) {
      const timestamp = nowIso();
      const row = await db
        .prepare(
          `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, user_agent, ip_country, created_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, ?)
           RETURNING id, user_id, token_hash, expires_at, revoked_at, user_agent, ip_country, created_at`
        )
        .bind(
          input.id,
          input.userId,
          input.tokenHash,
          input.expiresAt,
          input.userAgent,
          input.ipCountry,
          timestamp
        )
        .first<RefreshTokenRow>();

      if (!row) {
        throw new Error("Failed to store refresh token");
      }
      return mapRefreshTokenRow(row);
    },

    async findRefreshTokenByHash(tokenHash) {
      const row = await db
        .prepare(
          `SELECT id, user_id, token_hash, expires_at, revoked_at, user_agent, ip_country, created_at
           FROM refresh_tokens
           WHERE token_hash = ?
           LIMIT 1`
        )
        .bind(tokenHash)
        .first<RefreshTokenRow>();
      return row ? mapRefreshTokenRow(row) : null;
    },

    async revokeRefreshTokenById(id) {
      await db
        .prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
        .bind(nowIso(), id)
        .run();
    },

    async revokeAllRefreshTokensForUser(userId) {
      await db
        .prepare(
          `UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
        )
        .bind(nowIso(), userId)
        .run();
    },
  };
}
