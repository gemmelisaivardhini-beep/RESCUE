import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "./index.mjs";
import { createUser } from "./auth.mjs";

const testContexts = new Map();
const testEmail = "tester@example.test";
const testPassword = "A-secure-test-password!";

async function startTestServer(t, { authenticate = true } = {}) {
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
  const context = { db, cookie: undefined };
  testContexts.set(base, context);
  if (authenticate) {
    await createUser(db, testEmail, testPassword);
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    assert.equal(login.status, 200);
    context.cookie = login.headers.get("set-cookie").split(";")[0];
  }
  return base;
}

async function jsonRequest(base, path, { method = "GET", body, authenticated = true, cookie } = {}) {
  const sessionCookie = cookie ?? (authenticated ? testContexts.get(base)?.cookie : undefined);
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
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
  await createUser(db, email, password);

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
    assert.deepEqual(await sessionResponse.json(), { authenticated: true, email });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("requires a provisioned account and revokes authenticated sessions on logout", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const { db } = testContexts.get(base);
  const unauthorized = await jsonRequest(base, "/api/cases", { authenticated: false });
  assert.equal(unauthorized.response.status, 401);

  await createUser(db, testEmail, testPassword);
  const rejected = await jsonRequest(base, "/api/auth/login", {
    method: "POST",
    authenticated: false,
    body: { email: testEmail, password: "wrong-password" },
  });
  assert.equal(rejected.response.status, 401);

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPassword }),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers.get("set-cookie"), /HttpOnly/);
  assert.match(login.headers.get("set-cookie"), /SameSite=Strict/);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await jsonRequest(base, "/api/auth/session", { cookie });
  assert.deepEqual(session.data, { authenticated: true, email: testEmail });

  const logout = await jsonRequest(base, "/api/auth/logout", { method: "POST", cookie, body: {} });
  assert.equal(logout.data.authenticated, false);
  const afterLogout = await jsonRequest(base, "/api/cases", { authenticated: false, cookie });
  assert.equal(afterLogout.response.status, 401);
});

test("creates a local demo case and persists its action log", async (t) => {
  const base = await startTestServer(t);
  const { response, data } = await jsonRequest(base, "/api/cases", {
    method: "POST",
    body: {
      danger: "High",
      silent: true,
      trustedContacts: ["Maya Chen"],
      notificationChannels: ["push", "sms"],
      locationConsent: true,
      recordingConsent: false,
      evidenceConsent: false,
    },
  });

  assert.equal(response.status, 201);
  assert.match(data.id, /^RC-\d{6}-[A-F0-9]{8}$/);
  assert.equal(data.status, "received");
  assert.equal(data.policeConfirmed, false);
  assert.equal(data.location, "Demo location · live location not connected");
  assert.equal(data.batteryPercent, null);
  assert.deepEqual(data.trustedContacts, ["Maya Chen"]);
  assert.deepEqual(data.notificationChannels, ["push", "sms"]);
  assert.ok(data.actions.some((entry) => entry.label.includes("demo")));

  const { data: audit } = await jsonRequest(base, `/api/audit?caseId=${data.id}`);
  assert.equal(audit.length, 3);
});

test("police assignment and movement statuses stay unconfirmed until explicitly verified", async (t) => {
  const base = await startTestServer(t);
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

  await jsonRequest(base, "/api/responders/police-01/verify", { method: "POST", body: {} });
  const assignment = await jsonRequest(base, `/api/cases/${caseId}/assign`, {
    method: "POST",
    body: { responderId: "police-01" },
  });
  assert.equal(assignment.data.policeConfirmed, false);

  const prematureStatus = await jsonRequest(base, `/api/cases/${caseId}/responder-status`, {
    method: "PATCH",
    body: { status: "En route" },
  });
  assert.equal(prematureStatus.response.status, 409);

  await jsonRequest(base, `/api/cases/${caseId}/confirm-police-assignment`, {
    method: "POST",
    body: {},
  });
  const statusChange = await jsonRequest(base, `/api/cases/${caseId}/responder-status`, {
    method: "PATCH",
    body: { status: "En route" },
  });
  assert.equal(statusChange.data.policeConfirmed, true);
  assert.equal(statusChange.data.officialActionConfirmed, false);
  assert.equal(statusChange.data.status, "assigned");

  const confirmation = await jsonRequest(base, `/api/cases/${caseId}/confirm-police-status`, {
    method: "POST",
    body: {},
  });
  assert.equal(confirmation.data.officialActionConfirmed, true);
  assert.ok(confirmation.data.actions.some((entry) => entry.label.includes("simulated")));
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

test("persists case messages and records safe closure in the audit timeline", async (t) => {
  const base = await startTestServer(t);
  const created = await jsonRequest(base, "/api/cases", {
    method: "POST",
    body: {
      danger: "Low",
      silent: true,
      trustedContacts: [],
      notificationChannels: [],
      locationConsent: false,
      recordingConsent: false,
      evidenceConsent: false,
    },
  });
  const caseId = created.data.id;
  const message = await jsonRequest(base, `/api/cases/${caseId}/messages`, {
    method: "POST",
    body: { text: "I am here with you. Can you tell me what support you need?" },
  });
  assert.equal(message.response.status, 201);
  assert.equal(message.data.chat.length, 1);
  assert.equal(message.data.chat[0].from, "RESCUE Control Team · demo");

  const closed = await jsonRequest(base, `/api/cases/${caseId}/close`, {
    method: "POST",
    body: {},
  });
  assert.equal(closed.data.status, "resolved");
  assert.ok(closed.data.actions.some((entry) => entry.label === "Case safely ended by user"));

  const reopen = await jsonRequest(base, `/api/cases/${caseId}/acknowledge`, { method: "POST", body: {} });
  assert.equal(reopen.response.status, 409);
});
