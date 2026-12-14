import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { appendSetCookie, getCookie, hashSessionToken, normalizeEmail } from "./auth.mjs";

const defaultRedirectUri = "http://127.0.0.1:3001/api/auth/google/callback";
const defaultFrontendUrl = "http://127.0.0.1:3001/";
let googleKeys;
let googleKeysExpiresAt = 0;

const clientId = () => process.env.GOOGLE_CLIENT_ID?.trim() || "";
const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
const redirectUri = () => process.env.GOOGLE_REDIRECT_URI?.trim() || defaultRedirectUri;

export function googleSignInEnabled() {
  return Boolean(clientId() && clientSecret());
}

export function googleFrontendRedirect(errorCode) {
  const url = new URL(process.env.RESCUE_FRONTEND_URL?.trim() || defaultFrontendUrl);
  if (errorCode) url.searchParams.set("authError", errorCode);
  return url.toString();
}

export function setGoogleStateCookie(response, state, maxAge = 600) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(
    response,
    `rescue_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  );
}

export function startGoogleAuthorization(db, linkSessionHash = null) {
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").run(new Date().toISOString());
  db.prepare(`
    INSERT INTO oauth_states (state_hash, nonce, code_verifier, expires_at, link_session_hash)
    VALUES (?, ?, ?, ?, ?)
  `).run(hashSessionToken(state), nonce, verifier, expiresAt, linkSessionHash);

  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.search = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return { state, url: authorization.toString() };
}

export async function completeGoogleAuthorization(db, request) {
  const queryState = typeof request.query.state === "string" ? request.query.state : "";
  const cookieState = getCookie(request, "rescue_oauth_state") || "";
  if (!queryState || queryState.length !== 43 || queryState !== cookieState) {
    throw new Error("Google sign-in state did not match.");
  }
  const stateHash = hashSessionToken(queryState);
  const stateRecord = db.prepare(`
    SELECT nonce, code_verifier, link_session_hash FROM oauth_states
    WHERE state_hash = ? AND expires_at > ?
  `).get(stateHash, new Date().toISOString());
  db.prepare("DELETE FROM oauth_states WHERE state_hash = ?").run(stateHash);
  if (!stateRecord) throw new Error("Google sign-in state expired.");

  const code = typeof request.query.code === "string" ? request.query.code : "";
  if (!code || code.length > 4096) throw new Error("Google authorization code is missing.");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId(),
      client_secret: clientSecret(),
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
      code_verifier: stateRecord.code_verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenResponse.ok) throw new Error("Google rejected the authorization code.");
  const tokenBody = await tokenResponse.json();
  if (typeof tokenBody.id_token !== "string") throw new Error("Google did not return an identity token.");
  const identity = await verifyGoogleIdentityToken(tokenBody.id_token, stateRecord.nonce);
  return { ...identity, linkSessionHash: stateRecord.link_session_hash };
}

async function loadGoogleKeys(forceRefresh = false) {
  if (!forceRefresh && googleKeys && Date.now() < googleKeysExpiresAt) return googleKeys;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Google signing keys could not be retrieved.");
  const data = await response.json();
  if (!Array.isArray(data.keys)) throw new Error("Google signing keys were invalid.");
  googleKeys = data.keys;
  const maxAge = Number(/max-age=(\d+)/i.exec(response.headers.get("cache-control") || "")?.[1] || 300);
  googleKeysExpiresAt = Date.now() + Math.min(maxAge, 3600) * 1000;
  return googleKeys;
}

async function verifyGoogleIdentityToken(token, expectedNonce) {
  if (token.length > 20_000) throw new Error("Google identity token is too large.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Google identity token was malformed.");

  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new Error("Google identity token was malformed.");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new Error("Google identity token used an unsupported signature.");
  }

  let keys = await loadGoogleKeys();
  let jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) {
    keys = await loadGoogleKeys(true);
    jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  }
  if (!jwk) throw new Error("Google identity token signing key was not found.");
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");
  if (!verify("RSA-SHA256", signingInput, createPublicKey({ key: jwk, format: "jwk" }), signature)) {
    throw new Error("Google identity token signature was invalid.");
  }

  const now = Math.floor(Date.now() / 1000);
  const audienceMatches = claims.aud === clientId()
    || (Array.isArray(claims.aud) && claims.aud.includes(clientId()));
  const nonce = typeof claims.nonce === "string" ? Buffer.from(claims.nonce) : Buffer.alloc(0);
  const expected = Buffer.from(expectedNonce);
  const nonceMatches = nonce.length === expected.length && timingSafeEqual(nonce, expected);
  if (
    (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com")
    || !audienceMatches
    || (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== clientId())
    || typeof claims.exp !== "number"
    || claims.exp <= now
    || typeof claims.iat !== "number"
    || claims.iat > now + 60
    || !nonceMatches
    || typeof claims.sub !== "string"
    || !claims.sub
    || claims.email_verified !== true
  ) {
    throw new Error("Google identity claims were invalid.");
  }
  return {
    email: normalizeEmail(claims.email),
    subject: claims.sub,
    name: typeof claims.name === "string" ? claims.name.trim().slice(0, 80) : "",
  };
}
