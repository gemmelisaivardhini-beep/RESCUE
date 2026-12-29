import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp, createDatabase } from "./index.mjs";
import { createUser, restorePaderuOperator } from "./auth.mjs";
import stations from "../src/asr-stations.json" with { type: "json" };
import { readFirebaseWebConfig } from "./firebase-auth.mjs";
import twilio from "twilio";

const testContexts = new Map();
const testEmail = "operator@example.test";
const testPassword = "A-secure-test-password!";

async function startTestServer(t, {
  authenticate = true,
  role = "operator",
  name = "Jordan Operator",
  enableBackgroundJobs = false,
  voiceConfig,
  voiceClient,
  firebaseAuthEnabled,
  firebaseTokenVerifier,
} = {}) {
  const { app, db, stopBackgroundJobs, callDueJourneys } = createApp({
    databasePath: ":memory:",
    enableBackgroundJobs,
    voiceConfig,
    voiceClient,
    firebaseAuthEnabled,
    firebaseTokenVerifier,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    stopBackgroundJobs();
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const context = { db, callDueJourneys, cookie: undefined, user: undefined };
  testContexts.set(base, context);
  if (authenticate) {
    const user = await createUser(db, testEmail, testPassword, { name, role });
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword, requiredRole: role }),
    });
    assert.equal(login.status, 200);
    context.cookie = login.headers.get("set-cookie").split(";")[0];
    context.user = user;
  }
  return base;
}

function testPortalURL(base, path, cookie) {
  const url = new URL(path, base);
  if (cookie?.startsWith("rescue_operator_session=")) url.searchParams.set("portal", "operator");
  return url;
}

