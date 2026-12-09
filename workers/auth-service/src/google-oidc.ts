import { UnauthorizedError, decodeBase64Url } from "@url-shortener/shared";

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

export interface GoogleIdTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp: number;
}

export interface GoogleJwk extends JsonWebKey {
  kid: string;
  alg?: string;
  use?: string;
}

export interface GoogleOidcClient {
  buildAuthorizationUrl(params: {
    clientId: string;
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string;
  exchangeCode(params: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<{ idToken: string }>;
  verifyIdToken(params: {
    idToken: string;
    clientId: string;
    expectedNonce: string;
    nowMs?: number;
  }): Promise<GoogleIdTokenClaims>;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function createGoogleOidcClient(
  options: { fetchFn?: typeof fetch } = {}
): GoogleOidcClient {
  const fetchFn = options.fetchFn ?? fetch;

  return {
    buildAuthorizationUrl(params) {
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", params.clientId);
      authUrl.searchParams.set("redirect_uri", params.redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", params.state);
      authUrl.searchParams.set("nonce", params.nonce);
      authUrl.searchParams.set("code_challenge", params.codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("prompt", "select_account");
      return authUrl.toString();
    },

    async exchangeCode(params) {
      const body = new URLSearchParams({
        code: params.code,
        client_id: params.clientId,
        client_secret: params.clientSecret,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
        grant_type: "authorization_code",
      });

      const response = await fetchFn("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });

      if (!response.ok) {
        throw UnauthorizedError("Failed to exchange Google authorization code");
      }

      const data = (await response.json()) as { id_token?: string };
      if (!data.id_token) {
        throw UnauthorizedError("Google token response missing id_token");
      }
      return { idToken: data.id_token };
    },

    async verifyIdToken({ idToken, clientId, expectedNonce, nowMs = Date.now() }) {
      const parts = idToken.split(".");
      if (parts.length !== 3) {
        throw UnauthorizedError("Invalid Google ID token format");
      }

      const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];

      let header: { alg?: string; kid?: string };
      let claims: GoogleIdTokenClaims;
      let sigBytes: Uint8Array;
      try {
        header = JSON.parse(textDecoder.decode(decodeBase64Url(headerSeg))) as {
          alg?: string;
          kid?: string;
        };
        claims = JSON.parse(textDecoder.decode(decodeBase64Url(payloadSeg))) as GoogleIdTokenClaims;
        sigBytes = decodeBase64Url(sigSeg);
      } catch {
        throw UnauthorizedError("Malformed Google ID token");
      }

      if (header.alg !== "RS256" || !header.kid) {
        throw UnauthorizedError("Unsupported Google ID token algorithm");
      }

      const certsResponse = await fetchFn("https://www.googleapis.com/oauth2/v3/certs");
      if (!certsResponse.ok) {
        throw UnauthorizedError("Unable to fetch Google public keys");
      }

      const jwks = (await certsResponse.json()) as { keys?: GoogleJwk[] };
      const jwk = jwks.keys?.find((k) => k.kid === header.kid);
      if (!jwk) {
        throw UnauthorizedError("Unknown Google signing key");
      }

      const publicKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );

      const signatureValid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        toArrayBuffer(sigBytes),
        textEncoder.encode(`${headerSeg}.${payloadSeg}`)
      );

      if (!signatureValid) {
        throw UnauthorizedError("Invalid Google ID token signature");
      }

      if (
        claims.iss !== "https://accounts.google.com" &&
        claims.iss !== "accounts.google.com"
      ) {
        throw UnauthorizedError("Invalid Google ID token issuer");
      }

      if (claims.aud !== clientId) {
        throw UnauthorizedError("Invalid Google ID token audience");
      }

      if (typeof claims.exp !== "number" || claims.exp * 1000 <= nowMs) {
        throw UnauthorizedError("Google ID token expired");
      }

      if (!claims.nonce || claims.nonce !== expectedNonce) {
        throw UnauthorizedError("Invalid Google ID token nonce");
      }

      if (!claims.sub || claims.sub.trim().length === 0) {
        throw UnauthorizedError("Google ID token missing subject");
      }

      return claims;
    },
  };
}
