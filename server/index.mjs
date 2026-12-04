import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { DatabaseSync } from "node:sqlite";
import {
  createSession,
  createUser,
  DEFAULT_USER_SETTINGS,
  getCookie,
  getSessionUser,
  hashSessionToken,
  normalizeEmail,
  normalizeName,
  normalizeRole,
  setSessionCookie,
  verifyPassword,
} from "./auth.mjs";
import {
  completeGoogleAuthorization,
  googleFrontendRedirect,
  googleSignInEnabled,
  setGoogleStateCookie,
  startGoogleAuthorization,
} from "./google-oauth.mjs";
import { WOMEN_SAFETY_RESOURCES } from "./resources.mjs";

const root = dirname(fileURLToPath(import.meta.url));
export const databasePath = process.env.RESCUE_DB_PATH || resolve(root, "data", "rescue-demo.sqlite");
const port = Number(process.env.PORT || process.env.RESCUE_API_PORT || 3001);
const sessionDurationSeconds = 12 * 60 * 60;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new HttpError(status, message);
};

function requireRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(400, "A JSON object is required.");
  }
  return value;
}

function requireString(value, field, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    fail(400, `${field} must be a non-empty string of at most ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalString(value, field, maxLength, fallback = "") {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    fail(400, `${field} must be a string of at most ${maxLength} characters.`);
  }
  return value.trim();
}

function requireStringArray(value, field, allowedValues, maxItems = 20) {
  if (!Array.isArray(value) || value.length > maxItems) {
    fail(400, `${field} must be an array with at most ${maxItems} items.`);
  }
  if (value.some((item) => typeof item !== "string" || !allowedValues.has(item))) {
    fail(400, `${field} contains an unsupported value.`);
  }
  return [...new Set(value)];
}

function requireBoolean(value, field) {
  if (typeof value !== "boolean") fail(400, `${field} must be a boolean.`);
  return value;
}

function requireIntInRange(value, field, min, max) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    fail(400, `${field} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function optionalIntInRange(value, field, min, max) {
  if (value === undefined || value === null) return null;
  return requireIntInRange(value, field, min, max);
}

function optionalNumberInRange(value, field, min, max) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail(400, `${field} must be a number between ${min} and ${max}.`);
  }
  return value;
}

function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function createDatabase(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS responders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      station TEXT NOT NULL,
      region TEXT NOT NULL,
      availability TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('control', 'police', 'emergency')),
      official_id TEXT NOT NULL,
      verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT 'RESCUE Member',
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'operator')),
      phone TEXT NOT NULL DEFAULT '',
      safe_word TEXT NOT NULL DEFAULT '',
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      danger TEXT NOT NULL CHECK (danger IN ('Low', 'Elevated', 'High', 'Critical')),
      status TEXT NOT NULL CHECK (status IN ('received', 'acknowledged', 'assigned', 'in-progress', 'resolved')),
      silent INTEGER NOT NULL CHECK (silent IN (0, 1)),
      profile_name TEXT NOT NULL,
      user_phone TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      notes TEXT NOT NULL DEFAULT '',
      trusted_contacts TEXT NOT NULL,
      notification_channels TEXT NOT NULL,
      battery_percent INTEGER,
      location_consent INTEGER NOT NULL CHECK (location_consent IN (0, 1)),
      recording_consent INTEGER NOT NULL CHECK (recording_consent IN (0, 1)),
      evidence_consent INTEGER NOT NULL CHECK (evidence_consent IN (0, 1)),
      responder_id TEXT,
      responder_action TEXT NOT NULL,
      police_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (police_confirmed IN (0, 1)),
      official_action_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (official_action_confirmed IN (0, 1)),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (responder_id) REFERENCES responders(id)
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      user_id TEXT,
      actor TEXT NOT NULL,
      label TEXT NOT NULL,
      at TEXT NOT NULL,
      FOREIGN KEY (case_id) REFERENCES cases(id)
    );
    CREATE INDEX IF NOT EXISTS audit_case_time ON audit_log(case_id, at);
    CREATE TABLE IF NOT EXISTS case_messages (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      from_label TEXT NOT NULL,
      sender_role TEXT NOT NULL DEFAULT 'operator' CHECK (sender_role IN ('member', 'operator')),
      text TEXT NOT NULL,
      at TEXT NOT NULL,
      FOREIGN KEY (case_id) REFERENCES cases(id)
    );
    CREATE INDEX IF NOT EXISTS messages_case_time ON case_messages(case_id, at);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY,
      nonce TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oauth_state_expiry ON oauth_states(expires_at);
    CREATE TABLE IF NOT EXISTS trusted_contacts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      relationship TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS trusted_contacts_user ON trusted_contacts(user_id, is_primary DESC, created_at ASC);
    CREATE TABLE IF NOT EXISTS check_ins (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      destination TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('active', 'safe', 'escalated')),
      case_id TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (case_id) REFERENCES cases(id)
    );
    CREATE INDEX IF NOT EXISTS check_ins_user ON check_ins(user_id, created_at DESC);
  `);

  ensureColumn(db, "users", "name", "TEXT NOT NULL DEFAULT 'RESCUE Member'");
  ensureColumn(db, "users", "role", "TEXT NOT NULL DEFAULT 'member'");
  ensureColumn(db, "users", "phone", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "users", "safe_word", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "users", "settings_json", "TEXT NOT NULL DEFAULT '{}'");

  ensureColumn(db, "cases", "user_id", "TEXT");
  ensureColumn(db, "cases", "user_phone", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cases", "notes", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cases", "latitude", "REAL");
  ensureColumn(db, "cases", "longitude", "REAL");

  ensureColumn(db, "case_messages", "sender_role", "TEXT NOT NULL DEFAULT 'operator'");
  ensureColumn(db, "audit_log", "user_id", "TEXT");

  seedResponders(db);
  return db;
}

function seedResponders(db) {
  const count = db.prepare("SELECT COUNT(*) AS count FROM responders").get().count;
  if (count > 0) return;
  const insert = db.prepare(`
    INSERT INTO responders (id, name, role, station, region, availability, kind, official_id, verified, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();
  insert.run("team-01", "Jordan Lee", "RESCUE Safety Officer", "RESCUE Control Room", "Central", "Available", "control", "RC-•••-104", 1, now);
  insert.run("team-02", "Sam Rivera", "RESCUE Support Lead", "RESCUE Control Room", "Central", "Available", "control", "RC-•••-208", 1, now);
  insert.run("police-01", "Taylor Chen", "Police Inspector", "Central Police Station", "Central", "On duty", "police", "PS-•••-317", 0, now);
}