async function jsonRequest(base, path, { method = "GET", body, authenticated = true, cookie } = {}) {
  const sessionCookie = cookie ?? (authenticated ? testContexts.get(base)?.cookie : undefined);
  const response = await fetch(testPortalURL(base, path, sessionCookie), {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { response, data: await response.json() };
}

test("accepts the configured local Vite origin and rejects unrelated origins", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const accepted = await fetch(`${base}/api/health`, {
    headers: { origin: "http://127.0.0.1:5174" },
  });
  assert.equal(accepted.status, 200);

  const rejected = await fetch(`${base}/api/health`, {
    headers: { origin: "https://attacker.example" },
  });
  assert.equal(rejected.status, 403);
});

test("Firebase exposes only the web settings and requires a matching server project", () => {
  const env = {
    FIREBASE_PROJECT_ID: "example-project",
    VITE_FIREBASE_PROJECT_ID: "example-project",
    VITE_FIREBASE_API_KEY: "public-browser-key",
    VITE_FIREBASE_APP_ID: "example-app",
    VITE_FIREBASE_AUTH_DOMAIN: "example-project.firebaseapp.com",
    FIREBASE_PRIVATE_KEY: "never-return-this",
    FIREBASE_CLIENT_EMAIL: "private@example.test",
  };
  assert.deepEqual(readFirebaseWebConfig(env), {
    apiKey: "public-browser-key",
    authDomain: "example-project.firebaseapp.com",
    projectId: "example-project",
    appId: "example-app",
  });
  assert.equal(readFirebaseWebConfig({ ...env, FIREBASE_PROJECT_ID: "" }), undefined);
  assert.equal(readFirebaseWebConfig({ ...env, VITE_FIREBASE_PROJECT_ID: "other-project" }), undefined);
  assert.equal(readFirebaseWebConfig({ ...env, VITE_FIREBASE_APP_ID: " " }), undefined);
  assert.equal(readFirebaseWebConfig({ ...env, VITE_FIREBASE_AUTH_DOMAIN: "a.test/path" }), undefined);
});

test("Firebase sign-in through a Vercel origin uses real SDK validation without a service key", async (t) => {
  const env = {
    FIREBASE_PROJECT_ID: "example-project",
    VITE_FIREBASE_PROJECT_ID: "example-project",
    VITE_FIREBASE_API_KEY: "public-browser-key",
    VITE_FIREBASE_APP_ID: "example-app",
    VITE_FIREBASE_AUTH_DOMAIN: "example-project.firebaseapp.com",
    RESCUE_FRONTEND_URL: "https://rescue-liart.vercel.app",
    RENDER: "true",
  };
  const previous = { ...process.env };
  Object.assign(process.env, env);
  delete process.env.FIREBASE_PRIVATE_KEY;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  t.after(() => {
    for (const key of [...Object.keys(env), "FIREBASE_PRIVATE_KEY", "FIREBASE_CLIENT_EMAIL"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  const base = await startTestServer(t, { authenticate: false });
  const { response, data } = await jsonRequest(base, "/api/auth/providers");
  assert.equal(data.firebaseEnabled, true);
  assert.deepEqual(data.firebaseConfig, readFirebaseWebConfig(env));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
  const policy = response.headers.get("content-security-policy");
  assert.ok(policy.includes("script-src 'self' https://apis.google.com"));
  assert.ok(policy.includes("frame-src 'self' https://example-project.firebaseapp.com"));

  for (const [origin, expected] of [[env.RESCUE_FRONTEND_URL, 401], [base, 401], ["https://unrelated.vercel.app", 403]]) {
    const login = await fetch(`${base}/api/auth/firebase`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", "x-forwarded-for": "192.0.2.1" },
      body: JSON.stringify({ idToken: "invalid-token" }),
    });
    assert.equal(login.status, expected);
    assert.equal(login.headers.has("set-cookie"), false);
  }
});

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
  const base = await startTestServer(t, { authenticate: false, firebaseAuthEnabled: false });
  const { db } = testContexts.get(base);
  await createUser(db, "google-operator@example.test", password, { name: "Google Operator", role: "operator" });
  const existingMember = await createUser(db, "existing@example.test", password, { name: "Existing Member", role: "member" });

  const providers = await jsonRequest(base, "/api/auth/providers", { authenticated: false });
  assert.deepEqual(providers.data, { googleEnabled: true, firebaseEnabled: false });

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
    let idToken = `${signingInput}.${sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")}`;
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
    const newSession = await sessionResponse.json();
    assert.equal(newSession.authenticated, true);
    assert.equal(newSession.email, email);
    assert.equal(newSession.user.role, "member");
    assert.equal(db.prepare("SELECT user_id FROM google_identities WHERE subject = ?").get("google-subject-123").user_id, newSession.user.id);

    const signIdentity = (nonce, identityEmail, subject) => {
      const identityPayload = Buffer.from(JSON.stringify({
        iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000),
        nonce, sub: subject, email: identityEmail, email_verified: true,
      })).toString("base64url");
      const identityInput = `${header}.${identityPayload}`;
      return `${identityInput}.${sign("RSA-SHA256", Buffer.from(identityInput), privateKey).toString("base64url")}`;
    };
    const existingStart = await originalFetch(`${base}/api/auth/google`, { redirect: "manual" });
    const existingAuth = new URL(existingStart.headers.get("location"));
    idToken = signIdentity(existingAuth.searchParams.get("nonce"), "existing@example.test", "existing-google-subject");
    const existingCallback = await originalFetch(`${base}/api/auth/google/callback?code=existing-code&state=${existingAuth.searchParams.get("state")}`, {
      headers: { cookie: existingStart.headers.get("set-cookie").split(";")[0] }, redirect: "manual",
    });
    assert.equal(new URL(existingCallback.headers.get("location")).searchParams.get("authError"), "google_link_required");
    assert.equal(existingCallback.headers.getSetCookie().some((cookie) => cookie.startsWith("rescue_session=")), false);

    const memberLogin = await originalFetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "existing@example.test", password, requiredRole: "member" }) });
    const memberCookie = memberLogin.headers.get("set-cookie").split(";")[0];
    const linkStart = await originalFetch(`${base}/api/auth/google/link`, { headers: { cookie: memberCookie }, redirect: "manual" });
    assert.equal(linkStart.status, 302);
    const linkAuth = new URL(linkStart.headers.get("location"));
    idToken = signIdentity(linkAuth.searchParams.get("nonce"), "existing@example.test", "existing-google-subject");
    const linkCallback = await originalFetch(`${base}/api/auth/google/callback?code=link-code&state=${linkAuth.searchParams.get("state")}`, {
      headers: { cookie: linkStart.headers.get("set-cookie").split(";")[0] }, redirect: "manual",
    });
    assert.equal(new URL(linkCallback.headers.get("location")).searchParams.get("authNotice"), "google_linked");
    assert.equal(db.prepare("SELECT user_id FROM google_identities WHERE subject = ?").get("existing-google-subject").user_id, existingMember.id);

    const linkedStart = await originalFetch(`${base}/api/auth/google`, { redirect: "manual" });
    const linkedAuth = new URL(linkedStart.headers.get("location"));
    idToken = signIdentity(linkedAuth.searchParams.get("nonce"), "existing@example.test", "existing-google-subject");
    const linkedCallback = await originalFetch(`${base}/api/auth/google/callback?code=linked-code&state=${linkedAuth.searchParams.get("state")}`, {
      headers: { cookie: linkedStart.headers.get("set-cookie").split(";")[0] }, redirect: "manual",
    });
    const linkedCookie = linkedCallback.headers.getSetCookie().find((cookie) => cookie.startsWith("rescue_session=")).split(";")[0];
    const linkedSession = await originalFetch(`${base}/api/auth/session`, { headers: { cookie: linkedCookie } });
    assert.equal((await linkedSession.json()).user.id, existingMember.id);

    const revokedStart = await originalFetch(`${base}/api/auth/google/link`, { headers: { cookie: memberCookie }, redirect: "manual" });
    const revokedAuth = new URL(revokedStart.headers.get("location"));
    await originalFetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie: memberCookie } });
    idToken = signIdentity(revokedAuth.searchParams.get("nonce"), "existing@example.test", "existing-google-subject");
    const revokedCallback = await originalFetch(`${base}/api/auth/google/callback?code=revoked-code&state=${revokedAuth.searchParams.get("state")}`, {
      headers: { cookie: revokedStart.headers.get("set-cookie").split(";")[0] }, redirect: "manual",
    });
    assert.equal(new URL(revokedCallback.headers.get("location")).searchParams.get("authError"), "google_link_expired");
    assert.equal(revokedCallback.headers.getSetCookie().some((cookie) => cookie.startsWith("rescue_session=")), false);

    const operatorStart = await originalFetch(`${base}/api/auth/google`, { redirect: "manual" });
    const operatorAuthorization = new URL(operatorStart.headers.get("location"));
    const operatorStateCookie = operatorStart.headers.get("set-cookie").split(";")[0];
    const operatorPayload = Buffer.from(JSON.stringify({
      iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID,
      exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000),
      nonce: operatorAuthorization.searchParams.get("nonce"), sub: "operator-subject",
      email: "google-operator@example.test", email_verified: true,
    })).toString("base64url");
    const operatorInput = `${header}.${operatorPayload}`;
    idToken = `${operatorInput}.${sign("RSA-SHA256", Buffer.from(operatorInput), privateKey).toString("base64url")}`;
    const operatorCallback = await originalFetch(
      `${base}/api/auth/google/callback?code=operator-code&state=${operatorAuthorization.searchParams.get("state")}`,
      { headers: { cookie: operatorStateCookie }, redirect: "manual" },
    );
    assert.equal(operatorCallback.status, 302);
    assert.equal(new URL(operatorCallback.headers.get("location")).searchParams.get("authError"), "google_member_only");
    assert.equal(operatorCallback.headers.getSetCookie().some((cookie) => cookie.startsWith("rescue_session=")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Firebase Google sign-in provisions verified members, rejects collisions, and creates app sessions", async (t) => {
  const identities = new Map([
    ["verified-google-token", {
      uid: "firebase-member-uid",
      email: "firebase-member@example.test",
      name: "Firebase Member",
      emailVerified: true,
      provider: "google.com",
    }],
    ["unverified-google-token", {
      uid: "unverified-uid",
      email: "unverified@example.test",
      name: "Unverified",
      emailVerified: false,
      provider: "google.com",
    }],
    ["password-provider-token", {
      uid: "password-uid",
      email: "password@example.test",
      name: "Password User",
      emailVerified: true,
      provider: "password",
    }],
    ["duplicate-email-token", {
      uid: "duplicate-email-uid",
      email: "firebase-member@example.test",
      name: "Different Google User",
      emailVerified: true,
      provider: "google.com",
    }],
  ]);
  const base = await startTestServer(t, {
    authenticate: false,
    firebaseAuthEnabled: true,
    firebaseTokenVerifier: async (token) => {
      const identity = identities.get(token);
      if (!identity) throw Object.assign(new Error("Invalid test token."), { code: "auth/invalid-id-token" });
      return identity;
    },
  });

  const disabledConfig = await jsonRequest(base, "/api/auth/providers", { authenticated: false });
  assert.equal(disabledConfig.data.firebaseEnabled, true);

  const invalidToken = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "invalid-token" },
  });
  assert.equal(invalidToken.response.status, 401);

  const unverified = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "unverified-google-token" },
  });
  assert.equal(unverified.response.status, 401);

  const nonGoogle = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "password-provider-token" },
  });
  assert.equal(nonGoogle.response.status, 401);

  const registered = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "verified-google-token" },
  });
  assert.equal(registered.response.status, 201);
  assert.equal(registered.data.user.email, "firebase-member@example.test");
  assert.equal(registered.data.user.role, "member");
  const cookie = registered.response.headers.get("set-cookie").split(";")[0];

  const session = await jsonRequest(base, "/api/auth/session", { authenticated: false, cookie });
  assert.equal(session.data.authenticated, true);
  assert.equal(session.data.user.id, registered.data.user.id);

  const repeatedLogin = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "verified-google-token" },
  });
  assert.equal(repeatedLogin.response.status, 200);
  assert.equal(repeatedLogin.data.user.id, registered.data.user.id);

  const duplicateEmail = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "duplicate-email-token" },
  });
  assert.equal(duplicateEmail.response.status, 409);
});

