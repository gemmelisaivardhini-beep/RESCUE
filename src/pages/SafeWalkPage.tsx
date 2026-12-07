import { useEffect, useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import { useLanguage } from "../language";
import type { CheckIn, RescueCase } from "../types";
import { formatDateTimeLabel, type DeviceTelemetry } from "../utils/telemetry";

const CONTROL_ROOM_PHONE = "1234567890";

export function SafeWalkPage({ checkIns, telemetry, onRefreshCheckIns, onEscalatedCase, onToast }: {
  checkIns: CheckIn[]; telemetry: DeviceTelemetry; onRefreshCheckIns: () => Promise<void>;
  onEscalatedCase: (createdCase: RescueCase) => void; onToast: (message: string) => void;
}) {
  const { tr, language } = useLanguage();
  const [destination, setDestination] = useState("");
  const [duration, setDuration] = useState(30);
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [called, setCalled] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [checkCode, setCheckCode] = useState("");
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [voicePhone, setVoicePhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const active = checkIns.find((item) => item.status === "active");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let activeRequest = true;
    rescueApi.voiceStatus().then((result) => { if (activeRequest) setVoiceAvailable(result.configured); }).catch(() => { if (activeRequest) setVoiceAvailable(false); });
    return () => { activeRequest = false; };
  }, []);
  const seconds = active?.nextCheckAt ? Math.max(0, Math.ceil((Date.parse(active.nextCheckAt) - now) / 1000)) : 0;
  const due = Boolean(active?.nextCheckAt && seconds === 0);
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!called) { onToast(tr("Call the Control Room and confirm before continuing.", "కొనసాగించే ముందు కంట్రోల్ రూమ్‌కు కాల్ చేసి నిర్ధారించండి.")); return; }
    if (!/^\d{6}$/.test(passcode) || passcode !== confirmation) { onToast(tr("Enter the same six-digit journey passcode twice.", "ఒకే ఆరు అంకెల ప్రయాణ పాస్‌కోడ్‌ను రెండుసార్లు నమోదు చేయండి.")); return; }
    setBusy(true);
    try {
      await rescueApi.createCheckIn({ destination: destination.trim(), durationMinutes: duration, location: location.trim() || telemetry.locationLabel, notes: notes.trim(), passcode, voiceConsent, ...(voiceConsent ? { voicePhone: voicePhone.trim(), voiceLanguage: language } : {}) });
      setPasscode(""); setConfirmation(""); setCalled(false); setDestination(""); setNotes("");
      await onRefreshCheckIns();
      onToast(tr("Journey started. Check in every 10 minutes.", "ప్రయాణం ప్రారంభమైంది. ప్రతి 10 నిమిషాలకు చెక్ ఇన్ చేయండి."));
    } catch (error) { onToast(error instanceof Error ? error.message : "Could not start journey."); }
    finally { setBusy(false); }
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active) return;
    setBusy(true);
    try {
      await rescueApi.verifyCheckIn(active.id, checkCode);
      setCheckCode(""); await onRefreshCheckIns();
      onToast(tr("Check-in confirmed. Next check is in 10 minutes.", "చెక్ ఇన్ నిర్ధారించబడింది. తదుపరి చెక్ 10 నిమిషాల్లో."));
    } catch (error) { onToast(error instanceof Error ? error.message : "Could not check in."); }
    finally { setBusy(false); }
  }

  async function action(kind: "complete" | "extend" | "emergency") {
    if (!active) return;
    setBusy(true);
    try {
      if (kind === "complete") await rescueApi.completeCheckIn(active.id);
      if (kind === "extend") await rescueApi.extendCheckIn(active.id, 10);
      if (kind === "emergency") {
        const result = await rescueApi.escalateCheckIn(active.id);
        onEscalatedCase(result.case);
      }
      await onRefreshCheckIns();
      onToast(kind === "emergency" ? tr("Local alert created. No phone call was placed.", "స్థానిక హెచ్చరిక సృష్టించబడింది. ఫోన్ కాల్ చేయబడలేదు.") : tr("Journey updated.", "ప్రయాణం నవీకరించబడింది."));
    } catch (error) { onToast(error instanceof Error ? error.message : "Could not update journey."); }
    finally { setBusy(false); }
  }

  return <div>
    <div className="page-heading"><div><div className="eyebrow">{tr("JOURNEY SAFETY", "ప్రయాణ భద్రత")}</div><h1>{tr("Safe Journey", "సురక్షిత ప్రయాణం")}<span>.</span></h1><p>{tr("Call first, create a passcode, and check in during your journey.", "ముందుగా కాల్ చేయండి, పాస్‌కోడ్ సృష్టించండి, ప్రయాణంలో చెక్ ఇన్ చేయండి.")}</p></div></div>
    <div className="journey-layout">
      <section className="card panel">
        {active ? <>
          <div className="section-heading"><div><div className="eyebrow">{tr("ACTIVE JOURNEY", "ప్రస్తుత ప్రయాణం")}</div><h2>{active.destination}</h2></div><span className="status-pill"><span className="status-dot green" />{tr("Active", "ప్రయాణంలో")}</span></div>
          {active.requiresPasscode ? <>
            <div className="safewalk-timer-display" role="status"><div>{due ? tr("CHECK IN NOW", "ఇప్పుడే చెక్ ఇన్ చేయండి") : tr("NEXT CHECK-IN IN", "తదుపరి చెక్ ఇన్‌కు సమయం")}</div><div className="safewalk-clock">{clock}</div><div>{tr("A missed check-in creates a local alert after 2 minutes.", "చెక్ ఇన్ చేయకపోతే 2 నిమిషాల తర్వాత స్థానిక హెచ్చరిక సృష్టించబడుతుంది.")}</div></div>
            <form onSubmit={verify} className="journey-check-form"><div className="field-group"><label htmlFor="check-code">{tr("Enter journey passcode", "ప్రయాణ పాస్‌కోడ్ నమోదు చేయండి")}</label><input id="check-code" className="field-input" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} required value={checkCode} onChange={(e) => setCheckCode(e.target.value)} /></div><button className="button button-primary" disabled={busy}>{tr("Confirm I’m safe", "నేను సురక్షితంగా ఉన్నాను")}</button></form>
          </> : <p>{tr("This older journey has an arrival timer but no ten-minute passcode check.", "ఈ పాత ప్రయాణానికి చేరుకునే సమయం ఉంది, కానీ పది నిమిషాల పాస్‌కోడ్ చెక్ లేదు.")}</p>}
          <div className="journey-detail"><strong>{tr("Expected arrival", "చేరుకునే సమయం")}:</strong> {formatDateTimeLabel(active.expiresAt)}<br /><strong>{tr("Starting location", "ప్రారంభ స్థలం")}:</strong> {active.location || tr("Not provided", "అందించలేదు")}</div>
          <div className="journey-notice">{active.voiceCallsEnabled ? <>{tr("Automatic check-in calls requested to", "ఆటోమేటిక్ చెక్ ఇన్ కాల్స్ కోసం నంబర్")}: {active.voicePhone}. {tr("Last call status", "చివరి కాల్ స్థితి")}: {active.lastCallStatus || tr("waiting for the first call", "మొదటి కాల్ కోసం వేచి ఉంది")}. {tr("A call is not a confirmed check-in until your passcode is accepted.", "మీ పాస్‌కోడ్ అంగీకరించేవరకు చెక్ ఇన్ నిర్ధారణ కాదు.")}</> : tr("Automatic calls are off for this journey. Check in using the app.", "ఈ ప్రయాణానికి ఆటోమేటిక్ కాల్స్ ఆఫ్‌లో ఉన్నాయి. యాప్‌లో చెక్ ఇన్ చేయండి.")}</div>
          <div className="journey-actions"><button type="button" className="button button-safe" disabled={busy} onClick={() => void action("complete")}><Icon name="check" size={16} />{tr("I arrived safely", "సురక్షితంగా చేరుకున్నాను")}</button><button type="button" className="button" disabled={busy} onClick={() => void action("extend")}>{tr("Add 10 minutes", "10 నిమిషాలు పెంచండి")}</button><button type="button" className="button button-rose" disabled={busy} onClick={() => void action("emergency")}><Icon name="alert" size={16} />{tr("Create emergency alert", "అత్యవసర హెచ్చరిక సృష్టించండి")}</button></div>
        </> : <form onSubmit={start} style={{ display: "grid", gap: 16 }}>
          <div><div className="eyebrow">{tr("STEP 1", "దశ 1")}</div><h2>{tr("Call the Control Room", "కంట్రోల్ రూమ్‌కు కాల్ చేయండి")}</h2><p>{tr("Call this provided number and follow the team’s instructions before starting. The number and call cannot be verified by this app.", "ప్రారంభించే ముందు ఈ నంబర్‌కు కాల్ చేసి బృందం సూచనలు పాటించండి. ఈ యాప్ నంబర్ లేదా కాల్‌ను ధృవీకరించలేదు.")}</p><a className="button button-rose" href={`tel:${CONTROL_ROOM_PHONE}`}><Icon name="phone" size={16} />{tr("Call", "కాల్ చేయండి")} {CONTROL_ROOM_PHONE}</a><label className="journey-confirm"><input type="checkbox" checked={called} onChange={(event) => setCalled(event.target.checked)} />{tr("I have called and followed the instructions.", "నేను కాల్ చేసి సూచనలు పాటించాను.")}</label></div>
          <div className="field-group"><label htmlFor="destination">{tr("Destination or route", "గమ్యస్థానం లేదా మార్గం")}</label><input id="destination" className="field-input" required maxLength={140} value={destination} onChange={(e) => setDestination(e.target.value)} /></div>
          <div className="field-group"><label htmlFor="journey-duration">{tr("Expected journey time (minutes)", "అంచనా ప్రయాణ సమయం (నిమిషాలు)")}</label><input id="journey-duration" className="field-input" type="number" min={1} max={240} required value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></div>
          <div className="field-group"><label htmlFor="journey-location">{tr("Starting location", "ప్రారంభ స్థలం")}</label><input id="journey-location" className="field-input" maxLength={180} placeholder={telemetry.locationLabel} value={location} onChange={(e) => setLocation(e.target.value)} /></div>
          <div className="field-group"><label htmlFor="journey-notes">{tr("Journey notes (optional)", "ప్రయాణ వివరాలు (ఐచ్ఛికం)")}</label><textarea id="journey-notes" className="field-textarea" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div><div className="eyebrow">{tr("STEP 2", "దశ 2")}</div><h2>{tr("Create a journey passcode", "ప్రయాణ పాస్‌కోడ్ సృష్టించండి")}</h2><p>{tr("Use a new six-digit code, different from your account password. You will enter it to check in.", "మీ ఖాతా పాస్‌వర్డ్‌కు భిన్నమైన ఆరు అంకెల కోడ్‌ను ఎంచుకోండి. చెక్ ఇన్ చేసేటప్పుడు దానిని నమోదు చేయండి.")}</p></div>
          <div className="field-group"><label htmlFor="journey-code">{tr("Six-digit passcode", "ఆరు అంకెల పాస్‌కోడ్")}</label><input id="journey-code" className="field-input" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" maxLength={6} required disabled={!called} value={passcode} onChange={(e) => setPasscode(e.target.value)} /></div>
          <div className="field-group"><label htmlFor="journey-code-confirm">{tr("Confirm passcode", "పాస్‌కోడ్ నిర్ధారించండి")}</label><input id="journey-code-confirm" className="field-input" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" maxLength={6} required disabled={!called} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></div>
          {voiceAvailable && <div className="field-group"><label className="journey-confirm"><input type="checkbox" checked={voiceConsent} onChange={(event) => setVoiceConsent(event.target.checked)} />{tr("I consent to automated journey check-in calls to my phone every 10 minutes. Twilio processes my phone number and keypad passcode; charges may apply.", "ప్రతి 10 నిమిషాలకు నా ఫోన్‌కు ఆటోమేటిక్ ప్రయాణ చెక్ ఇన్ కాల్స్ రావడానికి నేను అంగీకరిస్తున్నాను. Twilio నా ఫోన్ నంబర్ మరియు కీప్యాడ్ పాస్‌కోడ్‌ను ప్రాసెస్ చేస్తుంది; చార్జీలు వర్తించవచ్చు.")}</label>{voiceConsent && <><label htmlFor="voice-phone">{tr("Your phone number with country code", "దేశ కోడ్‌తో మీ ఫోన్ నంబర్")}</label><input id="voice-phone" className="field-input" type="tel" autoComplete="tel" placeholder="+919876543210" pattern="\+[1-9][0-9]{7,14}" required value={voicePhone} onChange={(event) => setVoicePhone(event.target.value)} /></>}</div>}
          <button className="button button-primary full-button" disabled={busy || !called}>{tr("Start journey", "ప్రయాణం ప్రారంభించండి")}</button>
        </form>}
      </section>
      <aside className="card panel journey-guide"><div className="eyebrow">{tr("HOW IT WORKS", "ఇది ఎలా పనిచేస్తుంది")}</div><h2>{tr("A simple safety plan", "సులభమైన భద్రతా ప్రణాళిక")}</h2><ol><li>{tr("Call the Control Room and follow their instructions.", "కంట్రోల్ రూమ్‌కు కాల్ చేసి సూచనలు పాటించండి.")}</li><li>{tr("Set your destination, arrival time, and private passcode.", "గమ్యస్థానం, చేరుకునే సమయం మరియు వ్యక్తిగత పాస్‌కోడ్‌ను సెట్ చేయండి.")}</li><li>{tr("Enter your passcode in the app or on an opted-in automated call every 10 minutes.", "ప్రతి 10 నిమిషాలకు యాప్‌లో లేదా మీరు అంగీకరించిన ఆటోమేటిక్ కాల్‌లో పాస్‌కోడ్ నమోదు చేయండి.")}</li><li>{tr("If you miss a check for 2 minutes, a local Control Room case is created.", "2 నిమిషాలు చెక్ చేయకపోతే స్థానిక కంట్రోల్ రూమ్‌లో కేసు సృష్టించబడుతుంది.")}</li></ol><p className="journey-notice">{voiceAvailable ? tr("Calls depend on the configured provider and network. The server must be running; missed checks create a local case, not an external notification.", "కాల్సు సేవ మరియు నెట్‌వర్క్‌పై ఆధారపడి ఉంటాయి. సర్వర్ నడుస్తూ ఉండాలి; చెక్ చేయకపోతే స్థానిక కేసు మాత్రమే సృష్టించబడుతుంది.") : tr("Automatic phone calls are not configured. Keep the app open for on-screen reminders. The local server must be running.", "ఆటోమేటిక్ ఫోన్ కాల్స్ కాన్ఫిగర్ చేయలేదు. స్క్రీన్ రిమైండర్ల కోసం యాప్ తెరిచి ఉంచండి. స్థానిక సర్వర్ నడుస్తూ ఉండాలి.")}</p><a href={`tel:${CONTROL_ROOM_PHONE}`} className="button"><Icon name="phone" size={16} />{tr("Call Control Room", "కంట్రోల్ రూమ్‌కు కాల్ చేయండి")}</a></aside>
    </div>
  </div>;
}