function recordAudit(db, caseId, actor, label, userId = null) {
  const entry = {
    id: randomUUID(),
    caseId,
    userId,
    actor,
    label,
    at: new Date().toISOString(),
  };
  db.prepare("INSERT INTO audit_log (id, case_id, user_id, actor, label, at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(entry.id, entry.caseId, entry.userId, entry.actor, entry.label, entry.at);
  return entry;
}

function readCaseRow(db, id) {
  const item = db.prepare("SELECT * FROM cases WHERE id = ?").get(id);
  if (!item) fail(404, "Case not found.");
  return item;
}

function parseUserSettings(settingsJson) {
  let parsed = {};
  try {
    if (settingsJson) {
      const candidate = JSON.parse(settingsJson);
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsed = candidate;
      }
    }
  } catch {
    parsed = {};
  }
  return {
    tapPattern: parsed.tapPattern === "5_taps" ? "5_taps" : DEFAULT_USER_SETTINGS.tapPattern,
    silentAlert: typeof parsed.silentAlert === "boolean" ? parsed.silentAlert : DEFAULT_USER_SETTINGS.silentAlert,
    defaultDangerLevel: parsed.defaultDangerLevel === "critical" ? "critical" : DEFAULT_USER_SETTINGS.defaultDangerLevel,
    notifyChannels: {
      push: typeof parsed.notifyChannels?.push === "boolean" ? parsed.notifyChannels.push : DEFAULT_USER_SETTINGS.notifyChannels.push,
      sms: typeof parsed.notifyChannels?.sms === "boolean" ? parsed.notifyChannels.sms : DEFAULT_USER_SETTINGS.notifyChannels.sms,
      whatsapp: typeof parsed.notifyChannels?.whatsapp === "boolean" ? parsed.notifyChannels.whatsapp : DEFAULT_USER_SETTINGS.notifyChannels.whatsapp,
    },
    consents: {
      shareLocation: typeof parsed.consents?.shareLocation === "boolean" ? parsed.consents.shareLocation : DEFAULT_USER_SETTINGS.consents.shareLocation,
      captureAudio: typeof parsed.consents?.captureAudio === "boolean" ? parsed.consents.captureAudio : DEFAULT_USER_SETTINGS.consents.captureAudio,
      capturePhoto: typeof parsed.consents?.capturePhoto === "boolean" ? parsed.consents.capturePhoto : DEFAULT_USER_SETTINGS.consents.capturePhoto,
    },
    quickExitUrl: typeof parsed.quickExitUrl === "string" ? parsed.quickExitUrl : DEFAULT_USER_SETTINGS.quickExitUrl,
  };
}

function serializeProfile(row) {
  const settings = parseUserSettings(row.settings_json);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    phone: row.phone || "",
    safeWord: row.safe_word || "",
    ...settings,
  };
}

function serializeContact(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    relationship: row.relationship,
    email: row.email || "",
    isPrimary: Boolean(row.is_primary),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeCheckIn(row) {
  return {
    id: row.id,
    userId: row.user_id,
    destination: row.destination,
    durationMinutes: row.duration_minutes,
    notes: row.notes || "",
    location: row.location || "",
    status: row.status,
    caseId: row.case_id || null,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
  };
}

function serializeCase(db, row) {
  const actions = db.prepare(`
    SELECT id, at, actor, label FROM audit_log
    WHERE case_id = ? ORDER BY at ASC, rowid ASC
  `).all(row.id);
  const chat = db.prepare(`
    SELECT id, from_label AS "from", sender_role AS senderRole, text, at FROM case_messages
    WHERE case_id = ? ORDER BY at ASC, rowid ASC
  `).all(row.id);
  return {
    id: row.id,
    userId: row.user_id || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    danger: row.danger,
    status: row.status,
    silent: Boolean(row.silent),
    profileName: row.profile_name,
    userPhone: row.user_phone || "",
    location: row.location,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    notes: row.notes || "",
    trustedContacts: JSON.parse(row.trusted_contacts),
    notificationChannels: JSON.parse(row.notification_channels),
    batteryPercent: row.battery_percent,
    locationConsent: Boolean(row.location_consent),
    recordingConsent: Boolean(row.recording_consent),
    evidenceConsent: Boolean(row.evidence_consent),
    responderId: row.responder_id || undefined,
    responderAction: row.responder_action,
    policeConfirmed: Boolean(row.police_confirmed),
    officialActionConfirmed: Boolean(row.official_action_confirmed),
    actions,
    chat,
  };
}

function serializeResponder(row) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    station: row.station,
    region: row.region,
    availability: row.availability,
    verified: Boolean(row.verified),
    kind: row.kind,
    officialId: row.official_id,
  };
}