test("Firebase Google can be linked only to the signed-in matching member account", async (t) => {
  const identity = {
    uid: "firebase-existing-member",
    email: "existing-member@example.test",
    name: "Existing Member",
    emailVerified: true,
    provider: "google.com",
  };
  const base = await startTestServer(t, {
    authenticate: false,
    firebaseAuthEnabled: true,
    firebaseTokenVerifier: async (token) =>
      token === "wrong-email-token" ? { ...identity, email: "other@example.test" } : identity,
  });
  const { db } = testContexts.get(base);
  const existing = await createUser(db, identity.email, testPassword, { name: identity.name });
  const login = await jsonRequest(base, "/api/auth/login", {
    method: "POST",
    authenticated: false,
    body: { email: identity.email, password: testPassword, requiredRole: "member" },
  });
  assert.equal(login.response.status, 200);
  const cookie = login.response.headers.get("set-cookie").split(";")[0];

  const linked = await jsonRequest(base, "/api/auth/firebase/link", {
    method: "POST",
    authenticated: false,
    cookie,
    body: { idToken: "verified-google-token" },
  });
  assert.equal(linked.response.status, 200);
  assert.equal(linked.data.linked, true);
  const firebaseLogin = await jsonRequest(base, "/api/auth/firebase", {
    method: "POST",
    authenticated: false,
    body: { idToken: "verified-google-token" },
  });
  assert.equal(firebaseLogin.response.status, 200);
  assert.equal(firebaseLogin.data.user.id, existing.id);

  const wrongEmail = await jsonRequest(base, "/api/auth/firebase/link", {
    method: "POST",
    authenticated: false,
    cookie,
    body: { idToken: "wrong-email-token" },
  });
  assert.equal(wrongEmail.response.status, 409);

  const otherIdentity = await jsonRequest(base, "/api/auth/firebase/link", {
    method: "POST",
    authenticated: false,
    body: { idToken: "verified-google-token" },
  });
  assert.equal(otherIdentity.response.status, 403);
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

  const operatorRegistration = await jsonRequest(base, "/api/auth/register", {
    method: "POST", authenticated: false,
    body: { name: "Impersonator", email: "operator-claim@example.test", password: "SafePassword123!", role: "operator" },
  });
  assert.equal(operatorRegistration.response.status, 403);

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

  const memberControlLogin = await jsonRequest(base, "/api/auth/login", {
    method: "POST", authenticated: false,
    body: { email: "ava@example.test", password: "SafePassword123!", requiredRole: "operator" },
  });
  assert.equal(memberControlLogin.response.status, 403);
  assert.equal(memberControlLogin.response.headers.get("set-cookie"), null);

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

test("Control Room sign-in accepts provisioned operators", async (t) => {
  const base = await startTestServer(t, { role: "operator" });
  const result = await jsonRequest(base, "/api/auth/login", {
    method: "POST", authenticated: false,
    body: { email: testEmail, password: testPassword, requiredRole: "operator" },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.role, "operator");
  assert.match(result.response.headers.get("set-cookie"), /HttpOnly/);
  for (const role of ["member", undefined]) {
    const userLogin = await jsonRequest(base, "/api/auth/login", {
      method: "POST", authenticated: false,
      body: { email: testEmail, password: testPassword, ...(role ? { requiredRole: role } : {}) },
    });
    assert.equal(userLogin.response.status, 403);
    assert.equal(userLogin.response.headers.get("set-cookie"), null);
    assert.match(userLogin.data.error, /Control Room sign-in/);
  }
});

test("the member and Control Room keep independent role-bound sessions in the same browser", async (t) => {
  const base = await startTestServer(t);
  const operator = testContexts.get(base).cookie;
  assert.match(operator, /^rescue_operator_session=/);
  const { response } = await jsonRequest(base, "/api/auth/register", {
    method: "POST", authenticated: false,
    body: { email: "member@example.test", name: "Member", password: testPassword },
  });
  const member = response.headers.get("set-cookie").split(";")[0];
  assert.match(member, /^rescue_session=/);
  const both = `${member}; ${operator}`;
  const request = (path, cookie = both, method = "GET") =>
    fetch(base + path, { method, headers: { cookie } });
  const session = "/api/auth/session";
  const control = session + "?portal=operator";
  assert.equal((await (await request(session)).json()).user.role, "member");
  assert.equal((await (await request(control)).json()).user.role, "operator");
  assert.equal((await (await request(control, member)).json()).authenticated, false);
  assert.equal((await (await request(session, operator)).json()).authenticated, false);
  assert.equal((await request("/api/operators?portal=operator", member.replace("rescue_session", "rescue_operator_session"))).status, 401);
  assert.equal((await request("/api/operators")).status, 403);
  assert.equal((await request("/api/operators?portal=operator")).status, 200);
  const logout = await request("/api/auth/logout?portal=operator", both, "POST");
  assert.match(logout.headers.get("set-cookie"), /^rescue_operator_session=;.*Max-Age=0/);
  assert.equal((await (await request(control)).json()).authenticated, false);
  assert.equal((await (await request(session)).json()).user.role, "member");
});

test("the server can restore only the preconfigured operator across empty SQLite instances", async (t) => {
  const email = "controlroom@paderu";
  const source = createDatabase(":memory:");
  t.after(() => source.close());
  await createUser(source, email, testPassword, { role: "operator" });
  const row = source.prepare("SELECT password_salt, password_hash FROM users WHERE email = ?").get(email);
  const verifier = `scrypt-v1:${row.password_salt}:${row.password_hash}`;
  for (let restart = 0; restart < 2; restart++) {
    const base = await startTestServer(t, { authenticate: false });
    const { db } = testContexts.get(base);
    assert.equal(restorePaderuOperator(db, undefined), false);
    assert.throws(() => restorePaderuOperator(db, "invalid"), /Invalid RESCUE/);
    assert.throws(() => restorePaderuOperator(db, verifier + ":another-account"), /Invalid RESCUE/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").get().count, 0);
    assert.equal(restorePaderuOperator(db, verifier), true);
    const id = db.prepare("SELECT id FROM users WHERE email = ?").get(email).id;
    assert.equal(restorePaderuOperator(db, verifier), true);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").get().count, 1);
    const login = (password, requiredRole) => jsonRequest(base, "/api/auth/login?portal=operator", {
      method: "POST", body: { email, password, requiredRole },
    });
    assert.equal((await login("Invalid-password", "operator")).response.status, 401);
    assert.equal((await login(testPassword, "member")).response.status, 403);
    const { response, data } = await login(testPassword, "operator");
    assert.equal(response.status, 200);
    assert.equal(data.user.id, id);
    assert.equal(data.user.role, "operator");
    assert.ok(!JSON.stringify(data).includes(row.password_hash));
    const cookie = response.headers.get("set-cookie").split(";")[0];
    assert.match(cookie, /^rescue_operator_session=/);
    assert.equal((await jsonRequest(base, "/api/operators", { cookie })).response.status, 200);
    db.prepare("UPDATE users SET role = 'member' WHERE id = ?").run(id);
    assert.throws(() => restorePaderuOperator(db, verifier), /conflicts/);
    assert.equal(db.prepare("SELECT role FROM users WHERE id = ?").get(id).role, "member");
  }
});

test("the requested local operator identifier works only when provisioned as an operator", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const registration = await jsonRequest(base, "/api/auth/register", {
    method: "POST", authenticated: false,
    body: { name: "Member", email: "controlroom@paderu", password: "ExamplePassword!" },
  });
  assert.equal(registration.response.status, 400);
  const { db } = testContexts.get(base);
  const operator = await createUser(db, "controlroom@paderu", "ExamplePassword!", { name: "Control Room", role: "operator" });
  const login = await jsonRequest(base, "/api/auth/login", {
    method: "POST", authenticated: false,
    body: { email: "controlroom@paderu", password: "ExamplePassword!", requiredRole: "operator" },
  });
  assert.equal(login.response.status, 200);
  assert.equal(login.data.user.id, operator.id);
  assert.equal(login.data.user.role, "operator");
  const wrong = await jsonRequest(base, "/api/auth/login", {
    method: "POST", authenticated: false,
    body: { email: "controlroom@paderu", password: "wrong-password", requiredRole: "operator" },
  });
  assert.equal(wrong.response.status, 401);
});

test("ASR station selection stays with the operator session and keeps the district queue shared", async (t) => {
  const base = await startTestServer(t, { authenticate: false });
  const { db } = testContexts.get(base);
  const email = "controlroom@paderu";
  const operator = await createUser(db, email, testPassword, { name: "Paderu Control Room", role: "operator" });
  const login = (station, credentials = {}) => jsonRequest(base, "/api/auth/login?portal=operator", {
    method: "POST", body: { email, password: testPassword, requiredRole: "operator", station, ...credentials },
  });
  assert.equal((await login("Unknown")).response.status, 400);
  assert.equal((await login("Mampa", { email: "controlroom@mampa" })).response.status, 400);
  assert.equal((await login("Mampa", { password: "wrong-password" })).response.status, 401);
  const first = await login("Mampa");
  assert.equal(first.data.user.station, "Mampa");
  assert.equal(first.data.user.id, operator.id);
  const cookie = first.response.headers.get("set-cookie").split(";")[0];
  const second = await login("Sileru");
  const otherCookie = second.response.headers.get("set-cookie").split(";")[0];
  const change = (station, session = cookie) => jsonRequest(base, "/api/auth/station", {
    method: "PATCH", cookie: session, body: { station },
  });
  assert.equal((await change("Paderu", "")).response.status, 401);
  const registration = await jsonRequest(base, "/api/auth/register", {
    method: "POST", body: { name: "Member", email: "district@example.test", password: testPassword },
  });
  const member = registration.response.headers.get("set-cookie").split(";")[0];
  assert.equal((await change("Paderu", member)).response.status, 403);
  const alert = await jsonRequest(base, "/api/cases", { method: "POST", cookie: member, body: {} });
  const ack = await jsonRequest(base, `/api/cases/${alert.data.id}/acknowledge`, { method: "POST", cookie, body: {} });
  assert.equal(ack.data.actions.at(-1).actor, "Paderu Control Room · RESCUE / Mampa");
  for (const station of Object.keys(stations)) {
    assert.equal((await change(station)).data.station, station);
    assert.equal((await jsonRequest(base, "/api/auth/session", { cookie })).data.user.station, station);
    assert.equal((await jsonRequest(base, "/api/cases", { cookie })).data[0].id, alert.data.id);
  }
  assert.equal((await change("Araku Valley")).response.status, 200);
  for (const invalid of ["", "__proto__", "constructor", ["Paderu"], null]) {
    assert.equal((await change(invalid)).response.status, 400);
  }
  assert.equal((await jsonRequest(base, "/api/auth/session", { cookie })).data.user.station, "Araku Valley");
  assert.equal((await jsonRequest(base, "/api/profile", { cookie })).data.station, "Araku Valley");
  assert.equal((await jsonRequest(base, "/api/profile", { cookie: member })).data.station, undefined);
  assert.equal((await jsonRequest(base, "/api/auth/session", { cookie: otherCookie })).data.user.station, "Sileru");
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: otherCookie })).data[0].id, alert.data.id);
  assert.equal((await jsonRequest(base, "/api/operators", { cookie })).data.length, 1);
  const closed = await jsonRequest(base, `/api/cases/${alert.data.id}/close`, { method: "POST", cookie, body: {} });
  assert.equal(closed.data.actions.at(-1).actor, "Paderu Control Room · RESCUE / Araku Valley");
  assert.equal(closed.data.policeConfirmed, false);
});

