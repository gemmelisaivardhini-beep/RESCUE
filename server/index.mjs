import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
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
  getSessionToken,
  getSessionUser,
  hashSessionToken,
  normalizeEmail,
  normalizeName,
  normalizeRole,
  restorePaderuOperator,
  sessionPortal,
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
import { readFirebaseWebConfig, verifyFirebaseGoogleToken } from "./firebase-auth.mjs";
import { createVoiceService, readVoiceConfig } from "./voice.mjs";
import stations from "../src/asr-stations.json" with { type: "json" };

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
      firebase_uid TEXT,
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
    CREATE TABLE IF NOT EXISTS operator_case_reads (
      operator_id TEXT NOT NULL,
      case_id TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (operator_id, case_id),
      FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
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
    CREATE TABLE IF NOT EXISTS google_identities (
      subject TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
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
  ensureColumn(db, "users", "firebase_uid", "TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL");
  ensureColumn(db, "oauth_states", "link_session_hash", "TEXT");
  ensureColumn(db, "sessions", "operating_station", "TEXT");

  ensureColumn(db, "cases", "user_id", "TEXT");
  ensureColumn(db, "cases", "user_phone", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cases", "notes", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cases", "latitude", "REAL");
  ensureColumn(db, "cases", "longitude", "REAL");
  ensureColumn(db, "cases", "trusted_contact_details", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "cases", "assignment_accepted_at", "TEXT");
  ensureColumn(db, "cases", "assignment_accepted_by", "TEXT");
  ensureColumn(db, "responders", "phone", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "responders", "contact_email", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "responders", "operator_user_id", "TEXT");

  ensureColumn(db, "case_messages", "sender_role", "TEXT NOT NULL DEFAULT 'operator'");
  ensureColumn(db, "audit_log", "user_id", "TEXT");
  ensureColumn(db, "check_ins", "checkin_pin_salt", "TEXT");
  ensureColumn(db, "check_ins", "checkin_pin_hash", "TEXT");
  ensureColumn(db, "check_ins", "next_check_at", "TEXT");
  ensureColumn(db, "check_ins", "last_check_at", "TEXT");
  ensureColumn(db, "check_ins", "voice_consent", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "check_ins", "voice_phone", "TEXT");
  ensureColumn(db, "check_ins", "voice_language", "TEXT NOT NULL DEFAULT 'en'");
  db.exec(`CREATE TABLE IF NOT EXISTS journey_call_attempts (
    id TEXT PRIMARY KEY,
    check_in_id TEXT NOT NULL REFERENCES check_ins(id),
    scheduled_for TEXT NOT NULL,
    call_sid TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(check_in_id, scheduled_for)
  )`);

  return db;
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
    userName: row.user_name || undefined,
    userPhone: row.user_phone || undefined,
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
    nextCheckAt: row.next_check_at || null,
    lastCheckAt: row.last_check_at || null,
    requiresPasscode: Boolean(row.checkin_pin_hash),
    voiceCallsEnabled: Boolean(row.voice_consent),
    voicePhone: row.voice_phone || null,
    lastCallStatus: row.last_call_status || null,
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
  const assignedAccount = row.responder_id
    ? db.prepare(`SELECT 1 FROM responders JOIN users ON users.id = responders.operator_user_id
        WHERE responders.id = ? AND users.role = 'operator'`).get(row.responder_id)
    : null;
  const assignedResponder = row.responder_id
    ? db.prepare(`SELECT id, name, role, station, region, availability, verified, kind, official_id, phone, contact_email
        FROM responders WHERE id = ?`).get(row.responder_id)
    : null;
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
    trustedContactDetails: JSON.parse(row.trusted_contact_details || "[]"),
    notificationChannels: JSON.parse(row.notification_channels),
    batteryPercent: row.battery_percent,
    locationConsent: Boolean(row.location_consent),
    recordingConsent: Boolean(row.recording_consent),
    evidenceConsent: Boolean(row.evidence_consent),
    responderId: row.responder_id || undefined,
    assignedResponder: assignedResponder ? serializeResponder(assignedResponder) : null,
    assignmentHasOperatorAccount: Boolean(assignedAccount),
    assignmentAcceptedAt: row.assignment_accepted_at || null,
    assignmentAcceptedBy: row.assignment_accepted_by || null,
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
    phone: row.phone || "",
    contactEmail: row.contact_email || "",
    operatorUserId: row.operator_user_id || undefined,
    operatorEmail: row.operator_email || undefined,
  };
}

function requireCaseNotResolved(row) {
  if (row.status === "resolved") fail(409, "This case is already resolved.");
}

function requireStation(station) {
  if (typeof station !== "string" || !Object.hasOwn(stations, station)) {
    fail(400, "Select a police station in ASR district.");
  }
  return station;
}

function requireOperator(req, res, next) {
  if (req.user?.role !== "operator") {
    return res.status(403).json({ error: "Operator role is required for this action." });
  }
  return next();
}

function requireMember(req, res, next) {
  if (req.user?.role !== "member") {
    return res.status(403).json({ error: "Sign in with a user account to use personal safety features." });
  }
  return next();
}

