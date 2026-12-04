import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp, createDatabase } from "./index.mjs";
import { createUser } from "./auth.mjs";

const testContexts = new Map();
const testEmail = "operator@example.test";
const testPassword = "A-secure-test-password!";

async function startTestServer(t, { authenticate = true, role = "operator", name = "Jordan Operator" } = {}) {
  const { app, db } = createApp({ databasePath: ":memory:" });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const context = { db, cookie: undefined, user: undefined };
  testContexts.set(base, context);
  if (authenticate) {
    const user = await createUser(db, testEmail, testPassword, { name, role });
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    assert.equal(login.status, 200);
    context.cookie = login.headers.get("set-cookie").split(";")[0];
    context.user = user;
  }
  return base;
}

async function jsonRequest(base, path, { method = "GET", body, authenticated = true, cookie } = {}) {
  const sessionCookie = cookie ?? (authenticated ? testContexts.get(base)?.cookie : undefined);
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { response, data: await response.json() };
}

test("Google OAuth validates state, PKCE exchange, and signed identity for provisioned users", async (t) => {
  const savedConfig = {
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI,
    RESCUE_FRONTEND_URL: process.env.RESCUE_FRONTEND_URL,
  };
  process.env.GOOGLE_CLIENT_ID = "test-google-client.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
  process.env.GOOGLE_REDIRECT_URI = "http://127.0.0.1:5173/api/auth/google/callback";
  process.env.RESCUE_FRONTEND_URL = "http://127.0.0.1:5173/";
  t.after(() => {
    for (const [key, value] of Object.entries(savedConfig)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const email = "google-user@example.test";
  const password = "Google-test-password!";
  const base = await startTestServer(t, { authenticate: false });
  const { db } = testContexts.get(base);
  const created = await createUser(db, email, password, { name: "Maya Google", role: "member" });

  const providers = await jsonRequest(base, "/api/auth/providers", { authenticated: false });
  assert.deepEqual(providers.data, { googleEnabled: true });

  const originalFetch = globalThis.fetch;
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyId = `test-${randomUUID()}`;
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: keyId, use: "sig", alg: "RS256" };
  let authorization;
  let stateCookie;
  try {
    const start = await originalFetch(`${base}/api/auth/google`, { redirect: "manual" });
    assert.equal(start.status, 302);
    authorization = new URL(start.headers.get("location"));
    stateCookie = start.headers.get("set-cookie").split(";")[0];
    assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authorization.searchParams.get("scope"), "openid email profile");

    const nonce = authorization.searchParams.get("nonce");
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: keyId })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      iss: "https://accounts.google.com",
      aud: process.env.GOOGLE_CLIENT_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
      iat: Math.floor(Date.now() / 1000),
      nonce,
      sub: "google-subject-123",
      email,
      email_verified: true,
    })).toString("base64url");
    const signingInput = `${header}.${payload}`;
    const idToken = `${signingInput}.${sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")}`;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        assert.ok(new URLSearchParams(init.body).has("code_verifier"));
        return new Response(JSON.stringify({ id_token: idToken }), { status: 200 });
      }
      if (url === "https://www.googleapis.com/oauth2/v3/certs") {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "cache-control": "max-age=300" },
        });
      }
      throw new Error(`Unexpected external request: ${url}`);
    };

    const callback = await originalFetch(
      `${base}/api/auth/google/callback?code=sample-auth-code&state=${authorization.searchParams.get("state")}`,
      { headers: { cookie: stateCookie }, redirect: "manual" },
    );
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), process.env.RESCUE_FRONTEND_URL);
    const sessionCookie = callback.headers.getSetCookie()
      .find((cookie) => cookie.startsWith("rescue_session="))
      .split(";")[0];
    const sessionResponse = await originalFetch(`${base}/api/auth/session`, {
      headers: { cookie: sessionCookie },
    });
    assert.deepEqual(await sessionResponse.json(), {
      authenticated: true,
      email,
      user: created,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("supports self-service registration, login, session info, and logout revocation", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const unauthorized = await jsonRequest(base, "/api/cases", { authenticated: false });
  assert.equal(unauthorized.response.status, 401);

  const shortPass = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Ava", email: "ava@example.test", password: "short" },
  });
  assert.equal(shortPass.response.status, 400);

  const registered = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Ava Morgan", email: "ava@example.test", password: "SafePassword123!" },
  });
  assert.equal(registered.response.status, 201);
  assert.equal(registered.data.authenticated, true);
  assert.equal(registered.data.user.name, "Ava Morgan");
  assert.equal(registered.data.user.role, "member");
  assert.match(registered.response.headers.get("set-cookie"), /HttpOnly/);
  assert.match(registered.response.headers.get("set-cookie"), /SameSite=Strict/);

  const duplicate = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Ava Two", email: "ava@example.test", password: "SafePassword123!" },
  });
  assert.equal(duplicate.response.status, 409);

  const regCookie = registered.response.headers.get("set-cookie").split(";")[0];
  const session = await jsonRequest(base, "/api/auth/session", { cookie: regCookie });
  assert.deepEqual(session.data, {
    authenticated: true,
    email: "ava@example.test",
    user: registered.data.user,
  });

  const logout = await jsonRequest(base, "/api/auth/logout", { method: "POST", cookie: regCookie, body: {} });
  assert.equal(logout.data.authenticated, false);
  const afterLogout = await jsonRequest(base, "/api/cases", { authenticated: false, cookie: regCookie });
  assert.equal(afterLogout.response.status, 401);
});