test("expires Safe-Walk on the server without an open browser and preserves its case in history", async (t) => {
  const base = await startTestServer(t, { role: "member", enableBackgroundJobs: true });
  const started = await jsonRequest(base, "/api/check-ins", {
    method: "POST", body: { destination: "Home", durationMinutes: 10 },
  });
  assert.equal(started.response.status, 201);
  const { db, user } = testContexts.get(base);
  db.prepare("UPDATE check_ins SET expires_at = ? WHERE id = ?")
    .run(new Date(Date.now() - 1000).toISOString(), started.data.id);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const row = db.prepare("SELECT status, case_id FROM check_ins WHERE id = ?").get(started.data.id);
  assert.equal(row.status, "escalated");
  assert.ok(row.case_id);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cases WHERE user_id = ?").get(user.id).count, 1);
  const history = await jsonRequest(base, "/api/cases");
  assert.equal(history.data[0].id, row.case_id);
  assert.ok(history.data[0].actions.some((entry) => entry.label.includes("timer expired")));
});

test("live events reach the case owner and operators but not another member", async (t) => {
  const base = await startTestServer(t, { role: "operator" });
  const register = async (email) => {
    const result = await jsonRequest(base, "/api/auth/register", {
      method: "POST", authenticated: false, body: { name: "Member", email, password: "SafePassword123!" },
    });
    return result.response.headers.get("set-cookie").split(";")[0];
  };
  const ownerCookie = await register("owner-events@example.test");
  const otherCookie = await register("other-events@example.test");
  const openStream = async (cookie) => {
    const abort = new AbortController();
    const response = await fetch(testPortalURL(base, "/api/events", cookie), { headers: { cookie }, signal: abort.signal });
    const reader = response.body.getReader();
    await reader.read();
    return { abort, reader };
  };
  const owner = await openStream(ownerCookie);
  const other = await openStream(otherCookie);
  const operator = await openStream(testContexts.get(base).cookie);
  try {
    const created = await jsonRequest(base, "/api/cases", { method: "POST", cookie: ownerCookie, body: {} });
    assert.equal(created.response.status, 201);
    const decoder = new TextDecoder();
    assert.match(decoder.decode((await owner.reader.read()).value), /rescue-alert-created/);
    assert.match(decoder.decode((await operator.reader.read()).value), /rescue-alert-created/);
    const otherEvent = await Promise.race([
      other.reader.read().then(() => "received", () => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("none"), 100)),
    ]);
    assert.equal(otherEvent, "none");
  } finally {
    owner.abort.abort(); other.abort.abort(); operator.abort.abort();
  }
});

