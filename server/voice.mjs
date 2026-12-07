import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import express from "express";
import twilio from "twilio";

export function readVoiceConfig(env = process.env) {
  if (env.RESCUE_VOICE_ENABLED !== "true") return null;
  const accountSid = env.TWILIO_ACCOUNT_SID || "";
  const authToken = env.TWILIO_AUTH_TOKEN || "";
  const from = env.TWILIO_FROM_NUMBER || "";
  try {
    const url = new URL(env.RESCUE_VOICE_PUBLIC_ORIGIN || "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || url.port || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    if (!/^AC[0-9a-f]{32}$/i.test(accountSid) || !authToken || !/^\+[1-9]\d{7,14}$/.test(from)) return null;
    return { accountSid, authToken, from, publicOrigin: url.origin };
  } catch {
    return null;
  }
}

export function createVoiceService({ db, config, client, onUpdate }) {
  const enabled = Boolean(config);
  const api = enabled ? (client || twilio(config.accountSid, config.authToken, { timeout: 10000 })) : null;
  let stopped = false;
  let running = false;
  const router = express.Router();
  const urlencoded = express.urlencoded({ extended: false, limit: "8kb" });

  function authenticated(req, res, next) {
    if (!enabled) return res.status(503).send("Voice service unavailable.");
    const signature = req.get("X-Twilio-Signature") || "";
    if (!twilio.validateRequest(config.authToken, signature, config.publicOrigin + req.originalUrl, req.body)) {
      return res.status(403).send("Invalid signature.");
    }
    return next();
  }

  function loadAttempt(req) {
    if (!/^CA[0-9a-f]{32}$/i.test(req.body.CallSid || "") || req.body.AccountSid !== config.accountSid) return null;
    const row = db.prepare(`
      SELECT a.*, c.user_id, c.destination, c.status AS journey_status, c.next_check_at,
        c.expires_at, c.checkin_pin_salt, c.checkin_pin_hash, c.voice_language
      FROM journey_call_attempts a JOIN check_ins c ON c.id = a.check_in_id WHERE a.id = ?
    `).get(req.params.id);
    if (!row || (row.call_sid && row.call_sid !== req.body.CallSid)) return null;
    if (!row.call_sid) db.prepare("UPDATE journey_call_attempts SET call_sid = ? WHERE id = ? AND call_sid IS NULL").run(req.body.CallSid, row.id);
    return row;
  }

  function response(res, message, language = "en") {
    const twiml = new twilio.twiml.VoiceResponse();
    const options = language === "te" ? { language: "te-IN", voice: "Google.te-IN-Chirp3-HD-Aoede" } : {};
    twiml.say(options, message);
    twiml.hangup();
    res.type("text/xml").send(twiml.toString());
  }

  function current(row) {
    const now = Date.now();
    return row.journey_status === "active" && row.next_check_at === row.scheduled_for &&
      now < Date.parse(row.expires_at) && now < Date.parse(row.scheduled_for) + 120_000;
  }

  router.post("/twiml/:id", urlencoded, authenticated, (req, res) => {
    const row = loadAttempt(req);
    if (!row || !current(row)) return response(res, "This check-in is no longer active.");
    const twiml = new twilio.twiml.VoiceResponse();
    const gather = twiml.gather({ input: ["dtmf"], numDigits: 6, timeout: 12, actionOnEmptyResult: true, method: "POST", action: `${config.publicOrigin}/api/voice/result/${row.id}` });
    if (row.voice_language === "te") {
      gather.say({ language: "te-IN", voice: "Google.te-IN-Chirp3-HD-Aoede" }, "ఇది మీ రెస్క్యూ ప్రయాణ చెక్ ఇన్. మీ ఆరు అంకెల ప్రయాణ పాస్‌కోడ్‌ను ఫోన్ కీప్యాడ్‌లో నమోదు చేయండి.");
    } else {
      gather.say("This is your RESCUE journey check-in. Enter your six digit journey passcode using your phone keypad.");
    }
    res.type("text/xml").send(twiml.toString());
  });

  router.post("/result/:id", urlencoded, authenticated, (req, res) => {
    const row = loadAttempt(req);
    if (!row) return response(res, "This check-in is no longer active.");
    if (row.status === "verified") return response(res, "Your check-in was already confirmed.", row.voice_language);
    if (!current(row)) return response(res, "This check-in is no longer active.");
    const digits = typeof req.body.Digits === "string" ? req.body.Digits : "";
    const expected = Buffer.from(row.checkin_pin_hash || "", "hex");
    const actual = /^\d{6}$/.test(digits) && row.checkin_pin_salt ? scryptSync(digits, row.checkin_pin_salt, 32) : Buffer.alloc(32);
    if (!/^\d{6}$/.test(digits) || expected.length !== actual.length || !timingSafeEqual(actual, expected)) {
      db.prepare("UPDATE journey_call_attempts SET status = 'unverified', updated_at = ? WHERE id = ? AND status != 'verified'").run(new Date().toISOString(), row.id);
      onUpdate(row.user_id, "journey-call-unverified");
      return response(res, row.voice_language === "te" ? "కోడ్ నిర్ధారించబడలేదు. దయచేసి యాప్‌లో చెక్ ఇన్ చేయండి." : "The code was not confirmed. Please check in using the app.", row.voice_language);
    }
    const at = new Date().toISOString();
    const next = new Date(Date.now() + 10 * 60_000).toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      const changed = db.prepare("UPDATE check_ins SET last_check_at = ?, next_check_at = ?, updated_at = ? WHERE id = ? AND status = 'active' AND next_check_at = ?")
        .run(at, next, at, row.check_in_id, row.scheduled_for);
      if (changed.changes !== 1) { db.exec("ROLLBACK"); return response(res, "This check-in is no longer active."); }
      db.prepare("UPDATE journey_call_attempts SET status = 'verified', updated_at = ? WHERE id = ?").run(at, row.id);
      db.prepare("INSERT INTO audit_log (id, case_id, user_id, actor, label, at) VALUES (?, NULL, ?, ?, ?, ?)")
        .run(randomUUID(), row.user_id, "RESCUE system", `Journey phone check-in verified: ${row.destination}`, at);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    onUpdate(row.user_id, "journey-call-verified");
    return response(res, row.voice_language === "te" ? "మీ చెక్ ఇన్ నిర్ధారించబడింది. ధన్యవాదాలు." : "Your check-in is confirmed. Thank you.", row.voice_language);
  });

  router.post("/status/:id", urlencoded, authenticated, (req, res) => {
    const row = loadAttempt(req);
    const allowed = new Set(["queued", "ringing", "in-progress", "completed", "busy", "failed", "no-answer", "canceled"]);
    const status = req.body.CallStatus;
    if (row && typeof status === "string" && allowed.has(status)) {
      // Do not let late or duplicate callbacks replace a verified or terminal result.
      const terminal = new Set(["verified", "unverified", "completed", "busy", "failed", "no-answer", "canceled"]);
      if (!terminal.has(row.status)) {
        db.prepare("UPDATE journey_call_attempts SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), row.id);
        onUpdate(row.user_id, "journey-call-status");
      }
    }
    res.sendStatus(204);
  });

  async function callDueJourneys() {
    if (!enabled || stopped || running) return;
    running = true;
    try {
      const now = Date.now();
      const rows = db.prepare(`SELECT * FROM check_ins WHERE status = 'active' AND voice_consent = 1
        AND voice_phone IS NOT NULL AND next_check_at <= ? AND next_check_at > ? AND expires_at > ?`).all(
        new Date(now).toISOString(), new Date(now - 120_000).toISOString(), new Date(now).toISOString(),
      );
      for (const candidate of rows) {
        if (stopped) break;
        const currentTime = Date.now();
        const row = db.prepare(`SELECT * FROM check_ins WHERE id = ? AND status = 'active' AND voice_consent = 1
          AND next_check_at = ? AND next_check_at > ? AND expires_at > ?`).get(candidate.id, candidate.next_check_at,
          new Date(currentTime - 120_000).toISOString(), new Date(currentTime).toISOString());
        if (!row) continue;
        const id = randomUUID();
        const at = new Date().toISOString();
        const inserted = db.prepare(`INSERT OR IGNORE INTO journey_call_attempts (id, check_in_id, scheduled_for, status, created_at, updated_at)
          VALUES (?, ?, ?, 'placing', ?, ?)`).run(id, row.id, row.next_check_at, at, at);
        if (!inserted.changes) continue;
        onUpdate(row.user_id, "journey-call-placing");
        try {
          const result = await api.calls.create({
            to: row.voice_phone, from: config.from,
            url: `${config.publicOrigin}/api/voice/twiml/${id}`, method: "POST",
            statusCallback: `${config.publicOrigin}/api/voice/status/${id}`,
            statusCallbackMethod: "POST", statusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
            timeout: 25, timeLimit: 90, record: false,
          });
          if (stopped) return;
          db.prepare("UPDATE journey_call_attempts SET call_sid = COALESCE(call_sid, ?), status = CASE WHEN status = 'placing' THEN 'queued' ELSE status END, updated_at = ? WHERE id = ?")
            .run(result.sid, new Date().toISOString(), id);
        } catch {
          if (stopped) return;
          db.prepare("UPDATE journey_call_attempts SET status = CASE WHEN status = 'placing' THEN 'failed' ELSE status END, updated_at = ? WHERE id = ?")
            .run(new Date().toISOString(), id);
        }
        onUpdate(row.user_id, "journey-call-updated");
      }
    } finally { running = false; }
  }

  return { enabled, router, callDueJourneys, stop() { stopped = true; } };
}