test("exposes public women's safety resources and helplines without auth", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const { response, data } = await jsonRequest(base, "/api/resources", { authenticated: false });
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(data.categories) && data.categories.length >= 4);
  assert.ok(Array.isArray(data.helplines) && data.helplines.some((h) => h.phone));
  assert.ok(Array.isArray(data.safetyChecklist) && data.safetyChecklist.length >= 3);
});

test("persists profile settings and trusted contacts CRUD with user isolation", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const userA = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Elena", email: "elena@example.test", password: "Password123!" },
  });
  const cookieA = userA.response.headers.get("set-cookie").split(";")[0];

  const userB = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Nora", email: "nora@example.test", password: "Password123!" },
  });
  const cookieB = userB.response.headers.get("set-cookie").split(";")[0];

  const profileGet = await jsonRequest(base, "/api/profile", { cookie: cookieA });
  assert.equal(profileGet.response.status, 200);
  assert.equal(profileGet.data.tapPattern, "3_taps");
  assert.equal(profileGet.data.consents.shareLocation, false);
  assert.equal(profileGet.data.defaultDangerLevel, "high");

  const badProfile = await jsonRequest(base, "/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: { quickExitUrl: "javascript:alert(1)" },
  });
  assert.equal(badProfile.response.status, 400);

  const profilePut = await jsonRequest(base, "/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: {
      phone: "+1-555-0142",
      safeWord: "bluebird",
      tapPattern: "5_taps",
      silentAlert: false,
      defaultDangerLevel: "critical",
      notifyChannels: { push: true, sms: true, whatsapp: true },
      consents: { shareLocation: true, captureAudio: true, capturePhoto: false },
      quickExitUrl: "https://weather.example",
    },
  });
  assert.equal(profilePut.response.status, 200);
  assert.equal(profilePut.data.phone, "+1-555-0142");
  assert.equal(profilePut.data.safeWord, "bluebird");
  assert.equal(profilePut.data.tapPattern, "5_taps");
  assert.equal(profilePut.data.defaultDangerLevel, "critical");

  const contact1 = await jsonRequest(base, "/api/contacts", {
    method: "POST",
    cookie: cookieA,
    body: { name: "Maya Chen", phone: "+1-555-0101", relationship: "Sister", email: "maya@example.test", isPrimary: true },
  });
  assert.equal(contact1.response.status, 201);
  assert.equal(contact1.data.isPrimary, true);

  const contact2 = await jsonRequest(base, "/api/contacts", {
    method: "POST",
    cookie: cookieA,
    body: { name: "Priya Rao", phone: "+1-555-0199", relationship: "Friend", isPrimary: true },
  });
  assert.equal(contact2.response.status, 201);

  const listA = await jsonRequest(base, "/api/contacts", { cookie: cookieA });
  assert.equal(listA.data.length, 2);
  assert.equal(listA.data.find((c) => c.id === contact1.data.id).isPrimary, false);
  assert.equal(listA.data.find((c) => c.id === contact2.data.id).isPrimary, true);

  const crossPatch = await jsonRequest(base, `/api/contacts/${contact1.data.id}`, {
    method: "PATCH",
    cookie: cookieB,
    body: { name: "Hijacked" },
  });
  assert.equal(crossPatch.response.status, 404);

  const patchA = await jsonRequest(base, `/api/contacts/${contact1.data.id}`, {
    method: "PATCH",
    cookie: cookieA,
    body: { phone: "+1-555-0102" },
  });
  assert.equal(patchA.response.status, 200);
  assert.equal(patchA.data.phone, "+1-555-0102");

  const delA = await jsonRequest(base, `/api/contacts/${contact1.data.id}`, {
    method: "DELETE",
    cookie: cookieA,
  });
  assert.equal(delA.response.status, 200);
  assert.equal((await jsonRequest(base, "/api/contacts", { cookie: cookieA })).data.length, 1);
});

