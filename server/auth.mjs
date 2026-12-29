import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const passwordLength = 64;
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const dummySalt = Buffer.alloc(16);
const dummyHash = Buffer.alloc(passwordLength);
const paderuOperator = "controlroom@paderu";

export const VALID_ROLES = new Set(["member", "operator"]);

export const DEFAULT_USER_SETTINGS = {
  tapPattern: "3_taps",
  silentAlert: true,
  defaultDangerLevel: "high",
  notifyChannels: { push: true, sms: true, whatsapp: false },
  consents: { shareLocation: false, captureAudio: false, capturePhoto: false },
  quickExitUrl: "",
};

export function normalizeEmail(value, { allowLocalOperator = false } = {}) {
  if (typeof value !== "string") throw new Error("Enter a valid email address.");
  const email = value.trim().toLowerCase();
  // This explicitly provisioned local-demo operator identifier is not a deliverable email address.
  if (allowLocalOperator && email === paderuOperator) return email;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email;
}

export function normalizeName(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80) {
    throw new Error("Name must be between 1 and 80 characters.");
  }
  return value.trim();
}

export function normalizeRole(value, defaultRole = "member") {
  if (value === undefined) return defaultRole;
  if (typeof value !== "string" || !VALID_ROLES.has(value)) {
    throw new Error("Role must be 'member' or 'operator'.");
  }
  return value;
}

export async function createUser(db, emailValue, password, options = {}) {
  const role = normalizeRole(options.role, "member");
  const email = normalizeEmail(emailValue, { allowLocalOperator: role === "operator" });
  const name = options.name === undefined
    ? (email.split("@")[0].slice(0, 80) || "RESCUE Member")
    : normalizeName(options.name);
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new Error("Password must be between 8 and 128 characters.");
  }
  const firebaseUid = options.firebaseUid ?? null;
  if (firebaseUid !== null && (typeof firebaseUid !== "string" || !firebaseUid || firebaseUid.length > 128)) {
    throw new Error("Firebase user ID is invalid.");
  }
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, passwordLength, scryptOptions);
  return insertUser(db, { email, name, role, salt, hash, firebaseUid });
}

function insertUser(db, { email, name, role, salt, hash, firebaseUid = null }) {
  const id = randomBytes(16).toString("hex");
  const createdAt = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO users (
        id, email, password_salt, password_hash, name, role, phone, safe_word, settings_json, created_at, firebase_uid
      )
      VALUES (?, ?, ?, ?, ?, ?, '', '', ?, ?, ?)
    `).run(
      id,
      email,
      salt.toString("base64url"),
      hash.toString("base64url"),
      name,
      role,
      JSON.stringify(DEFAULT_USER_SETTINGS),
      createdAt,
      firebaseUid,
    );
  } catch (error) {
    if (error?.code === "ERR_SQLITE_ERROR" && /UNIQUE constraint failed: users\.(email|firebase_uid)/.test(error.message)) {
      throw new Error("An account with this email or Firebase identity already exists.");
    }
    throw error;
  }
  return { id, email, name, role };
}

// Only called during server startup. The server secret supplies the password
// verifier only. Neither an HTTP request nor the secret can choose the role or ID.
export function restorePaderuOperator(db, verifier) {
  if (!verifier) return false;
  const parts = /^scrypt-v1:([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{86})$/.exec(verifier);
  const salt = parts && Buffer.from(parts[1], "base64url");
  const hash = parts && Buffer.from(parts[2], "base64url");
  if (!parts || salt.toString("base64url") !== parts[1] || hash.toString("base64url") !== parts[2]) {
    throw new Error("Invalid RESCUE_PADERU_OPERATOR_VERIFIER format.");
  }

  const existing = db.prepare(
    "SELECT role, password_salt, password_hash FROM users WHERE email = ?"
  ).get(paderuOperator);
  if (existing) {
    if (existing.role !== "operator" || existing.password_salt !== parts[1] || existing.password_hash !== parts[2]) {
      throw new Error("Control Room configuration conflicts with an existing account. No changes made.");
    }
    return true;
  }
  insertUser(db, { email: paderuOperator, name: "Paderu Control Room", role: "operator", salt, hash });
  return true;
}

export async function verifyPassword(user, password) {
  const salt = user ? Buffer.from(user.password_salt, "base64url") : dummySalt;
  const expected = user ? Buffer.from(user.password_hash, "base64url") : dummyHash;
  const actual = await scrypt(typeof password === "string" ? password : "", salt, passwordLength, scryptOptions);
  return Boolean(user && actual.length === expected.length && timingSafeEqual(actual, expected));
}

export function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function getCookie(request, name) {
  const cookie = request.headers.cookie;
  if (typeof cookie !== "string") return null;
  const prefix = `${name}=`;
  return cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length) ?? null;
}

export function appendSetCookie(response, cookie) {
  const existing = response.getHeader("Set-Cookie");
  response.setHeader("Set-Cookie", existing ? [...(Array.isArray(existing) ? existing : [existing]), cookie] : cookie);
}

function sessionCookieName(role) {
  return role === "operator" ? "rescue_operator_session" : "rescue_session";
}

export function sessionPortal(request) {
  return request.query.portal === "operator" ? "operator" : "member";
}

export function getSessionToken(request) {
  return getCookie(request, sessionCookieName(sessionPortal(request)));
}

export function getSessionUser(db, request) {
  const token = getSessionToken(request);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

  const row = db.prepare(`
    SELECT users.id, users.email, users.name, users.role, sessions.operating_station
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.role = ?
  `).get(hashSessionToken(token), new Date().toISOString(), sessionPortal(request));
  if (!row) return null;
  const user = { id: row.id, email: row.email, name: row.name, role: row.role };
  if (row.role === "operator") user.station = row.operating_station ?? "Paderu";
  return user;
}

export function createSession(db, userId, durationSeconds, station = null) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationSeconds * 1000).toISOString();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now.toISOString());
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, operating_station) VALUES (?, ?, ?, ?, ?)")
    .run(hashSessionToken(token), userId, expiresAt, now.toISOString(), station);
  return token;
}

export function setSessionCookie(response, token, maxAge, role = "member") {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(
    response,
    `${sessionCookieName(role)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`,
  );
}