function createRescueAlertCase(db, userRow, input = {}) {
  const settings = parseUserSettings(userRow.settings_json);
  const persistedContacts = db.prepare(`
    SELECT id, name, phone, relationship, email, is_primary FROM trusted_contacts
    WHERE user_id = ? ORDER BY is_primary DESC, created_at ASC
  `).all(userRow.id);
  const persistedNames = persistedContacts.map((row) => row.name);

  let selectedContacts;
  if (input.trustedContactIds !== undefined) {
    const contactIds = requireStringArray(
      input.trustedContactIds,
      "trustedContactIds",
      new Set(persistedContacts.map((contact) => contact.id)),
    );
    selectedContacts = persistedContacts.filter((contact) => contactIds.includes(contact.id));
  } else if (input.trustedContacts === undefined) {
    selectedContacts = persistedContacts;
  } else {
    const names = requireStringArray(
      input.trustedContacts,
      "trustedContacts",
      new Set(persistedNames),
    );
    selectedContacts = persistedContacts.filter((contact) => names.includes(contact.name));
  }
  const contacts = selectedContacts.map((contact) => contact.name);
  const contactDetails = selectedContacts.map((contact) => ({
      name: contact.name,
      phone: contact.phone,
      relationship: contact.relationship,
      email: contact.email || "",
      isPrimary: Boolean(contact.is_primary),
    }));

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
      location, latitude, longitude, notes, trusted_contacts, trusted_contact_details, notification_channels,
      battery_percent, location_consent, recording_consent, evidence_consent, responder_action
    ) VALUES (?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Alert received')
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
    JSON.stringify(contactDetails),
    JSON.stringify(channels),
    batteryPercent,
    Number(locationConsent),
    Number(recordingConsent),
    Number(evidenceConsent),
  );
  recordAudit(db, id, "RESCUE system", "RESCUE Alert created", userRow.id);
  recordAudit(db, id, "RESCUE system", "Case available in local Control Room (demo only)", userRow.id);
  recordAudit(db, id, "RESCUE system", `Trusted-contact delivery unavailable; preferences recorded only (${channels.join(", ") || "no channels selected"})`, userRow.id);
  return serializeCase(db, readCaseRow(db, id));
}