test("supports safe-walk timed check-ins, extend, complete, and escalation to RESCUE Alert case", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const reg = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Sana Ali", email: "sana@example.test", password: "Password123!" },
  });
  const cookie = reg.response.headers.get("set-cookie").split(";")[0];

  const checkIn1 = await jsonRequest(base, "/api/check-ins", {
    method: "POST",
    cookie,
    body: { destination: "Home apartment", durationMinutes: 20, notes: "Taking bus 14", location: "Central Station" },
  });
  assert.equal(checkIn1.response.status, 201);
  assert.equal(checkIn1.data.status, "active");

  const extended = await jsonRequest(base, `/api/check-ins/${checkIn1.data.id}/extend`, {
    method: "POST",
    cookie,
    body: { addMinutes: 10 },
  });
  assert.equal(extended.response.status, 200);
  assert.equal(extended.data.durationMinutes, 30);

  const completed = await jsonRequest(base, `/api/check-ins/${checkIn1.data.id}/complete`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(completed.response.status, 200);
  assert.equal(completed.data.status, "safe");
  assert.ok(completed.data.completedAt);

  const checkIn2 = await jsonRequest(base, "/api/check-ins", {
    method: "POST",
    cookie,
    body: { destination: "Parking garage", durationMinutes: 15, location: "Level B2" },
  });
  const escalated = await jsonRequest(base, `/api/check-ins/${checkIn2.data.id}/escalate`, {
    method: "POST",
    cookie,
    body: {},
  });
  assert.equal(escalated.response.status, 200);
  assert.equal(escalated.data.checkIn.status, "escalated");
  assert.equal(escalated.data.checkIn.caseId, escalated.data.case.id);
  assert.equal(escalated.data.case.profileName, "Sana Ali");
  assert.equal(escalated.data.case.location, "Level B2");

  const list = await jsonRequest(base, "/api/check-ins", { cookie });
  assert.equal(list.data.length, 2);
});