test("profile and trusted-contact updates reach the same user's other session", async (t) => {
  const base = await startTestServer(t, { role: "member" });
  const secondLogin = await jsonRequest(base, "/api/auth/login", { method: "POST", authenticated: false, body: { email: testEmail, password: testPassword } });
  const cookie = secondLogin.response.headers.get("set-cookie").split(";")[0];
  const controller = new AbortController();
  const stream = await fetch(`${base}/api/events`, { headers: { cookie }, signal: controller.signal });
  const reader = stream.body.getReader();
  await reader.read();
  try {
    const profile = await jsonRequest(base, "/api/profile", { method: "PUT", body: { name: "Updated Member" } });
    assert.equal(profile.response.status, 200);
    assert.match(new TextDecoder().decode((await reader.read()).value), /profile-updated/);
    assert.equal((await jsonRequest(base, "/api/profile")).data.name, "Updated Member");
    const contact = await jsonRequest(base, "/api/contacts", { method: "POST", body: { name: "Contact", phone: "9876543210", relationship: "Friend" } });
    assert.equal(contact.response.status, 201);
    assert.match(new TextDecoder().decode((await reader.read()).value), /trusted-circle-updated/);
    assert.equal((await jsonRequest(base, "/api/contacts")).data[0].name, "Contact");
  } finally {
    controller.abort();
  }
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
  assert.equal(list.data.length, 0);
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

  // Only operators can read history and audit logs.
  const crossAudit = await jsonRequest(base, `/api/audit?caseId=${created.data.id}`, { cookie: cookieB });
  assert.equal(crossAudit.response.status, 403);
  const memberAudit = await jsonRequest(base, "/api/audit", { cookie: cookieA });
  assert.equal(memberAudit.response.status, 403);
  const operatorAudit = await jsonRequest(base, "/api/audit");
  assert.ok(operatorAudit.data.some((entry) => entry.caseId === created.data.id));

  // Owner can close case
  const closed = await jsonRequest(base, `/api/cases/${created.data.id}/close`, {
    method: "POST",
    cookie: cookieA,
    body: {},
  });
  assert.equal(closed.response.status, 200);
  assert.equal(closed.data.status, "resolved");
  assert.ok(closed.data.actions.some((entry) => entry.label === "Case safely ended by user"));
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: cookieA })).data.length, 0);
  assert.equal((await jsonRequest(base, "/api/cases")).data.length, 1);

  const reopen = await jsonRequest(base, `/api/cases/${created.data.id}/acknowledge`, { method: "POST", body: {} });
  assert.equal(reopen.response.status, 409);
});

test("operator progress requires acknowledgement before assigning support and keeps history private", async (t) => {
  const base = await startTestServer(t);
  const member = await jsonRequest(base, "/api/auth/register", {
    method: "POST", authenticated: false,
    body: { name: "History Member", email: "history@example.test", password: "SafePassword123!" },
  });
  const cookie = member.response.headers.get("set-cookie").split(";")[0];
  const checkIn = await jsonRequest(base, "/api/check-ins", { method: "POST", cookie, body: { destination: "Home", durationMinutes: 10 } });
  await jsonRequest(base, `/api/check-ins/${checkIn.data.id}/complete`, { method: "POST", cookie, body: {} });
  assert.deepEqual((await jsonRequest(base, "/api/check-ins", { cookie })).data, []);
  const history = await jsonRequest(base, "/api/check-ins");
  assert.equal(history.data[0].userName, "History Member");
  assert.equal(history.data[0].status, "safe");

  const created = await jsonRequest(base, "/api/cases", { method: "POST", cookie, body: {} });
  const id = created.data.id;
  const support = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Control Lead", phone: "+15550001111", operatorEmail: testEmail } });
  assert.equal(support.response.status, 201);
  await jsonRequest(base, `/api/responders/${support.data.id}/verify`, { method: "POST", body: {} });
  const assignFirst = await jsonRequest(base, `/api/cases/${id}/assign`, { method: "POST", body: { responderId: support.data.id } });
  assert.equal(assignFirst.response.status, 409);
  const acknowledged = await jsonRequest(base, `/api/cases/${id}/acknowledge`, { method: "POST", body: {} });
  assert.equal(acknowledged.data.status, "acknowledged");
  const assigned = await jsonRequest(base, `/api/cases/${id}/assign`, { method: "POST", body: { responderId: support.data.id } });
  assert.equal(assigned.data.status, "assigned");
  const started = await jsonRequest(base, `/api/cases/${id}/responder-status`, { method: "PATCH", body: { status: "Case in progress" } });
  assert.equal(started.data.status, "in-progress");
  assert.equal(started.data.policeConfirmed, false);
  assert.ok(started.data.actions.some((entry) => entry.label === "Control Team acknowledged the alert"));
  const resolved = await jsonRequest(base, `/api/cases/${id}/responder-status`, { method: "PATCH", body: { status: "Case resolved" } });
  assert.equal(resolved.data.status, "resolved");
  assert.ok(resolved.data.actions.some((entry) => entry.label === "Responder status updated: Case resolved"));
  assert.equal((await jsonRequest(base, `/api/cases/${id}/assign`, { method: "POST", body: { responderId: support.data.id } })).response.status, 409);
  assert.equal((await jsonRequest(base, `/api/cases/${id}/responder-status`, { method: "PATCH", body: { status: "En route" } })).response.status, 409);
  assert.equal((await jsonRequest(base, `/api/cases/${id}/messages`, { method: "POST", body: { text: "Follow-up" } })).response.status, 409);
});