function createRealtimeHub(db) {
  const clients = new Set();

  function send(client, event, data = {}) {
    if (client.closed || client.res.writableEnded || client.res.destroyed) return;
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  return {
    subscribe(user, req, res) {
      const client = { userId: user.id, role: user.role, req, res, closed: false, heartbeat: null };
      clients.add(client);
      send(client, "connected", { at: new Date().toISOString() });
      client.heartbeat = setInterval(() => {
        const current = getSessionUser(db, req);
        if (!current || current.id !== client.userId || current.role !== client.role) {
          res.end();
          return;
        }
        send(client, "ping", { at: new Date().toISOString() });
      }, 25_000);

      return () => {
        if (client.closed) return;
        client.closed = true;
        clearInterval(client.heartbeat);
        clients.delete(client);
      };
    },
    publish({ userId, includeOperators = true, reason = "workspace-updated" }) {
      for (const client of clients) {
        if (client.userId === userId || (includeOperators && client.role === "operator")) {
          send(client, "workspace", { reason, at: new Date().toISOString() });
        }
      }
    },
    close() {
      for (const client of clients) {
        send(client, "server-closing");
        client.res.end();
        client.closed = true;
        clearInterval(client.heartbeat);
      }
      clients.clear();
    },
  };
}

function expireDueCheckIns(db, now = new Date()) {
  const nowIso = now.toISOString();
  const missedBefore = new Date(now.getTime() - 2 * 60_000).toISOString();
  const due = db.prepare(`
    SELECT check_ins.*, users.id AS owner_id, users.name AS owner_name, users.phone AS owner_phone,
      users.settings_json AS owner_settings_json
    FROM check_ins
    JOIN users ON users.id = check_ins.user_id
    WHERE check_ins.status = 'active' AND (check_ins.expires_at <= ? OR (check_ins.next_check_at IS NOT NULL AND check_ins.next_check_at <= ?))
    ORDER BY check_ins.expires_at ASC
  `).all(nowIso, missedBefore);

  const escalated = [];
  for (const checkIn of due) {
    db.exec("BEGIN IMMEDIATE");
    try {
    const current = db.prepare("SELECT status, expires_at, next_check_at FROM check_ins WHERE id = ?").get(checkIn.id);
    if (!current || current.status !== "active" || (current.expires_at > nowIso && (!current.next_check_at || current.next_check_at > missedBefore))) {
      db.exec("COMMIT");
      continue;
    }
    const user = {
      id: checkIn.owner_id,
      name: checkIn.owner_name,
      phone: checkIn.owner_phone,
      settings_json: checkIn.owner_settings_json,
    };
    const reason = current.next_check_at && current.next_check_at <= missedBefore ? "Journey check-in missed" : "Safe-Walk timer expired";
    const notes = checkIn.notes
      ? `${reason} (${checkIn.destination}): ${checkIn.notes}`
      : `${reason} for destination: ${checkIn.destination}`;
    const createdCase = createRescueAlertCase(db, user, {
      location: checkIn.location || checkIn.destination,
      notes,
    });
    db.prepare(`
      UPDATE check_ins
      SET status = 'escalated', case_id = ?, completed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'active'
    `).run(createdCase.id, nowIso, nowIso, checkIn.id);
    recordAudit(db, createdCase.id, "RESCUE system", `${reason} (${checkIn.destination})`, user.id);
    escalated.push({ userId: user.id, checkInId: checkIn.id, caseId: createdCase.id });
    db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return escalated;
}

function isAllowedOrigin(origin, req) {
  if (!origin) return true;
  const allowed = new Set([
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:5174",
    "http://localhost:5174",
  ]);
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

export function createApp({
  databasePath: path = ":memory:",
  enableBackgroundJobs = false,
  voiceConfig = readVoiceConfig(),
  voiceClient,
  firebaseWebConfig = readFirebaseWebConfig(),
  firebaseAuthEnabled = Boolean(firebaseWebConfig),
  firebaseTokenVerifier = verifyFirebaseGoogleToken,
} = {}) {
  const db = createDatabase(path);
  const app = express();
  const realtime = createRealtimeHub(db);

  function publishWorkspace(userId, reason, includeOperators = true) {
    realtime.publish({ userId, reason, includeOperators });
  }
  const voice = createVoiceService({ db, config: voiceConfig, client: voiceClient, onUpdate: publishWorkspace });

  function sweepExpiredCheckIns() {
    const escalated = expireDueCheckIns(db);
    for (const item of escalated) {
      publishWorkspace(item.userId, "safe-walk-expired");
    }
    return escalated;
  }

  const backgroundSweep = enableBackgroundJobs
    ? setInterval(() => {
      try {
        sweepExpiredCheckIns();
        void voice.callDueJourneys().catch(() => console.error("Journey call scheduling failed."));
      } catch (error) { console.error("Safe-Walk expiry failed:", error); }
    }, 1_000)
    : null;
  if (enableBackgroundJobs) sweepExpiredCheckIns();

  app.disable("x-powered-by");
  // Render terminates HTTPS immediately upstream of Express.
  if (process.env.RENDER === "true") app.set("trust proxy", 1);
  app.use(helmet({
    crossOriginOpenerPolicy: { policy: firebaseAuthEnabled ? "same-origin-allow-popups" : "same-origin" },
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        "script-src": ["'self'", ...(firebaseAuthEnabled ? ["https://apis.google.com"] : [])],
        "img-src": ["'self'", "data:"],
        "connect-src": [
          "'self'",
          "https://identitytoolkit.googleapis.com",
          "https://securetoken.googleapis.com",
          "https://www.googleapis.com",
        ],
        "frame-src": [
          "'self'",
          ...(firebaseAuthEnabled && firebaseWebConfig
            ? [`https://${firebaseWebConfig.authDomain}`]
            : []),
        ],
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
    res.json({ status: "ok", mode: "local-demo", externalIntegrations: voice.enabled });
  });

  app.get("/api/resources", (_req, res) => {
    res.json(WOMEN_SAFETY_RESOURCES);
  });

  // Only these signed provider callbacks should be exposed by an HTTPS reverse proxy.
  app.use("/api/voice", voice.router);

  app.get("/api/auth/session", (req, res) => {
    const user = getSessionUser(db, req);
    res.json(user
      ? { authenticated: true, email: user.email, user }
      : { authenticated: false });
  });

  app.get("/api/auth/providers", (_req, res) => {
    res.json({
      googleEnabled: googleSignInEnabled(),
      firebaseEnabled: firebaseAuthEnabled,
      firebaseConfig: firebaseAuthEnabled ? firebaseWebConfig : undefined,
    });
  });

  app.get("/api/auth/google", (_req, res) => {
    if (!googleSignInEnabled()) {
      return res.status(503).json({ error: "Google sign-in is not configured on this server." });
    }
    const { state, url } = startGoogleAuthorization(db);
    setGoogleStateCookie(res, state);
    return res.redirect(url);
  });

  app.get("/api/auth/google/link", (req, res) => {
    const user = getSessionUser(db, req);
    if (!user || user.role !== "member") return res.status(403).json({ error: "Sign in with a user account before linking Google." });
    if (!googleSignInEnabled()) return res.status(503).json({ error: "Google sign-in is not configured on this server." });
    const { state, url } = startGoogleAuthorization(db, hashSessionToken(getCookie(req, "rescue_session")));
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
      const identity = await completeGoogleAuthorization(db, req);
      const linked = db.prepare(`SELECT users.id, users.email, users.name, users.role FROM google_identities
        JOIN users ON users.id = google_identities.user_id WHERE google_identities.subject = ?`).get(identity.subject);
      const emailAccount = db.prepare("SELECT id, email, name, role FROM users WHERE email = ?").get(identity.email);
      if (emailAccount?.role === "operator" || linked?.role === "operator") return res.redirect(googleFrontendRedirect("google_member_only"));
      let user = linked;
      if (identity.linkSessionHash) {
        const member = db.prepare(`SELECT users.id, users.email, users.name, users.role FROM sessions JOIN users ON users.id = sessions.user_id
          WHERE sessions.token_hash = ? AND sessions.expires_at > ?`).get(identity.linkSessionHash, new Date().toISOString());
        if (!member || member.role !== "member") return res.redirect(googleFrontendRedirect("google_link_expired"));
        if ((linked && linked.id !== member.id) || (emailAccount && emailAccount.id !== member.id)) return res.redirect(googleFrontendRedirect("google_link_conflict"));
        const otherIdentity = db.prepare("SELECT subject FROM google_identities WHERE user_id = ?").get(member.id);
        if (otherIdentity && otherIdentity.subject !== identity.subject) return res.redirect(googleFrontendRedirect("google_link_conflict"));
        db.prepare("INSERT OR IGNORE INTO google_identities (subject, user_id, created_at) VALUES (?, ?, ?)").run(identity.subject, member.id, new Date().toISOString());
        user = member;
      } else if (!user) {
        if (emailAccount) return res.redirect(googleFrontendRedirect("google_link_required"));
        user = await createUser(db, identity.email, randomBytes(32).toString("base64url"), { name: identity.name || identity.email.split("@")[0].slice(0, 80), role: "member" });
        db.prepare("INSERT INTO google_identities (subject, user_id, created_at) VALUES (?, ?, ?)").run(identity.subject, user.id, new Date().toISOString());
        recordAudit(db, null, user.name, "Account registered with Google (member)", user.id);
      }

      const token = createSession(db, user.id, sessionDurationSeconds);
      setSessionCookie(res, token, sessionDurationSeconds);
      if (identity.linkSessionHash) {
        const destination = new URL(googleFrontendRedirect());
        destination.searchParams.set("authNotice", "google_linked");
        return res.redirect(destination.toString());
      }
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
    if (role !== "member") fail(403, "Operator accounts must be provisioned by an administrator.");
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
    if (body.requiredRole !== undefined && body.requiredRole !== "operator" && body.requiredRole !== "member") {
      fail(400, "Unsupported sign-in type.");
    }
    const requiredRole = body.requiredRole ?? "member";
    let email;
    try {
      email = normalizeEmail(body.email, { allowLocalOperator: true });
    } catch {
      fail(400, "Email or password is incorrect.");
    }
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    const passwordMatches = await verifyPassword(user, body.password);
    if (!passwordMatches) fail(401, "Email or password is incorrect.");
    if (requiredRole === "operator" && user.role !== "operator") {
      fail(403, "This account does not have Control Room access.");
    }
    if (requiredRole === "member" && user.role !== "member") {
      fail(403, "This sign-in is for users only. Control Room operators must use the Control Room sign-in.");
    }

    // Station is session context for the shared queue, never an authentication factor.
    const station = user.role === "operator" ? requireStation(body.station === undefined ? "Paderu" : body.station) : null;
    const token = createSession(db, user.id, sessionDurationSeconds, station);
    setSessionCookie(res, token, sessionDurationSeconds, user.role);
    res.json({
      authenticated: true,
      email: user.email,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        ...(station && { station }),
      },
    });
  });

  async function readFirebaseIdentity(req) {
    const body = requireRecord(req.body);
    const idToken = requireString(body.idToken, "idToken", 10_000);
    let identity;
    try {
      identity = await firebaseTokenVerifier(idToken);
    } catch (error) {
      if (
        error
        && typeof error === "object"
        && ["auth/argument-error", "auth/id-token-expired", "auth/invalid-id-token"].includes(error.code)
      ) {
        fail(401, "Google sign-in could not be verified. Please try again.");
      }
      throw error;
    }
    if (
      !identity
      || identity.provider !== "google.com"
      || identity.emailVerified !== true
      || typeof identity.uid !== "string"
      || !identity.uid
      || identity.uid.length > 128
    ) {
      fail(401, "A verified Google account is required.");
    }
    let email;
    try {
      email = normalizeEmail(identity.email);
    } catch {
      fail(401, "Google did not provide a valid verified email address.");
    }
    const name = typeof identity.name === "string" && identity.name.trim()
      ? identity.name.trim().slice(0, 80)
      : email.split("@")[0].slice(0, 80);
    return { uid: identity.uid, email, name };
  }

  app.post("/api/auth/firebase", rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many Google sign-in attempts. Try again later." },
  }), async (req, res) => {
    if (!firebaseAuthEnabled) fail(503, "Firebase Google sign-in is not configured on this server.");
    const identity = await readFirebaseIdentity(req);
    let user = db.prepare("SELECT id, email, name, role FROM users WHERE firebase_uid = ?").get(identity.uid);
    let created = false;
    if (!user) {
      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(identity.email);
      if (existing) {
        fail(409, "This email already has a RESCUE account. Sign in with its password, then link Google in Settings.");
      }
      try {
        user = await createUser(db, identity.email, randomBytes(32).toString("base64url"), {
          name: identity.name,
          role: "member",
          firebaseUid: identity.uid,
        });
        created = true;
      } catch (error) {
        const linked = db.prepare("SELECT id, email, name, role FROM users WHERE firebase_uid = ?").get(identity.uid);
        if (!linked) {
          if (error instanceof Error && /already exists/i.test(error.message)) {
            fail(409, "This email already has a RESCUE account. Sign in with its password, then link Google in Settings.");
          }
          throw error;
        }
        user = linked;
      }
    }
    if (user.role !== "member") fail(403, "Google sign-in is for member accounts only.");
    if (created) recordAudit(db, null, user.name, "Account registered with Firebase Google (member)", user.id);
    const token = createSession(db, user.id, sessionDurationSeconds);
    setSessionCookie(res, token, sessionDurationSeconds);
    res.status(created ? 201 : 200).json({
      authenticated: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  app.post("/api/auth/firebase/link", rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many Google account-linking attempts. Try again later." },
  }), async (req, res) => {
    if (!firebaseAuthEnabled) fail(503, "Firebase Google sign-in is not configured on this server.");
    const user = getSessionUser(db, req);
    if (!user || user.role !== "member") fail(403, "Sign in with a member account before linking Google.");
    const identity = await readFirebaseIdentity(req);
    if (identity.email !== user.email) {
      fail(409, "Sign in with a verified Google account that uses the same email address as this RESCUE account.");
    }
    const linkedIdentity = db.prepare("SELECT id FROM users WHERE firebase_uid = ?").get(identity.uid);
    if (linkedIdentity && linkedIdentity.id !== user.id) {
      fail(409, "This Google account is already linked to another RESCUE account.");
    }
    const current = db.prepare("SELECT firebase_uid FROM users WHERE id = ?").get(user.id);
    if (current.firebase_uid && current.firebase_uid !== identity.uid) {
      fail(409, "A different Google account is already linked to this RESCUE account.");
    }
    db.prepare("UPDATE users SET firebase_uid = ? WHERE id = ?").run(identity.uid, user.id);
    res.json({ linked: true });
  });

  app.post("/api/auth/logout", (req, res) => {
    const user = getSessionUser(db, req);
    if (user) {
      const token = getSessionToken(req);
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSessionToken(token));
    }
    setSessionCookie(res, "", 0, sessionPortal(req));
    res.json({ authenticated: false });
  });

  app.use("/api", (req, res, next) => {
    const user = getSessionUser(db, req);
    if (!user) return res.status(401).json({ error: "Sign in to continue." });
    req.user = user;
    req.auditActor = user.station ? `${user.name} · RESCUE / ${user.station}` : user.name;
    return next();
  });

  app.patch("/api/auth/station", requireOperator, (req, res) => {
    const station = requireStation(requireRecord(req.body).station);
    db.prepare("UPDATE sessions SET operating_station = ? WHERE token_hash = ? AND user_id = ?")
      .run(station, hashSessionToken(getSessionToken(req)), req.user.id);
    publishWorkspace(req.user.id, "station-changed", false);
    res.json({ station });
  });

  app.get("/api/events", (req, res) => {
    res.status(200);
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders?.();
    const unsubscribe = realtime.subscribe(req.user, req, res);
    req.on("close", unsubscribe);
  });

  app.get("/api/profile", (req, res) => {
    const row = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!row) fail(404, "User not found.");
    res.json({ ...serializeProfile(row), station: req.user.station });
  });

  app.get("/api/voice", (_req, res) => res.json({ configured: voice.enabled }));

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

    const updated = serializeProfile(db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id));
    publishWorkspace(req.user.id, "profile-updated", false);
    res.json(updated);
  });

  app.use("/api/contacts", requireMember);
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
    publishWorkspace(req.user.id, "trusted-circle-updated", false);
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
    publishWorkspace(req.user.id, "trusted-circle-updated", false);
    res.json(serializeContact(updated));
  });

  app.delete("/api/contacts/:id", (req, res) => {
    const result = db.prepare("DELETE FROM trusted_contacts WHERE id = ? AND user_id = ?")
      .run(req.params.id, req.user.id);
    if (result.changes === 0) fail(404, "Trusted contact not found.");
    publishWorkspace(req.user.id, "trusted-circle-updated", false);
    res.json({ deleted: true, id: req.params.id });
  });

  app.get("/api/check-ins", (req, res) => {
    sweepExpiredCheckIns();
    const lastStatus = `(SELECT status FROM journey_call_attempts a WHERE a.check_in_id = check_ins.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS last_call_status`;
    const rows = req.user.role === "operator"
      ? db.prepare(`SELECT check_ins.*, users.name AS user_name, users.phone AS user_phone, ${lastStatus} FROM check_ins JOIN users ON users.id = check_ins.user_id ORDER BY check_ins.created_at DESC`).all()
      : db.prepare(`SELECT check_ins.*, ${lastStatus} FROM check_ins WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC`).all(req.user.id);
    res.json(rows.map(serializeCheckIn));
  });

  app.post("/api/check-ins", requireMember, (req, res) => {
    sweepExpiredCheckIns();
    if (db.prepare("SELECT 1 FROM check_ins WHERE user_id = ? AND status = 'active'").get(req.user.id)) {
      fail(409, "Finish your active Safe-Walk before starting another.");
    }
    const body = requireRecord(req.body);
    const destination = requireString(body.destination, "destination", 200);
    const durationMinutes = requireIntInRange(body.durationMinutes, "durationMinutes", 1, 1440);
    const notes = optionalString(body.notes, "notes", 500, "");
    const location = optionalString(body.location, "location", 200, "");
    const passcode = body.passcode;
    if (passcode !== undefined && (typeof passcode !== "string" || !/^\d{6}$/.test(passcode))) {
      fail(400, "Journey passcode must be exactly 6 digits.");
    }
    const voiceConsent = body.voiceConsent === undefined ? false : requireBoolean(body.voiceConsent, "voiceConsent");
    let voicePhone = null;
    let voiceLanguage = "en";
    if (voiceConsent) {
      if (!voice.enabled) fail(503, "Automatic calls are not configured.");
      if (!passcode) fail(400, "A journey passcode is required for automatic calls.");
      voicePhone = requireString(body.voicePhone, "voicePhone", 16);
      if (!/^\+[1-9]\d{7,14}$/.test(voicePhone)) fail(400, "Enter a phone number with country code, such as +919876543210.");
      if (body.voiceLanguage !== undefined && body.voiceLanguage !== "en" && body.voiceLanguage !== "te") fail(400, "Voice language is not supported.");
      voiceLanguage = body.voiceLanguage || "en";
    }
    const pinSalt = passcode ? randomBytes(16).toString("hex") : null;
    const pinHash = passcode ? scryptSync(passcode, pinSalt, 32).toString("hex") : null;
    const id = randomUUID();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + durationMinutes * 60_000).toISOString();
    const nextCheckAt = passcode ? new Date(now.getTime() + 10 * 60_000).toISOString() : null;

    db.prepare(`
      INSERT INTO check_ins (
        id, user_id, destination, duration_minutes, notes, location, status, case_id, expires_at, created_at, updated_at, completed_at, checkin_pin_salt, checkin_pin_hash, next_check_at, voice_consent, voice_phone, voice_language
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, destination, durationMinutes, notes, location, expiresAt, createdAt, createdAt, pinSalt, pinHash, nextCheckAt, Number(voiceConsent), voicePhone, voiceLanguage);
    recordAudit(db, null, req.user.name, `Safe-Walk timer started for ${destination} (${durationMinutes}m)`, req.user.id);

    const row = db.prepare("SELECT * FROM check_ins WHERE id = ?").get(id);
    publishWorkspace(req.user.id, "safe-walk-started");
    res.status(201).json(serializeCheckIn(row));
  });

  app.post("/api/check-ins/:id/verify", requireMember, rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: "Too many passcode attempts. Try again later." } }), (req, res) => {
    sweepExpiredCheckIns();
    const row = db.prepare("SELECT * FROM check_ins WHERE id = ? AND user_id = ?").get(req.params.id, req.user.id);
    if (!row) fail(404, "Journey not found.");
    if (row.status !== "active" || !row.checkin_pin_hash) fail(409, "This journey does not have an active passcode check-in.");
    const body = requireRecord(req.body);
    if (typeof body.passcode !== "string" || !/^\d{6}$/.test(body.passcode)) fail(400, "Enter your six-digit journey passcode.");
    const actual = scryptSync(body.passcode, row.checkin_pin_salt, 32);
    const expected = Buffer.from(row.checkin_pin_hash, "hex");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail(403, "Incorrect journey passcode.");
    const now = new Date();
    const at = now.toISOString();
    const next = new Date(now.getTime() + 10 * 60_000).toISOString();
    db.prepare("UPDATE check_ins SET last_check_at = ?, next_check_at = ?, updated_at = ? WHERE id = ?").run(at, next, at, row.id);
    recordAudit(db, null, req.user.name, `Journey check-in verified: ${row.destination}`, req.user.id);
    publishWorkspace(req.user.id, "journey-check-in-verified");
    res.json(serializeCheckIn(db.prepare("SELECT * FROM check_ins WHERE id = ?").get(row.id)));
  });

  app.post("/api/check-ins/:id/extend", requireMember, (req, res) => {
    sweepExpiredCheckIns();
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
    publishWorkspace(req.user.id, "safe-walk-extended");
    res.json(serializeCheckIn(updated));
  });

  app.post("/api/check-ins/:id/complete", requireMember, (req, res) => {
    sweepExpiredCheckIns();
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
    publishWorkspace(req.user.id, "safe-walk-completed");
    res.json(serializeCheckIn(updated));
  });

  app.post("/api/check-ins/:id/escalate", requireMember, (req, res) => {
    sweepExpiredCheckIns();
    const row = db.prepare("SELECT * FROM check_ins WHERE id = ? AND user_id = ?")
      .get(req.params.id, req.user.id);
    if (!row) fail(404, "Check-in not found.");
    if (row.status !== "active") fail(409, "Only an active check-in can be escalated.");

    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!userRow) fail(404, "User not found.");

    const escalationNotes = row.notes
      ? `Safe-Walk escalated (${row.destination}): ${row.notes}`
      : `Safe-Walk escalated for destination: ${row.destination}`;

    const createdCase = createRescueAlertCase(db, userRow, {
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
    publishWorkspace(req.user.id, "safe-walk-escalated");
    res.json({
      checkIn: serializeCheckIn(updatedCheckIn),
      case: serializeCase(db, readCaseRow(db, createdCase.id)),
    });
  });

  app.get("/api/cases", (req, res) => {
    sweepExpiredCheckIns();
    const rows = req.user.role === "operator"
      ? db.prepare(`SELECT cases.*, NOT EXISTS (
          SELECT 1 FROM operator_case_reads r WHERE r.case_id = cases.id AND r.operator_id = ?
        ) AS is_unread FROM cases ORDER BY cases.created_at DESC`).all(req.user.id)
      : db.prepare("SELECT * FROM cases WHERE user_id = ? AND status != 'resolved' ORDER BY created_at DESC").all(req.user.id);
    res.json(rows.map((row) => ({ ...serializeCase(db, row), ...(req.user.role === "operator" ? { isUnread: Boolean(row.is_unread) } : {}) })));
  });

  app.post("/api/cases/:id/read", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    const result = db.prepare("INSERT OR IGNORE INTO operator_case_reads (operator_id, case_id, read_at) VALUES (?, ?, ?)")
      .run(req.user.id, row.id, new Date().toISOString());
    if (result.changes) publishWorkspace(req.user.id, "case-read", false);
    res.json({ caseId: row.id, isUnread: false });
  });

  app.post("/api/cases", requireMember, (req, res) => {
    const body = requireRecord(req.body);
    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
    if (!userRow) fail(404, "User not found.");
    const created = createRescueAlertCase(db, userRow, body);
    publishWorkspace(req.user.id, "rescue-alert-created");
    res.status(201).json(created);
  });

  app.patch("/api/cases/:id/telemetry", requireMember, (req, res) => {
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

    publishWorkspace(row.user_id, "live-telemetry-updated");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  // These IDs were preloaded in earlier demo databases and are not real responders.
  const exampleResponderIds = new Set(["team-01", "team-02", "police-01"]);
  function supportRow(id) {
    return db.prepare(`SELECT responders.*, users.email AS operator_email FROM responders
      LEFT JOIN users ON users.id = responders.operator_user_id WHERE responders.id = ?`).get(id);
  }
  function findOperator(value) {
    let email;
    try { email = normalizeEmail(value, { allowLocalOperator: true }); } catch { fail(400, "Enter a valid operator account email."); }
    const account = db.prepare("SELECT id, role FROM users WHERE email = ?").get(email);
    if (!account || account.role !== "operator") fail(400, "An existing operator account is required. Provision it before adding the support member.");
    return account;
  }
  function requireSupportOperator(responder) {
    if (!Object.hasOwn(stations, responder.station) || !responder.phone || !responder.operator_user_id ||
      !db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'operator'").get(responder.operator_user_id)) {
      fail(409, "Save the station, phone and responsible operator before approval or assignment.");
    }
  }
  function supportPhone(value) {
    let phone = requireString(value, "phone", 30).replace(/[\s()-]/g, "");
    if (/^[6-9]\d{9}$/.test(phone)) phone = `+91${phone}`;
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) fail(400, "Enter a 10-digit Indian mobile number or an international number starting with + and its country code.");
    return phone;
  }
  function supportContactEmail(value) {
    if (value === "") return "";
    try { return normalizeEmail(value); } catch { fail(400, "Enter a valid support contact email address."); }
  }
  function publishSupportChange(responderId) {
    publishWorkspace(null, "responder-directory-updated");
    const owners = db.prepare("SELECT DISTINCT user_id FROM cases WHERE responder_id = ? AND status != 'resolved' AND user_id IS NOT NULL").all(responderId);
    for (const owner of owners) publishWorkspace(owner.user_id, "assigned-support-updated", false);
  }

  app.get("/api/operators", requireOperator, (_req, res) => {
    const accounts = db.prepare(`SELECT users.id, users.name, users.email,
      (SELECT COUNT(*) FROM responders WHERE responders.operator_user_id = users.id) AS linkedResponderCount
      FROM users WHERE users.role = 'operator' ORDER BY users.name COLLATE NOCASE, users.email COLLATE NOCASE`).all();
    res.json(accounts);
  });

  app.get("/api/responders", (req, res) => {
    const rows = req.user.role === "operator"
      ? db.prepare(`SELECT responders.*, users.email AS operator_email FROM responders
          LEFT JOIN users ON users.id = responders.operator_user_id ORDER BY responders.created_at ASC, responders.name ASC`).all()
      : db.prepare(`SELECT id, name, role, station, region, availability, verified, kind, official_id, phone, contact_email
          FROM responders WHERE id IN
          (SELECT responder_id FROM cases WHERE user_id = ? AND status != 'resolved')`).all(req.user.id);
    const actual = rows.filter((row) => !exampleResponderIds.has(row.id));
    res.json(actual.map(serializeResponder));
  });

  app.post("/api/responders", requireOperator, (req, res) => {
    const body = requireRecord(req.body);
    const name = requireString(body.name, "name", 100);
    const phone = supportPhone(body.phone);
    const contactEmail = body.contactEmail === undefined ? "" : supportContactEmail(body.contactEmail);
    const station = requireStation(body.station === undefined ? req.user.station : body.station);
    const account = findOperator(body.operatorEmail);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO responders (id, name, role, station, region, availability, kind, official_id, verified, created_at, phone, contact_email, operator_user_id)
      VALUES (?, ?, 'RESCUE Safety Officer', ?, 'ASR district', 'Pending review', 'control', 'Pending', 0, ?, ?, ?, ?)
    `).run(id, name, station, createdAt, phone, contactEmail, account.id);
    recordAudit(db, null, req.auditActor, `Responder profile created for review: ${name} · ${station}`, req.user.id);
    publishSupportChange(id);
    res.status(201).json(serializeResponder(supportRow(id)));
  });

  app.patch("/api/responders/:id", requireOperator, (req, res) => {
    const responder = supportRow(req.params.id);
    if (!responder || exampleResponderIds.has(responder.id)) fail(404, "Support member not found.");
    if (responder.kind !== "control") fail(403, "Only Control Team profiles can be edited here.");
    const body = requireRecord(req.body);
    const name = body.name === undefined ? responder.name : requireString(body.name, "name", 100);
    const phone = body.phone === undefined ? responder.phone : supportPhone(body.phone);
    const contactEmail = body.contactEmail === undefined ? responder.contact_email : supportContactEmail(body.contactEmail);
    const station = requireStation(body.station === undefined ? responder.station : body.station);
    const nextOperator = findOperator(body.operatorEmail === undefined ? responder.operator_email : body.operatorEmail).id;
    const needsApproval = nextOperator !== responder.operator_user_id || station !== responder.station;
    if (needsApproval && db.prepare("SELECT 1 FROM cases WHERE responder_id = ? AND status != 'resolved' LIMIT 1").get(responder.id)) {
      fail(409, "Reassign active cases before changing this person's station or operator.");
    }
    db.prepare(`UPDATE responders SET name = ?, phone = ?, contact_email = ?, operator_user_id = ?, station = ?, region = 'ASR district',
      verified = CASE WHEN ? THEN 0 ELSE verified END,
      availability = CASE WHEN ? THEN 'Pending review' ELSE availability END WHERE id = ?`)
      .run(name, phone, contactEmail, nextOperator, station, Number(needsApproval), Number(needsApproval), responder.id);
    recordAudit(db, null, req.auditActor, `Support member profile updated: ${name} · ${station}`, req.user.id);
    publishSupportChange(responder.id);
    res.json(serializeResponder(supportRow(responder.id)));
  });

  app.post("/api/responders/:id/verify", requireOperator, (req, res) => {
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(req.params.id);
    if (!responder) fail(404, "Responder not found.");
    if (exampleResponderIds.has(responder.id)) fail(409, "Example responders cannot be approved or assigned.");
    if (responder.kind !== "control") {
      fail(503, "Official emergency-service verification is not configured in this demo.");
    }
    if (responder.verified) fail(409, "Responder profile is already verified.");
    requireSupportOperator(responder);
    const officialId = responder.official_id === "Pending" ? "Locally approved" : responder.official_id;
    const availability = responder.availability === "Pending review" ? "Available" : responder.availability;
    db.prepare("UPDATE responders SET verified = 1, official_id = ?, availability = ? WHERE id = ?")
      .run(officialId, availability, responder.id);
    recordAudit(db, null, req.auditActor, `Responder profile verified: ${responder.name} · ${responder.station}`, req.user.id);
    publishSupportChange(responder.id);
    res.json(serializeResponder(supportRow(responder.id)));
  });

  app.get("/api/audit", requireOperator, (req, res) => {
    const caseId = typeof req.query.caseId === "string" ? req.query.caseId : null;
    const rows = caseId
      ? db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log WHERE case_id = ? ORDER BY at ASC, rowid ASC").all(caseId)
      : db.prepare("SELECT id, case_id AS caseId, actor, label, at FROM audit_log ORDER BY at DESC, rowid DESC LIMIT 200").all();
    return res.json(rows);
  });

  app.post("/api/cases/:id/acknowledge", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (db.prepare("SELECT 1 FROM audit_log WHERE case_id = ? AND label = ?").get(row.id, "Control Team acknowledged the alert")) {
      fail(409, "This alert has already been acknowledged.");
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE cases SET status = ?, updated_at = ? WHERE id = ?")
      .run(row.status === "received" ? "acknowledged" : row.status, now, row.id);
    recordAudit(db, row.id, req.auditActor, "Control Team acknowledged the alert", row.user_id);
    publishWorkspace(row.user_id, "case-acknowledged");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/assign", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (!db.prepare("SELECT 1 FROM audit_log WHERE case_id = ? AND label = ?").get(row.id, "Control Team acknowledged the alert")) {
      fail(409, "Acknowledge the alert before assigning support.");
    }
    const body = requireRecord(req.body);
    const responderId = requireString(body.responderId, "responderId", 100);
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(responderId);
    if (!responder) fail(404, "Responder not found.");
    if (exampleResponderIds.has(responder.id)) fail(409, "Example responders cannot be assigned.");
    if (!responder.verified) fail(409, "Only verified responder profiles may be assigned.");
    if (responder.kind !== "control") {
      fail(503, "Official emergency-service contact is not configured; no official service was contacted.");
    }
    requireSupportOperator(responder);
    if (row.responder_id === responder.id) fail(409, "This support member is already assigned.");
    const now = new Date().toISOString();
    const status = row.status === "in-progress" ? "in-progress" : "assigned";
    db.prepare(`
      UPDATE cases SET responder_id = ?, responder_action = 'Assigned', status = ?,
      police_confirmed = 0, official_action_confirmed = ?, assignment_accepted_at = NULL,
      assignment_accepted_by = NULL, updated_at = ? WHERE id = ?
    `).run(responder.id, status, Number(responder.kind !== "police"), now, row.id);
    recordAudit(db, row.id, req.auditActor, `${responder.name} assigned as ${responder.role} · ${responder.station}`, row.user_id);
    publishWorkspace(row.user_id, "responder-assigned");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/accept-assignment", requireOperator, (req, res) => {
    const row = readCaseRow(db, req.params.id);
    requireCaseNotResolved(row);
    if (!row.responder_id) fail(409, "No support member is assigned.");
    const responder = db.prepare("SELECT * FROM responders WHERE id = ?").get(row.responder_id);
    if (!responder || responder.operator_user_id !== req.user.id) fail(403, "Only the assigned support member can accept this assignment.");
    if (row.assignment_accepted_at) fail(409, "This assignment is already accepted.");
    const now = new Date().toISOString();
    db.prepare("UPDATE cases SET assignment_accepted_at = ?, assignment_accepted_by = ?, updated_at = ? WHERE id = ?")
      .run(now, req.user.name, now, row.id);
    recordAudit(db, row.id, req.auditActor, "Responsible operator accepted the case", row.user_id);
    publishWorkspace(row.user_id, "assignment-accepted");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-assignment", requireOperator, (req, res) => {
    fail(503, "Official police integration is not configured; assignment cannot be confirmed.");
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
    if (responder.kind !== "control") {
      fail(503, "Official emergency-service status is not available in this demo.");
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
    recordAudit(db, row.id, req.auditActor, `Responder status updated: ${status}${isPolice ? " (awaiting official confirmation)" : ""}`, row.user_id);
    publishWorkspace(row.user_id, "responder-status-updated");
    res.json(serializeCase(db, readCaseRow(db, row.id)));
  });

  app.post("/api/cases/:id/confirm-police-status", requireOperator, (req, res) => {
    fail(503, "Official police status integration is not configured; no status can be confirmed.");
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
    recordAudit(db, row.id, req.auditActor, isOperator ? "Control Team sent an in-app message" : "Member sent an in-app message", row.user_id);
    publishWorkspace(row.user_id, "case-message-sent");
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
      req.auditActor,
      isOwner ? "Case safely ended by user" : "Case resolved by Control Team",
      row.user_id,
    );
    publishWorkspace(row.user_id, "case-resolved");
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

  return {
    app,
    db,
    sweepExpiredCheckIns,
    callDueJourneys: voice.callDueJourneys,
    stopBackgroundJobs() {
      if (backgroundSweep) clearInterval(backgroundSweep);
      voice.stop();
      realtime.close();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const localEnvFile = resolve(root, "..", ".env");
  if (existsSync(localEnvFile)) process.loadEnvFile(localEnvFile);
  const googleEnvFile = resolve(root, "..", ".env.google");
  if (existsSync(googleEnvFile)) process.loadEnvFile(googleEnvFile);
  const { app, db, stopBackgroundJobs } = createApp({ databasePath, enableBackgroundJobs: true });
  if (restorePaderuOperator(db, process.env.RESCUE_PADERU_OPERATOR_VERIFIER)) {
    console.info("Control Room operator verified during startup.");
  }
  const host = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
  const server = app.listen(port, host, () => {
    console.log(`RESCUE API listening on ${host}:${port}`);
    console.log(`SQLite database: ${databasePath}`);
  });
  const shutdown = () => {
    stopBackgroundJobs();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
