import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { DatabaseSync } from "node:sqlite";
import { getCookie, getSessionUser, hashSessionToken, normalizeEmail, setSessionCookie, verifyPassword } from "./auth.mjs";
import {
  completeGoogleAuthorization,
  googleFrontendRedirect,
  googleSignInEnabled,
  setGoogleStateCookie,
  startGoogleAuthorization,
} from "./google-oauth.mjs";

const root = dirname(fileURLToPath(import.meta.url));
export const databasePath = process.env.RESCUE_DB_PATH || resolve(root, "data", "rescue-demo.sqlite");
const port = Number(process.env.RESCUE_API_PORT || 3001);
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

export function createDatabase(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      danger TEXT NOT NULL CHECK (danger IN ('Low', 'Elevated', 'High', 'Critical')),
      status TEXT NOT NULL CHECK (status IN ('received', 'acknowledged', 'assigned', 'in-progress', 'resolved')),
      silent INTEGER NOT NULL CHECK (silent IN (0, 1)),
      profile_name TEXT NOT NULL,
      location TEXT NOT NULL,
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
      FOREIGN KEY (responder_id) REFERENCES responders(id)
    );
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
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      case_id TEXT,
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
      text TEXT NOT NULL,
      at TEXT NOT NULL,
      FOREIGN KEY (case_id) REFERENCES cases(id)
    );
    CREATE INDEX IF NOT EXISTS messages_case_time ON case_messages(case_id, at);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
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
  `);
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

function recordAudit(db, caseId, actor, label) {
  const entry = {
    id: randomUUID(),
    caseId,
    actor,
    label,
    at: new Date().toISOString(),
  };
  db.prepare("INSERT INTO audit_log (id, case_id, actor, label, at) VALUES (?, ?, ?, ?, ?)")
    .run(entry.id, entry.caseId, entry.actor, entry.label, entry.at);
  return entry;
}

function readCaseRow(db, id) {
  const item = db.prepare("SELECT * FROM cases WHERE id = ?").get(id);
  if (!item) fail(404, "Case not found.");
  return item;
}

function serializeCase(db, row) {
  const actions = db.prepare(`
    SELECT id, at, actor, label FROM audit_log
    WHERE case_id = ? ORDER BY at ASC, rowid ASC
  `).all(row.id);
  const chat = db.prepare(`
    SELECT id, from_label AS "from", text, at FROM case_messages
    WHERE case_id = ? ORDER BY at ASC, rowid ASC
  `).all(row.id);
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    danger: row.danger,
    status: row.status,
    silent: Boolean(row.silent),
    profileName: row.profile_name,
    location: row.location,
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

export function createApp({ databasePath: path = ":memory:" } = {}) {
  const db = createDatabase(path);
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "24kb", strict: true }));
  app.use(rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  }));
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const origin = req.get("origin");
    if (origin && !new Set(["http://127.0.0.1:5173", "http://localhost:5173"]).has(origin)) {
      return res.status(403).json({ error: "This demo API only accepts the local Vite origin." });
    }
    return next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", mode: "local-demo", externalIntegrations: false });
  });

  app.get("/api/auth/session", (req, res) => {
    const user = getSessionUser(db, req);
    res.json(user ? { authenticated: true, email: user.email } : { authenticated: false });
  });

  app.get("/api/auth/providers", (_req, res) => {
    res.json({ googleEnabled: googleSignInEnabled() });
  });

  app.get("/api/auth/google", (req, res) => {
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
      const user = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email);
      if (!user) return res.redirect(googleFrontendRedirect("google_account_unprovisioned"));

      const token = randomBytes(32).toString("base64url");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + sessionDurationSeconds * 1000).toISOString();
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now.toISOString());
      db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
        .run(hashSessionToken(token), user.id, expiresAt, now.toISOString());
      setSessionCookie(res, token, sessionDurationSeconds);
      return res.redirect(googleFrontendRedirect());
    } catch (error) {
      console.error("Google sign-in callback failed:", error instanceof Error ? error.message : "unknown error");
      return res.redirect(googleFrontendRedirect("google_failed"));
    }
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

    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + sessionDurationSeconds * 1000).toISOString();
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now.toISOString());
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .run(hashSessionToken(token), user.id, expiresAt, now.toISOString());
    setSessionCookie(res, token, sessionDurationSeconds);
    res.json({ authenticated: true, email: user.email });
  });

  app.post("/api/auth/logout", (req, res) => {
    const user = getSessionUser(db, req);
    if (user) {
      const cookie = req.headers.cookie.split(";").map((part) => part.trim())
        .find((part) => part.startsWith("rescue_session="));
      const token = cookie?.slice("rescue_session=".length);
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

  app.get("/api/cases", (_req, res) => {
    const rows = db.prepare("SELECT * FROM cases ORDER BY created_at DESC").all();
    res.json(rows.map((row) => serializeCase(db, row)));
  });

  app.post("/api/cases", (req, res) => {
    const body = requireRecord(req.body);
    const dangers = new Set(["Low", "Elevated", "High", "Critical"]);
    const channels = requireStringArray(body.notificationChannels, "notificationChannels", new Set(["push", "sms", "whatsapp"]));
    const contacts = requireStringArray(body.trustedContacts, "trustedContacts", new Set([
      "Maya Chen",
      "Jordan Patel",
    ]));
    if (!dangers.has(body.danger)) fail(400, "danger is not supported.");
    const silent = requireBoolean(body.silent, "silent");
    const locationConsent = requireBoolean(body.locationConsent, "locationConsent");
    const recordingConsent = requireBoolean(body.recordingConsent, "recordingConsent");
    const evidenceConsent = requireBoolean(body.evidenceConsent, "evidenceConsent");
    const createdAt = new Date().toISOString();
    const id = `RC-${createdAt.slice(2, 10).replaceAll("-", "")}-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    db.prepare(`
      INSERT INTO cases (
        id, created_at, updated_at, danger, status, silent, profile_name, location,
        trusted_contacts, notification_channels, battery_percent, location_consent,
        recording_consent, evidence_consent, responder_action
      ) VALUES (?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'Alert received')
    `).run(
      id,
      createdAt,
      createdAt,
      body.danger,
      Number(silent),
      "Ava Morgan",
      "Demo location · live location not connected",
      JSON.stringify(contacts),
      JSON.stringify(channels),
      Number(locationConsent),
      Number(recordingConsent),
      Number(evidenceConsent),
    );
    recordAudit(db, id, "RESCUE system", "RESCUE Alert created");
    recordAudit(db, id, "RESCUE system", silent
      ? "Control Team notification queued discreetly (demo)"
      : "Control Team notification queued (demo)");
    recordAudit(db, id, "RESCUE system", `Trusted-contact notification queued via ${channels.join(", ") || "no selected channels"} (demo)`);
    res.status(201).json(serializeCase(db, readCaseRow(db, id)));
  });

  app.get("/api/responders", (_req, res) => {
    const rows = db.prepare("SELECT * FROM responders ORDER BY created_at ASC, name ASC").all();
    res.json(rows.map(serializeResponder));
  });

  app.post("/api/responders", (req, res) => {
    const body = requireRecord(req.body);
    const name = requireString(body.name, "name", 100);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO responders (id, name, role, station, region, availability, kind, official_id, verified, created_at)
      VALUES (?, ?, 'RESCUE Safety Officer', 'RESCUE Control Room', 'Central', 'Pending review', 'control', 'Pending', 0, ?)
    `).run(id, name, createdAt);
    recordAudit(db, null, "Authorized admin · demo", `Responder profile created for review: ${name}`);
    res.status(201).json(serializeResponder(db.prepare("SELECT * FROM responders WHERE id = ?").get(id)));
  });

  app.post("/api/responders/:id/verify", (req, res) => {
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(req.params.id);
    if (!responder) fail(404, "Responder not found.");
    if (responder.verified) fail(409, "Responder profile is already verified.");
    const officialId = responder.official_id === "Pending" ? "RC-•••-NEW" : responder.official_id;
    const availability = responder.availability === "Pending review" ? "Available" : responder.availability;
    db.prepare("UPDATE responders SET verified = 1, official_id = ?, availability = ? WHERE id = ?")
      .run(officialId, availability, responder.id);
    recordAudit(db, null, "Authorized admin · demo", `Responder profile marked verified (demo): ${responder.name}`);
    res.json(serializeResponder(db.prepare("SELECT * FROM responders WHERE id = ?").get(responder.id)));
  });

  app.get("/api/audit", (req, res) => {
    const caseId = typeof req.query.caseId === "string" ? req.query.caseId : null;
    const rows = caseId
      ? db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log WHERE case_id = ? ORDER BY at ASC, rowid ASC").all(caseId)
      : db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log ORDER BY at DESC, rowid DESC LIMIT 200").all();
    res.json(rows);
  });

  app.post("/api/cases/:id/acknowledge", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (row.status !== "received") fail(409, "This alert has already been acknowledged.");
    const now = new Date().toISOString();
    db.prepare("UPDATE cases SET status = 'acknowledged', updated_at = ? WHERE id = ?").run(now, row.id);
    recordAudit(db, row.id, "Jordan Lee · demo", "Control Team acknowledged the alert");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/assign", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const body = requireRecord(req.body);
    const responderId = requireString(body.responderId, "responderId", 100);
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(responderId);
    if (!responder) fail(404, "Responder not found.");
    if (!responder.verified) fail(409, "Only verified demo profiles may be assigned.");
    const now = new Date().toISOString();
    const status = row.status === "received" ? "assigned" : row.status;
    db.prepare(`
      UPDATE cases SET responder_id = ?, responder_action = 'Assigned', status = ?,
      police_confirmed = 0, official_action_confirmed = ?, updated_at = ? WHERE id = ?
    `).run(responder.id, status, Number(responder.kind !== "police"), now, row.id);
    recordAudit(db, row.id, "Jordan Lee · demo", `${responder.name} assigned as ${responder.role}`);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-assignment", (req, res) => {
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
    recordAudit(db, row.id, "Authorized admin · demo", "Official police assignment confirmed (simulated)");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.patch("/api/cases/:id/responder-status", (req, res) => {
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
    recordAudit(db, row.id, "Jordan Lee · demo", `Responder status updated: ${status}${isPolice ? " (awaiting official confirmation)" : ""}`);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-status", (req, res) => {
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
    recordAudit(db, row.id, "Authorized admin · demo", `Official police status confirmed: ${row.responder_action} (simulated)`);
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/messages", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const body = requireRecord(req.body);
    const text = requireString(body.text, "text", 2000);
    const id = randomUUID();
    const at = new Date().toISOString();
    db.prepare("INSERT INTO case_messages (id, case_id, from_label, text, at) VALUES (?, ?, ?, ?, ?)")
      .run(id, row.id, "RESCUE Control Team · demo", text, at);
    recordAudit(db, row.id, "Jordan Lee · demo", "Sent an in-app message (demo)");
    res.status(201).json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/close", (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE cases SET status = 'resolved', responder_action = 'Case resolved',
      updated_at = ? WHERE id = ?
    `).run(now, row.id);
    recordAudit(db, row.id, "User · demo", "Case safely ended by user");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "Request body is not valid JSON." });
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large." });
    console.error("RESCUE demo API error:", error);
    return res.status(500).json({ error: "The local demo API could not complete the request." });
  });

  return { app, db };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app, db } = createApp({ databasePath });
  const server = app.listen(port, "127.0.0.1", () => {
    console.log(`RESCUE demo API listening on http://127.0.0.1:${port}`);
    console.log(`SQLite database: ${databasePath}`);
    console.log("Demo only: no outbound notifications, live location, calls, recording, or official emergency integrations.");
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