test("linked support members can accept their own assignment and members see only assigned contact details", async (t) => {
  const base = await startTestServer(t);
  const { db } = testContexts.get(base);
  assert.deepEqual((await jsonRequest(base, "/api/responders")).data, []);
  const supportUser = await createUser(db, "support@example.test", testPassword, { name: "Support Operator", role: "operator" });
  const supportLogin = await jsonRequest(base, "/api/auth/login", { method: "POST", authenticated: false, body: { email: "support@example.test", password: testPassword, requiredRole: "operator" } });
  const supportCookie = supportLogin.response.headers.get("set-cookie").split(";")[0];
  const reg = await jsonRequest(base, "/api/auth/register", { method: "POST", authenticated: false, body: { name: "Member", email: "member@example.test", password: testPassword } });
  const memberCookie = reg.response.headers.get("set-cookie").split(";")[0];
  const other = await jsonRequest(base, "/api/auth/register", { method: "POST", authenticated: false, body: { name: "Other", email: "other@example.test", password: testPassword } });
  const otherCookie = other.response.headers.get("set-cookie").split(";")[0];
  assert.equal((await jsonRequest(base, "/api/operators", { cookie: memberCookie })).response.status, 403);
  const operatorList = await jsonRequest(base, "/api/operators");
  assert.equal(operatorList.response.status, 200);
  assert.ok(operatorList.data.some((account) => account.email === "support@example.test" && account.linkedResponderCount === 0));
  assert.ok(operatorList.data.every((account) => account.email !== "member@example.test"));
  const invalid = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Support", phone: "123", operatorEmail: "support@example.test" } });
  assert.equal(invalid.response.status, 400);
  const nonexistent = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Support", phone: "9876543210", operatorEmail: "operator@example.com" } });
  assert.equal(nonexistent.response.status, 400);
  const support = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Support", phone: "9876543210", operatorEmail: "support@example.test" } });
  assert.equal(support.response.status, 201);
  assert.equal(support.data.operatorUserId, supportUser.id);
  assert.equal(support.data.phone, "+919876543210");
  assert.equal((await jsonRequest(base, "/api/operators")).data.find((account) => account.email === "support@example.test").linkedResponderCount, 1);
  assert.deepEqual((await jsonRequest(base, "/api/responders", { cookie: memberCookie })).data, []);
  await jsonRequest(base, `/api/responders/${support.data.id}/verify`, { method: "POST", body: {} });
  const created = await jsonRequest(base, "/api/cases", { method: "POST", cookie: memberCookie, body: {} });
  await jsonRequest(base, `/api/cases/${created.data.id}/acknowledge`, { method: "POST", body: {} });
  const assigned = await jsonRequest(base, `/api/cases/${created.data.id}/assign`, { method: "POST", body: { responderId: support.data.id } });
  assert.equal(assigned.data.assignmentAcceptedAt, null);
  const memberRoster = await jsonRequest(base, "/api/responders", { cookie: memberCookie });
  assert.equal(memberRoster.data.length, 1);
  assert.equal(memberRoster.data[0].phone, "+919876543210");
  assert.equal(memberRoster.data[0].operatorEmail, undefined);
  assert.equal(memberRoster.data[0].operatorUserId, undefined);
  assert.deepEqual((await jsonRequest(base, "/api/responders", { cookie: otherCookie })).data, []);
  assert.equal((await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", body: {} })).response.status, 403);
  const accepted = await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", cookie: supportCookie, body: {} });
  assert.equal(accepted.response.status, 200);
  assert.equal(accepted.data.assignmentAcceptedBy, "Support Operator");
  assert.ok(accepted.data.assignmentAcceptedAt);
  assert.equal((await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", cookie: supportCookie, body: {} })).response.status, 409);
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: memberCookie })).data[0].assignmentAcceptedBy, "Support Operator");
  const updated = await jsonRequest(base, `/api/responders/${support.data.id}`, { method: "PATCH", body: { phone: "+15550003333" } });
  assert.equal(updated.data.phone, "+15550003333");
  assert.equal((await jsonRequest(base, "/api/responders", { cookie: memberCookie })).data[0].phone, "+15550003333");
  const blockedLink = await jsonRequest(base, `/api/responders/${support.data.id}`, { method: "PATCH", body: { operatorEmail: testEmail } });
  assert.equal(blockedLink.response.status, 409);
  const replacement = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Replacement", phone: "+15550004444", operatorEmail: testEmail } });
  await jsonRequest(base, `/api/responders/${replacement.data.id}/verify`, { method: "POST", body: {} });
  const reassigned = await jsonRequest(base, `/api/cases/${created.data.id}/assign`, { method: "POST", body: { responderId: replacement.data.id } });
  assert.equal(reassigned.data.assignmentAcceptedAt, null);
  assert.equal((await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", cookie: supportCookie, body: {} })).response.status, 403);
  assert.equal((await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", body: {} })).response.status, 200);
});

test("unread alerts are tracked independently for each operator", async (t) => {
  const base = await startTestServer(t);
  const { db } = testContexts.get(base);
  await createUser(db, "second-operator@example.test", testPassword, { name: "Second Operator", role: "operator" });
  const secondLogin = await jsonRequest(base, "/api/auth/login", { method: "POST", authenticated: false, body: { email: "second-operator@example.test", password: testPassword, requiredRole: "operator" } });
  const secondCookie = secondLogin.response.headers.get("set-cookie").split(";")[0];
  const member = await jsonRequest(base, "/api/auth/register", { method: "POST", authenticated: false, body: { name: "Member", email: "unread-member@example.test", password: testPassword } });
  const memberCookie = member.response.headers.get("set-cookie").split(";")[0];
  const created = await jsonRequest(base, "/api/cases", { method: "POST", cookie: memberCookie, body: {} });
  assert.equal(created.response.status, 201);
  const caseId = created.data.id;
  assert.equal((await jsonRequest(base, "/api/cases")).data[0].isUnread, true);
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: secondCookie })).data[0].isUnread, true);
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: memberCookie })).data[0].isUnread, undefined);
  assert.equal((await jsonRequest(base, `/api/cases/${caseId}/read`, { method: "POST", cookie: memberCookie, body: {} })).response.status, 403);
  assert.equal((await jsonRequest(base, `/api/cases/${caseId}/read`, { method: "POST", body: {} })).response.status, 200);
  assert.equal((await jsonRequest(base, "/api/cases")).data[0].isUnread, false);
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: secondCookie })).data[0].isUnread, true);
  assert.equal((await jsonRequest(base, `/api/cases/${caseId}/read`, { method: "POST", body: {} })).response.status, 200);
  const second = await jsonRequest(base, "/api/cases", { method: "POST", cookie: memberCookie, body: {} });
  const operatorCases = (await jsonRequest(base, "/api/cases")).data;
  assert.equal(operatorCases.find((item) => item.id === second.data.id).isUnread, true);
  assert.equal(operatorCases.find((item) => item.id === caseId).isUnread, false);
});

