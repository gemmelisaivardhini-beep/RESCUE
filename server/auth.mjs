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

export function normalizeEmail(value) {
  if (typeof value !== "string") throw new Error("Enter a valid email address.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email;
}

export async function createUser(db, emailValue, password) {
  const email = normalizeEmail(emailValue);
  if (typeof password !== "string" || password.length < 12 || password.length > 128) {
    throw new Error("Password must be between 12 and 128 characters.");
  }
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, passwordLength, scryptOptions);
  try {
    db.prepare(`
      INSERT INTO users (id, email, password_salt, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomBytes(16).toString("hex"), email, salt.toString("base64url"), hash.toString("base64url"), new Date().toISOString());
  } catch (error) {
    if (error?.code === "ERR_SQLITE_ERROR" && /UNIQUE constraint failed: users\.email/.test(error.message)) {
      throw new Error("An account with this email already exists.");
    }
    throw error;
  }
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

export function getSessionUser(db, request) {
  const token = getCookie(request, "rescue_session");
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

  const row = db.prepare(`
    SELECT users.id, users.email, sessions.token_hash
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashSessionToken(token), new Date().toISOString());
  return row ? { id: row.id, email: row.email } : null;
}

export function setSessionCookie(response, token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(
    response,
    `rescue_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`,
  );
}
