import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "./index.mjs";

async function startTestServer(t) {
  const { app, db } = createApp({ databasePath: ":memory:" });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    db.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function jsonRequest(base, path, { method = "GET", body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { response, data: await response.json() };
}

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