test("one operator can coordinate multiple station profiles without creating logins for their contacts", async (t) => {
  const base = await startTestServer(t);
  const { db } = testContexts.get(base);
  const invalid = await jsonRequest(base, "/api/responders", { method: "POST", body: { name: "Support", phone: "9876543210", contactEmail: "not-an-email" } });
  assert.equal(invalid.response.status, 400);
  const profile = { name: "Support", phone: "9876543210", contactEmail: "support@gmail.com", station: "Sileru" };
  const add = (body) => jsonRequest(base, "/api/responders", { method: "POST", body });
  assert.equal((await add(profile)).response.status, 400);
  assert.equal((await add({ ...profile, operatorEmail: testEmail, station: "Unknown" })).response.status, 400);
  const support = await add({ ...profile, operatorEmail: testEmail });
  assert.equal(support.response.status, 201);
  assert.equal(support.data.contactEmail, "support@gmail.com");
  assert.equal(support.data.phone, "+919876543210");
  assert.equal(support.data.operatorUserId, testContexts.get(base).user.id);
  assert.equal(support.data.station, "Sileru");
  const other = await add({ ...profile, name: "Support 2", station: "Mampa", contactEmail: "", operatorEmail: testEmail });
  assert.equal(other.response.status, 201);
  await jsonRequest(base, `/api/responders/${other.data.id}/verify`, { method: "POST", body: {} });
  const moved = await jsonRequest(base, `/api/responders/${other.data.id}`, { method: "PATCH", body: { station: "Koyyuru" } });
  assert.equal(moved.data.station, "Koyyuru");
  assert.equal(moved.data.verified, false);
  assert.equal((await jsonRequest(base, `/api/responders/${other.data.id}`, { method: "PATCH", body: { operatorEmail: null } })).response.status, 400);
  assert.equal(support.data.verified, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users WHERE email = ?").get("support@gmail.com").count, 0);
  assert.ok(!(await jsonRequest(base, "/api/operators")).data.some((account) => account.email === "support@gmail.com"));
  const approved = await jsonRequest(base, `/api/responders/${support.data.id}/verify`, { method: "POST", body: {} });
  assert.equal(approved.data.verified, true);

  const member = await jsonRequest(base, "/api/auth/register", { method: "POST", authenticated: false, body: { name: "Member", email: "member@example.test", password: testPassword } });
  const memberCookie = member.response.headers.get("set-cookie").split(";")[0];
  assert.equal((await jsonRequest(base, "/api/operators", { cookie: memberCookie })).response.status, 403);
  const created = await jsonRequest(base, "/api/cases", { method: "POST", cookie: memberCookie, body: {} });
  await jsonRequest(base, `/api/cases/${created.data.id}/acknowledge`, { method: "POST", body: {} });
  const assigned = await jsonRequest(base, `/api/cases/${created.data.id}/assign`, { method: "POST", body: { responderId: support.data.id } });
  assert.equal(assigned.response.status, 200);
  assert.equal(assigned.data.assignmentHasOperatorAccount, true);
  assert.equal(assigned.data.assignedResponder.station, "Sileru");
  assert.equal(assigned.data.assignmentAcceptedAt, null);
  assert.equal(assigned.data.assignedResponder.name, "Support");
  assert.equal(assigned.data.assignedResponder.phone, "+919876543210");
  assert.equal(assigned.data.assignedResponder.contactEmail, "support@gmail.com");
  assert.equal(assigned.data.assignedResponder.operatorUserId, undefined);
  const loadedCase = (await jsonRequest(base, "/api/cases", { cookie: memberCookie })).data[0];
  assert.equal(loadedCase.assignedResponder.id, support.data.id);
  assert.equal(loadedCase.assignedResponder.phone, "+919876543210");
  const roster = await jsonRequest(base, "/api/responders", { cookie: memberCookie });
  assert.equal(roster.data.length, 1);
  assert.equal(roster.data[0].contactEmail, "support@gmail.com");
  assert.equal(roster.data[0].phone, "+919876543210");
  assert.equal((await jsonRequest(base, `/api/cases/${created.data.id}/accept-assignment`, { method: "POST", body: {} })).response.status, 200);
  assert.equal((await jsonRequest(base, `/api/responders/${support.data.id}`, { method: "PATCH", body: { station: "Paderu" } })).response.status, 409);
  const edited = await jsonRequest(base, `/api/responders/${support.data.id}`, { method: "PATCH", body: { phone: "98765 43211" } });
  assert.equal(edited.data.phone, "+919876543211");
  assert.equal((await jsonRequest(base, "/api/cases", { cookie: memberCookie })).data[0].assignedResponder.phone, "+919876543211");
});

test("journey passcodes verify privately and a missed check creates a local alert", async (t) => {
  const base = await startTestServer(t, { role: "member", enableBackgroundJobs: true });
  const created = await jsonRequest(base, "/api/check-ins", { method: "POST", body: {
    destination: "Home", durationMinutes: 30, passcode: "592761", location: "Station",
  } });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.requiresPasscode, true);
  assert.ok(created.data.nextCheckAt);
  assert.equal(JSON.stringify(created.data).includes("592761"), false);
  assert.equal(created.data.checkin_pin_hash, undefined);
  const bad = await jsonRequest(base, `/api/check-ins/${created.data.id}/verify`, { method: "POST", body: { passcode: "000000" } });
  assert.equal(bad.response.status, 403);
  const verified = await jsonRequest(base, `/api/check-ins/${created.data.id}/verify`, { method: "POST", body: { passcode: "592761" } });
  assert.equal(verified.response.status, 200);
  assert.ok(verified.data.lastCheckAt);
  const { db } = testContexts.get(base);
  const row = db.prepare("SELECT checkin_pin_hash FROM check_ins WHERE id = ?").get(created.data.id);
  assert.notEqual(row.checkin_pin_hash, "592761");
  db.prepare("UPDATE check_ins SET next_check_at = ? WHERE id = ?").run(new Date(Date.now() - 121000).toISOString(), created.data.id);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  const expired = db.prepare("SELECT status, case_id FROM check_ins WHERE id = ?").get(created.data.id);
  assert.equal(expired.status, "escalated");
  const alert = (await jsonRequest(base, "/api/cases")).data.find((item) => item.id === expired.case_id);
  assert.ok(alert.actions.some((entry) => entry.label.includes("Journey check-in missed")));
  assert.equal(alert.location, "Station");
});