function requireCaseNotResolved(row) {
  if (row.status === "resolved") fail(409, "This case is already resolved.");
}

function requireOperator(req, res, next) {
  if (req.user?.role !== "operator") {
    return res.status(403).json({ error: "Operator role is required for this action." });
  }
  return next();
}

function createSosCase(db, userRow, input = {}) {
  const settings = parseUserSettings(userRow.settings_json);
  const persistedNames = db.prepare(`
    SELECT name FROM trusted_contacts
    WHERE user_id = ? ORDER BY is_primary DESC, created_at ASC
  `).all(userRow.id).map((row) => row.name);

  let contacts;
  if (input.trustedContacts === undefined) {
    contacts = persistedNames;
  } else {
    contacts = requireStringArray(input.trustedContacts, "trustedContacts", new Set(persistedNames));
  }

  let channels;
  if (input.notificationChannels === undefined) {
    channels = ["push", "sms", "whatsapp"].filter((channel) => settings.notifyChannels[channel]);
  } else {
    channels = requireStringArray(input.notificationChannels, "notificationChannels", new Set(["push", "sms", "whatsapp"]));
  }

  const dangers = new Set(["Low", "Elevated", "High", "Critical"]);
  const defaultDanger = settings.defaultDangerLevel === "critical" ? "Critical" : "High";
  const danger = input.danger === undefined ? defaultDanger : input.danger;
  if (!dangers.has(danger)) fail(400, "danger is not supported.");

  const silent = input.silent === undefined ? settings.silentAlert : requireBoolean(input.silent, "silent");
  const locationConsent = input.locationConsent === undefined
    ? settings.consents.shareLocation
    : requireBoolean(input.locationConsent, "locationConsent");
  const recordingConsent = input.recordingConsent === undefined
    ? settings.consents.captureAudio
    : requireBoolean(input.recordingConsent, "recordingConsent");
  const evidenceConsent = input.evidenceConsent === undefined
    ? settings.consents.capturePhoto
    : requireBoolean(input.evidenceConsent, "evidenceConsent");

  const latitude = optionalNumberInRange(input.latitude, "latitude", -90, 90);
  const longitude = optionalNumberInRange(input.longitude, "longitude", -180, 180);
  const batteryPercent = optionalIntInRange(input.batteryPercent, "batteryPercent", 0, 100);
  const notes = optionalString(input.notes, "notes", 1000, "");
  const providedLocation = optionalString(input.location, "location", 200, "");
  const location = providedLocation || (
    latitude !== null && longitude !== null
      ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
      : "Location unavailable · live GPS not provided"
  );

  const createdAt = new Date().toISOString();
  const id = `RC-${createdAt.slice(2, 10).replaceAll("-", "")}-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  db.prepare(`
    INSERT INTO cases (
      id, user_id, created_at, updated_at, danger, status, silent, profile_name, user_phone,
      location, latitude, longitude, notes, trusted_contacts, notification_channels,
      battery_percent, location_consent, recording_consent, evidence_consent, responder_action
    ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Alert received')
  `).run(
    id,
    userRow.id,
    createdAt,
    createdAt,
    danger,
    Number(silent),
    userRow.name,
    userRow.phone || "",
    location,
    latitude,
    longitude,
    notes,
    JSON.stringify(contacts),
    JSON.stringify(channels),
    batteryPercent,
    Number(locationConsent),
    Number(recordingConsent),
    Number(evidenceConsent),
  );
  recordAudit(db, id, "RESCUE system", "RESCUE Alert created", userRow.id);
  recordAudit(db, id, "RESCUE system", silent
    ? "Control Team notification queued discreetly"
    : "Control Team notification queued", userRow.id);
  recordAudit(db, id, "RESCUE system", `Trusted-contact notification queued via ${channels.join(", ") || "no selected channels"}`, userRow.id);
  return serializeCase(db, readCaseRow(db, id));
}

function isAllowedOrigin(origin, req) {
  if (!origin) return true;
  const allowed = new Set(["http://127.0.0.1:5173", "http://localhost:5173"]);
  if (process.env.RESCUE_FRONTEND_URL) {
    try {
      allowed.add(new URL(process.env.RESCUE_FRONTEND_URL).origin);
    } catch {
      // ignore invalid configured frontend URL
    }
  }
  if (allowed.has(origin)) return true;
  const host = req.get("host");
  if (host) {
    try {
      if (new URL(origin).host === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function createApp({ databasePath: path = ":memory:" } = {}) {
  const db = createDatabase(path);
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        "img-src": ["'self'", "data:"],
      },
    },
  }));
  app.use(express.json({ limit: "24kb", strict: true }));
  app.use("/api", rateLimit({
    windowMs: 60_000,
    limit: 180,
    standardHeaders: true,
    legacyHeaders: false,
  }));
  app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (!isAllowedOrigin(origin, req)) {
      return res.status(403).json({ error: "Origin is not allowed." });
    }
    return next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", mode: "local-demo", externalIntegrations: false });
  });

  app.get("/api/resources", (_req, res) => {
    res.json(WOMEN_SAFETY_RESOURCES);
  });

  app.get("/api/auth/session", (req, res) => {
    const user = getSessionUser(db, req);
    res.json(user
      ? { authenticated: true, email: user.email, user }
      : { authenticated: false });
  });

  app.get("/api/auth/providers", (_req, res) => {
    res.json({ googleEnabled: googleSignInEnabled() });
  });

  app.get("/api/auth/google", (_req, res) => {
    if (!googleSignInEnabled()) {
      return res.status(503).json({ error: "Google sign-in is not configured on this server." });
    }
    const { state, url } = startGoogleAuthorization(db);
    setGoogleStateCookie(res, state);
    return res.redirect(url);
  });

  app.get("/api/auth/google/callback", async (req, res) => {
    setGoogleStateCookie(res, "", 0);
    if (typeof req.query.error === "string") {
      return res.redirect(googleFrontendRedirect("google_cancelled"));
    }
    try {
      if (!googleSignInEnabled()) {
        return res.redirect(googleFrontendRedirect("google_unavailable"));
      }
      const email = await completeGoogleAuthorization(db, req);
      const user = db.prepare("SELECT id, email, name, role FROM users WHERE email = ?").get(email);
      if (!user) return res.redirect(googleFrontendRedirect("google_account_unprovisioned"));

      const token = createSession(db, user.id, sessionDurationSeconds);
      setSessionCookie(res, token, sessionDurationSeconds);
      return res.redirect(googleFrontendRedirect());
    } catch (error) {
      console.error("Google sign-in callback failed:", error instanceof Error ? error.message : "unknown error");
      return res.redirect(googleFrontendRedirect("google_failed"));
    }
  });

  app.post("/api/auth/register", rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many registration attempts. Try again later." },
  }), async (req, res) => {
    const body = requireRecord(req.body);
    let name;
    let email;
    let role;
    try {
      name = normalizeName(body.name);
      email = normalizeEmail(body.email);
      role = normalizeRole(body.role, "member");
    } catch (error) {
      fail(400, error instanceof Error ? error.message : "Invalid registration input.");
    }
    if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
      fail(400, "Password must be between 8 and 128 characters.");
    }
    let user;
    try {
      user = await createUser(db, email, body.password, { name, role });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not create account.";
      if (/already exists/i.test(message)) fail(409, message);
      fail(400, message);
    }
    const token = createSession(db, user.id, sessionDurationSeconds);
    setSessionCookie(res, token, sessionDurationSeconds);
    recordAudit(db, null, user.name, `Account registered (${user.role})`, user.id);
    res.status(201).json({ authenticated: true, user });
  });

  app.post("/api/auth/login", rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many sign-in attempts. Try again later." },
  }), async (req, res) => {
    const body = requireRecord(req.body);
    if (typeof body.password !== "string" || body.password.length > 128) {
      fail(400, "Email or password is incorrect.");
    }
    let email;
    try {
      email = normalizeEmail(body.email);
    } catch {
      fail(400, "Email or password is incorrect.");
    }
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    const passwordMatches = await verifyPassword(user, body.password);
    if (!passwordMatches) fail(401, "Email or password is incorrect.");

    const token = createSession(db, user.id, sessionDurationSeconds);
    setSessionCookie(res, token, sessionDurationSeconds);
    res.json({
      authenticated: true,
      email: user.email,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  });

  app.post("/api/auth/logout", (req, res) => {
    const user = getSessionUser(db, req);
    if (user) {
      const token = getCookie(req, "rescue_session");
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSessionToken(token));
    }
    setSessionCookie(res, "", 0);
    res.json({ authenticated: false });
  });

  app.use("/api", (req, res, next) => {
    const user = getSessionUser(db, req);
    if (!user) return res.status(401).json({ error: "Sign in to continue." });
    req.user = user;
    return next();
  });

  app.get("/api/profile", (req, res) => {
    const row = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!row) fail(404, "User not found.");
    res.json(serializeProfile(row));
  });

  app.put("/api/profile", (req, res) => {
    const row = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!row) fail(404, "User not found.");
    const body = requireRecord(req.body);
    const currentSettings = parseUserSettings(row.settings_json);

    const name = body.name === undefined ? row.name : requireString(body.name, "name", 80);
    const phone = body.phone === undefined ? (row.phone || "") : optionalString(body.phone, "phone", 30, "");
    const safeWord = body.safeWord === undefined ? (row.safe_word || "") : optionalString(body.safeWord, "safeWord", 60, "");

    let tapPattern = currentSettings.tapPattern;
    if (body.tapPattern !== undefined) {
      if (body.tapPattern !== "3_taps" && body.tapPattern !== "5_taps") {
        fail(400, "tapPattern must be '3_taps' or '5_taps'.");
      }
      tapPattern = body.tapPattern;
    }

    const silentAlert = body.silentAlert === undefined
      ? currentSettings.silentAlert
      : requireBoolean(body.silentAlert, "silentAlert");

    let defaultDangerLevel = currentSettings.defaultDangerLevel;
    if (body.defaultDangerLevel !== undefined) {
      if (body.defaultDangerLevel !== "high" && body.defaultDangerLevel !== "critical") {
        fail(400, "defaultDangerLevel must be 'high' or 'critical'.");
      }
      defaultDangerLevel = body.defaultDangerLevel;
    }

    let notifyChannels = currentSettings.notifyChannels;
    if (body.notifyChannels !== undefined) {
      const nc = requireRecord(body.notifyChannels);
      notifyChannels = {
        push: nc.push === undefined ? currentSettings.notifyChannels.push : requireBoolean(nc.push, "notifyChannels.push"),
        sms: nc.sms === undefined ? currentSettings.notifyChannels.sms : requireBoolean(nc.sms, "notifyChannels.sms"),
        whatsapp: nc.whatsapp === undefined ? currentSettings.notifyChannels.whatsapp : requireBoolean(nc.whatsapp, "notifyChannels.whatsapp"),
      };
    }

    let consents = currentSettings.consents;
    if (body.consents !== undefined) {
      const c = requireRecord(body.consents);
      consents = {
        shareLocation: c.shareLocation === undefined ? currentSettings.consents.shareLocation : requireBoolean(c.shareLocation, "consents.shareLocation"),
        captureAudio: c.captureAudio === undefined ? currentSettings.consents.captureAudio : requireBoolean(c.captureAudio, "consents.captureAudio"),
        capturePhoto: c.capturePhoto === undefined ? currentSettings.consents.capturePhoto : requireBoolean(c.capturePhoto, "consents.capturePhoto"),
      };
    }

    let quickExitUrl = currentSettings.quickExitUrl;
    if (body.quickExitUrl !== undefined) {
      const candidate = optionalString(body.quickExitUrl, "quickExitUrl", 500, "");
      if (candidate && !/^https?:\/\//i.test(candidate) && !candidate.startsWith("/")) {
        fail(400, "quickExitUrl must be an http(s) URL or relative path.");
      }
      quickExitUrl = candidate;
    }

    const nextSettings = {
      tapPattern,
      silentAlert,
      defaultDangerLevel,
      notifyChannels,
      consents,
      quickExitUrl,
    };

    db.prepare(`
      UPDATE users SET name = ?, phone = ?, safe_word = ?, settings_json = ?
      WHERE id = ?
    `).run(name, phone, safeWord, JSON.stringify(nextSettings), req.user.id);
    recordAudit(db, null, name, "Safety profile updated", req.user.id);

    const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    res.json(serializeProfile(updated));
  });

  app.get("/api/contacts", (req, res) => {
    const rows = db.prepare(`
      SELECT * FROM trusted_contacts
      WHERE user_id = ?
      ORDER BY is_primary DESC, created_at ASC
    `).all(req.user.id);
    res.json(rows.map(serializeContact));
  });

  app.post("/api/contacts", (req, res) => {
    const body = requireRecord(req.body);
    const name = requireString(body.name, "name", 80);
    const phone = requireString(body.phone, "phone", 30);
    const relationship = requireString(body.relationship, "relationship", 50);
    let email = optionalString(body.email, "email", 254, "");
    if (email) {
      try {
        email = normalizeEmail(email);
      } catch (error) {
        fail(400, error instanceof Error ? error.message : "Enter a valid email address.");
      }
    }
    const isPrimary = body.isPrimary === undefined ? false : requireBoolean(body.isPrimary, "isPrimary");
    const id = randomUUID();
    const now = new Date().toISOString();

    if (isPrimary) {
      db.prepare("UPDATE trusted_contacts SET is_primary = 0 WHERE user_id = ?").run(req.user.id);
    }
    db.prepare(`
      INSERT INTO trusted_contacts (id, user_id, name, phone, relationship, email, is_primary, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, name, phone, relationship, email, Number(isPrimary), now, now);

    const row = db.prepare("SELECT * FROM trusted_contacts WHERE id = ?").get(id);
    res.status(201).json(serializeContact(row));
  });

  app.patch("/api/contacts/:id", (req, res) => {
    const existing = db.prepare("SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?")
      .get(req.params.id, req.user.id);
    if (!existing) fail(404, "Trusted contact not found.");

    const body = requireRecord(req.body);
    const name = body.name === undefined ? existing.name : requireString(body.name, "name", 80);
    const phone = body.phone === undefined ? existing.phone : requireString(body.phone, "phone", 30);
    const relationship = body.relationship === undefined ? existing.relationship : requireString(body.relationship, "relationship", 50);
    let email = existing.email;
    if (body.email !== undefined) {
      email = optionalString(body.email, "email", 254, "");
      if (email) {
        try {
          email = normalizeEmail(email);
        } catch (error) {
          fail(400, error instanceof Error ? error.message : "Enter a valid email address.");
        }
      }
    }
    const isPrimary = body.isPrimary === undefined
      ? Boolean(existing.is_primary)
      : requireBoolean(body.isPrimary, "isPrimary");

    if (isPrimary) {
      db.prepare("UPDATE trusted_contacts SET is_primary = 0 WHERE user_id = ? AND id != ?")
        .run(req.user.id, existing.id);
    }
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE trusted_contacts
      SET name = ?, phone = ?, relationship = ?, email = ?, is_primary = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(name, phone, relationship, email, Number(isPrimary), now, existing.id, req.user.id);

    const updated = db.prepare("SELECT * FROM trusted_contacts WHERE id = ?").get(existing.id);
    res.json(serializeContact(updated));
  });

  app.delete("/api/contacts/:id", (req, res) => {
    const result = db.prepare("DELETE FROM trusted_contacts WHERE id = ? AND user_id = ?")
      .run(req.params.id, req.user.id);
    if (result.changes === 0) fail(404, "Trusted contact not found.");
    res.json({ deleted: true, id: req.params.id });
  });

  app.get("/api/check-ins", (req, res) => {
    const rows = db.prepare(`
      SELECT * FROM check_ins
      WHERE user_id = ?
      ORDER BY created_at DESC
    `).all(req.user.id);
    res.json(rows.map(serializeCheckIn));
  });

  app.post("/api/check-ins", (req, res) => {
    const body = requireRecord(req.body);
    const destination = requireString(body.destination, "destination", 200);
    const durationMinutes = requireIntInRange(body.durationMinutes, "durationMinutes", 1, 1440);
    const notes = optionalString(body.notes, "notes", 500, "");
    const location = optionalString(body.location, "location", 200, "");
    const id = randomUUID();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + durationMinutes * 60_000).toISOString();

    db.prepare(`
      INSERT INTO check_ins (
        id, user_id, destination, duration_minutes, notes, location, status, case_id, expires_at, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, NULL)
    `).run(id, req.user.id, destination, durationMinutes, notes, location, expiresAt, createdAt, createdAt);
    recordAudit(db, null, req.user.name, `Safe-Walk timer started for ${destination} (${durationMinutes}m)`, req.user.id);

    const row = db.prepare("SELECT * FROM check_ins WHERE id = ?").get(id);
    res.status(201).json(serializeCheckIn(row));
  });

  app.post("/api/check-ins/:id/extend", (req, res) => {
    const row = db.prepare("SELECT * FROM check_ins WHERE id = ? AND user_id = ?")
      .get(req.params.id, req.user.id);
    if (!row) fail(404, "Check-in not found.");
    if (row.status !== "active") fail(409, "Only an active check-in can be extended.");

    const body = requireRecord(req.body);
    const addMinutes = requireIntInRange(body.addMinutes, "addMinutes", 1, 240);
    const nowMs = Date.now();
    const baseMs = Math.max(nowMs, Date.parse(row.expires_at) || nowMs);
    const expiresAt = new Date(baseMs + addMinutes * 60_000).toISOString();
    const updatedAt = new Date(nowMs).toISOString();
    const durationMinutes = row.duration_minutes + addMinutes;

    db.prepare(`
      UPDATE check_ins SET expires_at = ?, duration_minutes = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(expiresAt, durationMinutes, updatedAt, row.id, req.user.id);

    const updated = db.prepare("SELECT * FROM check_ins WHERE id = ?").get(row.id);
    res.json(serializeCheckIn(updated));
  });

  app.post("/api/check-ins/:id/complete", (req, res) => {
    const row = db.prepare("SELECT * FROM check_ins WHERE id = ? AND user_id = ?")
      .get(req.params.id, req.user.id);
    if (!row) fail(404, "Check-in not found.");
    if (row.status !== "active") fail(409, "Only an active check-in can be completed.");

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE check_ins SET status = 'safe', completed_at = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(now, now, row.id, req.user.id);
    recordAudit(db, null, req.user.name, `Safe-Walk completed safely: ${row.destination}`, req.user.id);

    const updated = db.prepare("SELECT * FROM check_ins WHERE id = ?").get(row.id);
    res.json(serializeCheckIn(updated));
  });

  app.post("/api/check-ins/:id/escalate", (req, res) => {
    const row = db.prepare("SELECT * FROM check_ins WHERE id = ? AND user_id = ?")
      .get(req.params.id, req.user.id);
    if (!row) fail(404, "Check-in not found.");
    if (row.status !== "active") fail(409, "Only an active check-in can be escalated.");

    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!userRow) fail(404, "User not found.");

    const escalationNotes = row.notes
      ? `Safe-Walk escalated (${row.destination}): ${row.notes}`
      : `Safe-Walk escalated for destination: ${row.destination}`;

    const createdCase = createSosCase(db, userRow, {
      location: row.location || row.destination,
      notes: escalationNotes,
    });
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE check_ins SET status = 'escalated', case_id = ?, completed_at = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(createdCase.id, now, now, row.id, req.user.id);
    recordAudit(db, createdCase.id, "RESCUE system", `Escalated from Safe-Walk check-in (${row.destination})`, req.user.id);

    const updatedCheckIn = db.prepare("SELECT * FROM check_ins WHERE id = ?").get(row.id);
    res.json({
      checkIn: serializeCheckIn(updatedCheckIn),
      case: serializeCase(db, readCaseRow(db, createdCase.id)),
    });
  });

  app.get("/api/cases", (req, res) => {
    const rows = req.user.role === "operator"
      ? db.prepare("SELECT * FROM cases ORDER BY created_at DESC").all()
      : db.prepare("SELECT * FROM cases WHERE user_id = ? ORDER BY created_at DESC").all(req.user.id);
    res.json(rows.map((row) => serializeCase(db, row)));
  });

  app.post("/api/cases", (req, res) => {
    const body = requireRecord(req.body);
    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!userRow) fail(404, "User not found.");
    const created = createSosCase(db, userRow, body);
    res.status(201).json(created);
  });

  app.patch("/api/cases/:id/telemetry", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    if (row.user_id !== req.user.id) {
      fail(403, "Only the case owner can update live telemetry.");
    }
    requireCaseNotResolved(row);
    const body = requireRecord(req.body);

    const latitude = body.latitude === undefined
      ? row.latitude
      : optionalNumberInRange(body.latitude, "latitude", -90, 90);
    const longitude = body.longitude === undefined
      ? row.longitude
      : optionalNumberInRange(body.longitude, "longitude", -180, 180);
    const batteryPercent = body.batteryPercent === undefined
      ? row.battery_percent
      : optionalIntInRange(body.batteryPercent, "batteryPercent", 0, 100);
    const notes = body.notes === undefined
      ? (row.notes || "")
      : optionalString(body.notes, "notes", 1000, "");
    let location = row.location;
    if (body.location !== undefined) {
      location = optionalString(body.location, "location", 200, row.location) || row.location;
    } else if (body.latitude !== undefined && body.longitude !== undefined && latitude !== null && longitude !== null) {
      location = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE cases SET location = ?, latitude = ?, longitude = ?, battery_percent = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(location, latitude, longitude, batteryPercent, notes, now, row.id);
    recordAudit(db, row.id, req.user.name, "Live telemetry updated", row.user_id);

    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.get("/api/responders", (_req, res) => {
    const rows = db.prepare("SELECT * FROM responders ORDER BY created_at ASC, name ASC").all();
    res.json(rows.map(serializeResponder));
  });

  app.post("/api/responders", requireOperator, (req, res) => {
    const body = requireRecord(req.body);
    const name = requireString(body.name, "name", 100);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO responders (id, name, role, station, region, availability, kind, official_id, verified, created_at)
      VALUES (?, ?, 'RESCUE Safety Officer', 'RESCUE Control Room', 'Central', 'Pending review', 'control', 'Pending', 0, ?)
    `).run(id, name, createdAt);
    recordAudit(db, null, req.user.name, `Responder profile created for review: ${name}`, req.user.id);
    res.status(201).json(serializeResponder(db.prepare("SELECT * FROM responders WHERE id = ?").get(id)));
  });

  app.post("/api/responders/:id/verify", requireOperator, (req, res) => {
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(req.params.id);
    if (!responder) fail(404, "Responder not found.");
    if (responder.verified) fail(409, "Responder profile is already verified.");
    const officialId = responder.official_id === "Pending" ? "RC-•••-NEW" : responder.official_id;
    const availability = responder.availability === "Pending review" ? "Available" : responder.availability;
    db.prepare("UPDATE responders SET verified = 1, official_id = ?, availability = ? WHERE id = ?")
      .run(officialId, availability, responder.id);
    recordAudit(db, null, req.user.name, `Responder profile verified: ${responder.name}`, req.user.id);
    res.json(serializeResponder(db.prepare("SELECT * FROM responders WHERE id = ?").get(responder.id)));
  });

  app.get("/api/audit", (req, res) => {
    const caseId = typeof req.query.caseId === "string" ? req.query.caseId : null;
    if (req.user.role === "operator") {
      const rows = caseId
        ? db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log WHERE case_id = ? ORDER BY at ASC, rowid ASC").all(caseId)
        : db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log ORDER BY at DESC, rowid DESC LIMIT 200").all();
      return res.json(rows);
    }

    if (caseId) {
      const row = readCaseRow(db, caseId);
      if (row.user_id !== req.user.id) {
        fail(403, "You do not have access to audit logs for this case.");
      }
      const rows = db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log WHERE case_id = ? ORDER BY at ASC, rowid ASC").all(caseId);
      return res.json(rows);
    }

    const rows = db.prepare(`
      SELECT id, case_id AS caseId, actor, label, at
      FROM audit_log
      WHERE user_id = ?
         OR case_id IN (SELECT id FROM cases WHERE user_id = ?)
      ORDER BY at DESC, rowid DESC
      LIMIT 200
    `).all(req.user.id, req.user.id);
    return res.json(rows);
  });

  app.post("/api/cases/:id/acknowledge", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (row.status !== "received") fail(409, "This alert has already been acknowledged.");
    const now = new Date().toISOString();
    db.prepare("UPDATE cases SET status = 'acknowledged', updated_at = ? WHERE id = ?").run(now, row.id);
    recordAudit(db, row.id, req.user.name, "Control Team acknowledged the alert", row.user_id);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/assign", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const body = requireRecord(req.body);
    const responderId = requireString(body.responderId, "responderId", 100);
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(responderId);
    if (!responder) fail(404, "Responder not found.");
    if (!responder.verified) fail(409, "Only verified responder profiles may be assigned.");
    const now = new Date().toISOString();
    const status = row.status === "received" ? "assigned" : row.status;
    db.prepare(`
      UPDATE cases SET responder_id = ?, responder_action = 'Assigned', status = ?,
      police_confirmed = 0, official_action_confirmed = ?, updated_at = ? WHERE id = ?
    `).run(responder.id, status, Number(responder.kind !== "police"), now, row.id);
    recordAudit(db, row.id, req.user.name, `${responder.name} assigned as ${responder.role}`, row.user_id);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-assignment", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const responder = row.responder_id
      ? db.prepare("SELECT * FROM responders WHERE id = ?").get(row.responder_id)
      : null;
    if (!responder || responder.kind !== "police" || !responder.verified) {
      fail(409, "A verified police profile must be assigned first.");
    }
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE cases SET police_confirmed = 1, official_action_confirmed = 1,
      responder_action = 'Assigned', updated_at = ? WHERE id = ?
    `).run(now, row.id);
    recordAudit(db, row.id, req.user.name, "Official police assignment confirmed (simulated)", row.user_id);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.patch("/api/cases/:id/responder-status", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (!row.responder_id) fail(409, "Assign a responder before changing status.");
    const body = requireRecord(req.body);
    const status = requireString(body.status, "status", 40);
    const allowed = new Set([
      "Alert received",
      "Reviewing case",
      "Calling user",
      "Dispatched",
      "En route",
      "Arrived",
      "Case in progress",
      "Case resolved",
    ]);
    if (!allowed.has(status)) fail(400, "Responder status is not supported.");
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(row.responder_id);
    if (responder.kind === "police" && !row.police_confirmed) {
      fail(409, "A verified official police assignment is required first.");
    }
    const isPolice = responder.kind === "police";
    let caseStatus = row.status;
    if (!isPolice && status === "Case in progress") caseStatus = "in-progress";
    if (!isPolice && status === "Case resolved") caseStatus = "resolved";
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE cases SET responder_action = ?, status = ?, official_action_confirmed = ?, updated_at = ?
      WHERE id = ?
    `).run(status, caseStatus, Number(!isPolice), now, row.id);
    recordAudit(db, row.id, req.user.name, `Responder status updated: ${status}${isPolice ? " (awaiting official confirmation)" : ""}`, row.user_id);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-status", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const responder = row.responder_id
      ? db.prepare("SELECT * FROM responders WHERE id = ?").get(row.responder_id)
      : null;
    if (!row.police_confirmed || !responder || responder.kind !== "police") {
      fail(409, "A verified official police assignment is required first.");
    }
    const caseStatus = row.responder_action === "Case in progress"
      ? "in-progress"
      : row.responder_action === "Case resolved"
        ? "resolved"
        : row.status;
    const now = new Date().toISOString();
    db.prepare("UPDATE cases SET official_action_confirmed = 1, status = ?, updated_at = ? WHERE id = ?")
      .run(caseStatus, now, row.id);
    recordAudit(db, row.id, req.user.name, `Official police status confirmed: ${row.responder_action} (simulated)`, row.user_id);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/messages", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    const isOperator = req.user.role === "operator";
    const isOwner = row.user_id === req.user.id;
    if (!isOperator && !isOwner) {
      fail(403, "You do not have access to post messages on this case.");
    }
    requireCaseNotResolved(row);
    const body = requireRecord(req.body);
    const text = requireString(body.text, "text", 2000);
    const senderRole = isOperator ? "operator" : "member";
    const fromLabel = isOperator ? "RESCUE Control Team" : req.user.name;
    const id = randomUUID();
    const at = new Date().toISOString();
    db.prepare("INSERT INTO case_messages (id, case_id, from_label, sender_role, text, at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, row.id, fromLabel, senderRole, text, at);
    recordAudit(db, row.id, isOperator ? req.user.name : req.user.name, isOperator ? "Control Team sent an in-app message" : "Member sent an in-app message", row.user_id);
    res.status(201).json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/close", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    const isOperator = req.user.role === "operator";
    const isOwner = row.user_id === req.user.id;
    if (!isOperator && !isOwner) {
      fail(403, "You do not have access to close this case.");
    }
    requireCaseNotResolved(row);
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE cases SET status = 'resolved', responder_action = 'Case resolved',
      updated_at = ? WHERE id = ?
    `).run(now, row.id);
    recordAudit(
      db,
      row.id,
      req.user.name,
      isOwner ? "Case safely ended by user" : "Case resolved by Control Team",
      row.user_id,
    );
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  const distDir = resolve(root, "..", "dist");
  const distIndex = resolve(distDir, "index.html");
  if (existsSync(distIndex)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "Request body is not valid JSON." });
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large." });
    console.error("RESCUE API error:", error);
    return res.status(500).json({ error: "The server could not complete the request." });
  });

  return { app, db };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app, db } = createApp({ databasePath });
  const server = app.listen(port, "127.0.0.1", () => {
    console.log(`RESCUE API listening on http://127.0.0.1:${port}`);
    console.log(`SQLite database: ${databasePath}`);
  });
  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