test("enforces role isolation, telemetry updates, two-way messaging, and scoped audit logs", async (t) => {
  const base = await startTestServer(t, { authenticate: true, role: "operator", name: "Control Lead" });

  const regA = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Maya Member", email: "maya-member@example.test", password: "Password123!" },
  });
  const cookieA = regA.response.headers.get("set-cookie").split(";")[0];

  const regB = await jsonRequest(base, "/api/auth/register", {
    method: "POST",
    authenticated: false,
    body: { name: "Other Member", email: "other-member@example.test", password: "Password123!" },
  });
  const cookieB = regB.response.headers.get("set-cookie").split(";")[0];

  await jsonRequest(base, "/api/profile", {
    method: "PUT",
    cookie: cookieA,
    body: { phone: "+1-555-8821" },
  });
  const firstContact = await jsonRequest(base, "/api/contacts", {
    method: "POST",
    cookie: cookieA,
    body: { name: "Sister Lin", phone: "+1-555-1212", relationship: "Sister", isPrimary: true },
  });
  await jsonRequest(base, "/api/contacts", {
    method: "POST",
    cookie: cookieA,
    body: { name: "Friend Two", phone: "+1-555-2222", relationship: "Friend" },
  });

  const created = await jsonRequest(base, "/api/cases", {
    method: "POST",
    cookie: cookieA,
    body: {
      danger: "High",
      silent: true,
      notes: "Followed near subway exit",
      latitude: 37.7749,
      longitude: -122.4194,
      batteryPercent: 42,
      trustedContactIds: [firstContact.data.id],
      notificationChannels: ["push", "sms"],
      locationConsent: true,
      recordingConsent: false,
      evidenceConsent: false,
    },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.profileName, "Maya Member");
  assert.equal(created.data.userPhone, "+1-555-8821");
  assert.deepEqual(created.data.trustedContacts, ["Sister Lin"]);
  assert.deepEqual(created.data.trustedContactDetails, [{
    name: "Sister Lin",
    phone: "+1-555-1212",
    relationship: "Sister",
    email: "",
    isPrimary: true,
  }]);
  assert.equal(created.data.latitude, 37.7749);
  assert.equal(created.data.batteryPercent, 42);
  assert.ok(created.data.actions.some((entry) => entry.label.includes("local Control Room")));
  assert.ok(created.data.actions.some((entry) => entry.label.includes("delivery unavailable")));

  // Member isolation on GET /api/cases and operator visibility
  const casesA = await jsonRequest(base, "/api/cases", { cookie: cookieA });
  const casesB = await jsonRequest(base, "/api/cases", { cookie: cookieB });
  const casesOp = await jsonRequest(base, "/api/cases");
  assert.equal(casesA.data.length, 1);
  assert.equal(casesB.data.length, 0);
  assert.equal(casesOp.data.length, 1);

  // Member blocked from operator routes
  const memberAck = await jsonRequest(base, `/api/cases/${created.data.id}/acknowledge`, {
    method: "POST",
    cookie: cookieA,
    body: {},
  });
  assert.equal(memberAck.response.status, 403);

  const memberAddResponder = await jsonRequest(base, "/api/responders", {
    method: "POST",
    cookie: cookieA,
    body: { name: "Unauthorized" },
  });
  assert.equal(memberAddResponder.response.status, 403);

  // Telemetry update by owner only
  const crossTelemetry = await jsonRequest(base, `/api/cases/${created.data.id}/telemetry`, {
    method: "PATCH",
    cookie: cookieB,
    body: { batteryPercent: 10 },
  });
  assert.equal(crossTelemetry.response.status, 403);

  const telemetry = await jsonRequest(base, `/api/cases/${created.data.id}/telemetry`, {
    method: "PATCH",
    cookie: cookieA,
    body: { location: "Market & 5th St", batteryPercent: 39, notes: "Entered cafe" },
  });
  assert.equal(telemetry.response.status, 200);
  assert.equal(telemetry.data.location, "Market & 5th St");
  assert.equal(telemetry.data.batteryPercent, 39);

  // Two-way messaging: member + operator
  const memberMsg = await jsonRequest(base, `/api/cases/${created.data.id}/messages`, {
    method: "POST",
    cookie: cookieA,
    body: { text: "I am inside the cafe near the counter." },
  });
  assert.equal(memberMsg.response.status, 201);
  assert.equal(memberMsg.data.chat[0].senderRole, "member");
  assert.equal(memberMsg.data.chat[0].from, "Maya Member");

  const opMsg = await jsonRequest(base, `/api/cases/${created.data.id}/messages`, {
    method: "POST",
    body: { text: "Stay inside. A responder is calling you now." },
  });
  assert.equal(opMsg.response.status, 201);
  assert.equal(opMsg.data.chat[1].senderRole, "operator");
  assert.equal(opMsg.data.chat[1].from, "RESCUE Control Team");

  const crossMsg = await jsonRequest(base, `/api/cases/${created.data.id}/messages`, {
    method: "POST",
    cookie: cookieB,
    body: { text: "Should fail" },
  });
  assert.equal(crossMsg.response.status, 403);

  // Scoped audit logs
  const crossAudit = await jsonRequest(base, `/api/audit?caseId=${created.data.id}`, { cookie: cookieB });
  assert.equal(crossAudit.response.status, 403);
  const memberAudit = await jsonRequest(base, "/api/audit", { cookie: cookieA });
  assert.ok(memberAudit.data.some((entry) => entry.caseId === created.data.id));
  const auditB = await jsonRequest(base, "/api/audit", { cookie: cookieB });
  assert.ok(auditB.data.every((entry) => entry.caseId !== created.data.id));

  // Owner can close case
  const closed = await jsonRequest(base, `/api/cases/${created.data.id}/close`, {
    method: "POST",
    cookie: cookieA,
    body: {},
  });
  assert.equal(closed.response.status, 200);
  assert.equal(closed.data.status, "resolved");
  assert.ok(closed.data.actions.some((entry) => entry.label === "Case safely ended by user"));

  const reopen = await jsonRequest(base, `/api/cases/${created.data.id}/acknowledge`, { method: "POST", body: {} });
  assert.equal(reopen.response.status, 409);
});