test("Twilio journey calls require consent, verify signed callbacks, and never treat an unanswered call as safe", async (t) => {
  const voiceConfig = { accountSid: `AC${"a".repeat(32)}`, authToken: "test-secret", from: "+15550001111", publicOrigin: "https://voice.example.test" };
  const callRequests = [];
  const voiceClient = { calls: { create: async (params) => {
    callRequests.push(params);
    return { sid: `CA${String(callRequests.length).padStart(32, "0")}` };
  } } };
  const base = await startTestServer(t, { role: "member", voiceConfig, voiceClient });
  const { db, callDueJourneys } = testContexts.get(base);
  assert.deepEqual((await jsonRequest(base, "/api/voice")).data, { configured: true });
  const created = await jsonRequest(base, "/api/check-ins", { method: "POST", body: {
    destination: "Home", durationMinutes: 30, passcode: "483921", voiceConsent: true,
    voicePhone: "+15550002222", voiceLanguage: "te",
  } });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.voiceCallsEnabled, true);
  db.prepare("UPDATE check_ins SET next_check_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), created.data.id);
  await callDueJourneys();
  await callDueJourneys();
  assert.equal(callRequests.length, 1);
  assert.equal(callRequests[0].to, "+15550002222");
  assert.equal(callRequests[0].record, false);
  const attempt = db.prepare("SELECT * FROM journey_call_attempts WHERE check_in_id = ?").get(created.data.id);
  const form = { AccountSid: voiceConfig.accountSid, CallSid: `CA${"0".repeat(31)}1` };
  const postVoice = async (kind, values, signature = true) => {
    const path = `/api/voice/${kind}/${attempt.id}`;
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    if (signature) headers["x-twilio-signature"] = twilio.getExpectedTwilioSignature(voiceConfig.authToken, `${voiceConfig.publicOrigin}${path}`, values);
    return fetch(`${base}${path}`, { method: "POST", headers, body: new URLSearchParams(values) });
  };
  assert.equal((await postVoice("twiml", form, false)).status, 403);
  const instructions = await postVoice("twiml", form);
  assert.equal(instructions.status, 200);
  const xml = await instructions.text();
  assert.match(xml, /<Gather/);
  assert.match(xml, /te-IN/);
  assert.equal(xml.includes("483921"), false);
  const invalid = await postVoice("result", { ...form, Digits: "000000" });
  assert.equal(invalid.status, 200);
  assert.equal(db.prepare("SELECT status FROM journey_call_attempts WHERE id = ?").get(attempt.id).status, "unverified");
  assert.equal(db.prepare("SELECT last_check_at FROM check_ins WHERE id = ?").get(created.data.id).last_check_at, null);
  const confirmed = await postVoice("result", { ...form, Digits: "483921" });
  assert.equal(confirmed.status, 200);
  const verified = db.prepare("SELECT last_check_at, next_check_at FROM check_ins WHERE id = ?").get(created.data.id);
  assert.ok(verified.last_check_at);
  assert.equal(db.prepare("SELECT status FROM journey_call_attempts WHERE id = ?").get(attempt.id).status, "verified");
  await postVoice("result", { ...form, Digits: "483921" });
  assert.equal(db.prepare("SELECT next_check_at FROM check_ins WHERE id = ?").get(created.data.id).next_check_at, verified.next_check_at);
  await postVoice("status", { ...form, CallStatus: "no-answer" });
  assert.equal(db.prepare("SELECT status FROM journey_call_attempts WHERE id = ?").get(attempt.id).status, "verified");

  db.prepare("UPDATE check_ins SET next_check_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), created.data.id);
  await callDueJourneys();
  assert.equal(callRequests.length, 2);
  const second = db.prepare("SELECT * FROM journey_call_attempts WHERE check_in_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(created.data.id);
  const statusForm = { AccountSid: voiceConfig.accountSid, CallSid: `CA${"0".repeat(31)}2`, CallStatus: "no-answer" };
  const statusPath = `/api/voice/status/${second.id}`;
  const signature = twilio.getExpectedTwilioSignature(voiceConfig.authToken, `${voiceConfig.publicOrigin}${statusPath}`, statusForm);
  const statusResponse = await fetch(`${base}${statusPath}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature }, body: new URLSearchParams(statusForm) });
  assert.equal(statusResponse.status, 204);
  assert.equal(db.prepare("SELECT status FROM journey_call_attempts WHERE id = ?").get(second.id).status, "no-answer");
  db.prepare("UPDATE check_ins SET next_check_at = ? WHERE id = ?").run(new Date(Date.now() - 121_000).toISOString(), created.data.id);
  const cases = await jsonRequest(base, "/api/cases");
  assert.equal(cases.data.length, 1);
  assert.ok(cases.data[0].actions.some((entry) => entry.label.includes("Journey check-in missed")));
});

test("disabled voice cannot be opted into and provider errors do not create duplicate calls", async (t) => {
  const offlineBase = await startTestServer(t, { role: "member", voiceConfig: null });
  const rejected = await jsonRequest(offlineBase, "/api/check-ins", { method: "POST", body: {
    destination: "Home", durationMinutes: 30, passcode: "483921", voiceConsent: true, voicePhone: "+15550002222",
  } });
  assert.equal(rejected.response.status, 503);

  const config = { accountSid: `AC${"b".repeat(32)}`, authToken: "test-secret", from: "+15550001111", publicOrigin: "https://voice.example.test" };
  let requests = 0;
  const base = await startTestServer(t, { role: "member", voiceConfig: config, voiceClient: { calls: { create: async () => { requests++; throw new Error("provider offline"); } } } });
  const created = await jsonRequest(base, "/api/check-ins", { method: "POST", body: {
    destination: "Home", durationMinutes: 30, passcode: "483921", voiceConsent: true, voicePhone: "+15550002222",
  } });
  const { db, callDueJourneys } = testContexts.get(base);
  db.prepare("UPDATE check_ins SET next_check_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), created.data.id);
  await callDueJourneys();
  await callDueJourneys();
  assert.equal(requests, 1);
  assert.equal((await jsonRequest(base, "/api/check-ins")).data[0].lastCallStatus, "failed");
  assert.equal(db.prepare("SELECT last_check_at FROM check_ins WHERE id = ?").get(created.data.id).last_check_at, null);
});

test("blocks police assignment and confirmation without an official integration", async (t) => {
  const base = await startTestServer(t, { authenticate: true, role: "operator" });
  const member = await jsonRequest(base, "/api/auth/register", { method: "POST", authenticated: false, body: { name: "Member", email: "police-case@example.test", password: testPassword } });
  const memberCookie = member.response.headers.get("set-cookie").split(";")[0];
  testContexts.get(base).db.prepare(`INSERT INTO responders (id, name, role, station, region, availability, kind, official_id, verified, created_at)
    VALUES ('police-test', 'Test officer', 'Police', 'Test', 'Test', 'Test', 'police', 'Test', 0, ?)`).run(new Date().toISOString());
  const created = await jsonRequest(base, "/api/cases", {
    method: "POST",
    cookie: memberCookie,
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
    body: { responderId: "police-test" },
  });
  assert.equal(rejectedAssignment.response.status, 409);

  const verification = await jsonRequest(base, "/api/responders/police-test/verify", {
    method: "POST",
    body: {},
  });
  assert.equal(verification.response.status, 503);
  const assignment = await jsonRequest(base, `/api/cases/${caseId}/assign`, {
    method: "POST",
    body: { responderId: "police-test" },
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
  const base = await startTestServer(t, { role: "member" });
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

test("personal safety actions require a member account while operators retain monitoring access", async (t) => {
  const base = await startTestServer(t);
  assert.equal((await jsonRequest(base, "/api/contacts")).response.status, 403);
  assert.equal((await jsonRequest(base, "/api/contacts", { method: "POST", body: { name: "Contact", phone: "9876543210", relationship: "Friend" } })).response.status, 403);
  assert.equal((await jsonRequest(base, "/api/check-ins", { method: "POST", body: { destination: "Home", durationMinutes: 10 } })).response.status, 403);
  for (const action of ["verify", "extend", "complete", "escalate"]) {
    assert.equal((await jsonRequest(base, `/api/check-ins/test/${action}`, { method: "POST", body: {} })).response.status, 403);
  }
  assert.equal((await jsonRequest(base, "/api/cases", { method: "POST", body: {} })).response.status, 403);
  assert.equal((await jsonRequest(base, "/api/cases/test/telemetry", { method: "PATCH", body: {} })).response.status, 403);
  assert.equal((await jsonRequest(base, "/api/cases")).response.status, 200);
  assert.equal((await jsonRequest(base, "/api/check-ins")).response.status, 200);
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