test("blocks police assignment and confirmation without an official integration", async (t) => {
  const base = await startTestServer(t, { authenticate: true, role: "operator" });
  const created = await jsonRequest(base, "/api/cases", {
    method: "POST",
    body: {
      danger: "Elevated",
      silent: true,
      trustedContacts: [],
      notificationChannels: [],
      locationConsent: false,
      recordingConsent: false,
      evidenceConsent: false,
    },
  });
  const caseId = created.data.id;

  const rejectedAssignment = await jsonRequest(base, `/api/cases/${caseId}/assign`, {
    method: "POST",
    body: { responderId: "police-01" },
  });
  assert.equal(rejectedAssignment.response.status, 409);

  const verification = await jsonRequest(base, "/api/responders/police-01/verify", {
    method: "POST",
    body: {},
  });
  assert.equal(verification.response.status, 503);
  const assignment = await jsonRequest(base, `/api/cases/${caseId}/assign`, {
    method: "POST",
    body: { responderId: "police-01" },
  });
  assert.equal(assignment.response.status, 409);

  const prematureStatus = await jsonRequest(base, `/api/cases/${caseId}/responder-status`, {
    method: "PATCH",
    body: { status: "En route" },
  });
  assert.equal(prematureStatus.response.status, 409);

  const assignmentConfirmation = await jsonRequest(base, `/api/cases/${caseId}/confirm-police-assignment`, {
    method: "POST",
    body: {},
  });
  assert.equal(assignmentConfirmation.response.status, 503);

  const confirmation = await jsonRequest(base, `/api/cases/${caseId}/confirm-police-status`, {
    method: "POST",
    body: {},
  });
  assert.equal(confirmation.response.status, 503);
  assert.match(confirmation.data.error, /integration is not configured/i);
});

test("rejects malformed or out-of-range case data", async (t) => {
  const base = await startTestServer(t);
  const { response, data } = await jsonRequest(base, "/api/cases", {
    method: "POST",
    body: {
      danger: "Urgent",
      silent: true,
      trustedContacts: [],
      notificationChannels: [],
      locationConsent: true,
      recordingConsent: false,
      evidenceConsent: false,
    },
  });
  assert.equal(response.status, 400);
  assert.ok(data.error);
});

test("migrates legacy SQLite tables safely without dropping existing records", () => {
  const tempDir = mkdtempSync(join(tmpdir(), "rescue-migrate-"));
  const dbPath = join(tempDir, "legacy.sqlite");
  try {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE responders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        station TEXT NOT NULL,
        region TEXT NOT NULL,
        availability TEXT NOT NULL,
        kind TEXT NOT NULL,
        official_id TEXT NOT NULL,
        verified INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE cases (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        danger TEXT NOT NULL,
        status TEXT NOT NULL,
        silent INTEGER NOT NULL,
        profile_name TEXT NOT NULL,
        location TEXT NOT NULL,
        trusted_contacts TEXT NOT NULL,
        notification_channels TEXT NOT NULL,
        battery_percent INTEGER,
        location_consent INTEGER NOT NULL,
        recording_consent INTEGER NOT NULL,
        evidence_consent INTEGER NOT NULL,
        responder_id TEXT,
        responder_action TEXT NOT NULL,
        police_confirmed INTEGER NOT NULL DEFAULT 0,
        official_action_confirmed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE audit_log (
        id TEXT PRIMARY KEY,
        case_id TEXT,
        actor TEXT NOT NULL,
        label TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE TABLE case_messages (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        from_label TEXT NOT NULL,
        text TEXT NOT NULL,
        at TEXT NOT NULL
      );
      INSERT INTO users VALUES ('u1', 'legacy@example.test', 'salt', 'hash', '2026-01-01T00:00:00Z');
    `);
    legacy.close();

    const migrated = createDatabase(dbPath);
    try {
      const user = migrated.prepare("SELECT id, email, name, role, phone, safe_word FROM users WHERE id = 'u1'").get();
      assert.equal(user.email, "legacy@example.test");
      assert.equal(user.role, "member");
      assert.equal(user.name, "RESCUE Member");
    } finally {
      migrated.close();
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
