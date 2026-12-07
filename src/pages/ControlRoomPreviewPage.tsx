import { useState } from "react";
import { CaseProgress } from "../components/CaseProgress";
import { Icon } from "../components/Icons";
import { useLanguage } from "../language";
import type { RescueCase } from "../types";

function sampleCases(): RescueCase[] {
  const at = new Date().toISOString();
  const examples: Array<Pick<RescueCase, "id" | "profileName" | "location" | "batteryPercent" | "danger" | "notes">> = [
    { id: "DEMO-001", profileName: "Ananya (Example)", location: "Example: City Centre", batteryPercent: 67, danger: "High", notes: "Example: waiting at a public place." },
    { id: "DEMO-002", profileName: "Maya (Example)", location: "Example: Central Station", batteryPercent: 38, danger: "Elevated", notes: "Example: journey check-in missed." },
  ];
  return examples.map((sample): RescueCase => ({
    ...sample, createdAt: at, updatedAt: at, status: "received", silent: true,
    latitude: null, longitude: null, trustedContacts: [], trustedContactDetails: [],
    notificationChannels: [], locationConsent: false, recordingConsent: false, evidenceConsent: false,
    responderAction: "Alert received", policeConfirmed: false, officialActionConfirmed: false,
    actions: [{ id: `${sample.id}-created`, at, actor: "Demo", label: "Example case created" }],
    chat: [{ id: `${sample.id}-message`, from: "Example member", senderRole: "member", text: "This is an example message.", at }],
  }));
}

export function ControlRoomPreviewPage() {
  const { tr } = useLanguage();
  const [cases, setCases] = useState<RescueCase[]>(sampleCases);
  const [selectedId, setSelectedId] = useState("DEMO-001");
  const [message, setMessage] = useState("");
  const selected = cases.find((item) => item.id === selectedId) ?? cases[0];

  function changeCase(change: (item: RescueCase, at: string) => RescueCase) {
    const at = new Date().toISOString();
    setCases((items) => items.map((item) => item.id === selectedId ? change(item, at) : item));
  }

  function addAction(item: RescueCase, at: string, label: string) {
    return [...item.actions, { id: `${item.id}-${item.actions.length}`, at, actor: "Demo operator", label }];
  }

  function sendDemoMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text || selected.status === "resolved") return;
    changeCase((item, at) => ({ ...item, chat: [...item.chat, { id: `${item.id}-chat-${item.chat.length}`, at, from: "Demo operator", senderRole: "operator", text }] }));
    setMessage("");
  }

  return <div className="control-preview">
    <div className="page-heading"><div><div className="eyebrow">{tr("INTERACTIVE DEMO", "ఇంటరాక్టివ్ డెమో")}</div><h1>{tr("Control Room Preview", "కంట్రోల్ రూమ్ ప్రివ్యూ")}<span>.</span></h1><p>{tr("Explore how the Control Room looks using fictional examples.", "కల్పిత ఉదాహరణలతో కంట్రోల్ రూమ్ ఎలా ఉంటుందో చూడండి.")}</p></div><button type="button" className="button button-small" onClick={() => { setCases(sampleCases()); setSelectedId("DEMO-001"); setMessage(""); }}><Icon name="refresh" size={15} />{tr("Reset preview", "ప్రివ్యూ రీసెట్")}</button></div>
    <div className="preview-banner" role="note"><strong>{tr("DEMO ONLY", "డెమో మాత్రమే")}</strong><span>{tr("All names and cases are fictional. Buttons and messages stay in this preview; no calls, notifications, or real cases are created. Changes disappear when you leave.", "పేర్లు మరియు కేసులు కల్పితం. బటన్లు మరియు సందేశాలు ఈ ప్రివ్యూలోనే ఉంటాయి; కాల్స్, నోటిఫికేషన్లు లేదా నిజమైన కేసులు సృష్టించబడవు. బయటకు వెళ్లినప్పుడు మార్పులు తొలగిపోతాయి.")}</span></div>
    <div className="control-grid">
      <aside className="card panel"><div className="section-heading"><div><div className="eyebrow">{tr("SAMPLE QUEUE", "నమూనా క్యూ")}</div><h2>{tr("Example alerts", "నమూనా హెచ్చరికలు")}</h2></div><span className="status-pill">{cases.length} {tr("examples", "ఉదాహరణలు")}</span></div><div className="queue-list">{cases.map((item) => <button key={item.id} type="button" aria-pressed={selected.id === item.id} className={`queue-item ${selected.id === item.id ? "selected" : ""}`} onClick={() => { setSelectedId(item.id); setMessage(""); }}><div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong>{item.profileName}</strong><span className={`severity-badge ${item.danger.toLowerCase()}`}>{item.danger}</span></div><span>{item.id} · {item.status.replace("-", " ")}</span><span><Icon name="pin" size={13} /> {item.location}</span><span><Icon name="battery" size={13} /> {item.batteryPercent}%</span></button>)}</div></aside>
      <section style={{ display: "grid", gap: 16 }}>
        <div className="control-hero"><div><div className="control-hero-label">{tr("FICTIONAL CASE", "కల్పిత కేసు")}</div><h2>{selected.profileName}</h2><p><Icon name="pin" size={16} /> {selected.location}</p><span>{selected.id} · {selected.danger} · {tr("Battery", "బ్యాటరీ")}: {selected.batteryPercent}%</span></div></div>
        <div className="card panel"><div className="section-heading"><div><div className="eyebrow">{tr("PRACTICE CASE", "సాధన కేసు")}</div><h2>{tr("Case progress", "కేసు పురోగతి")}</h2></div><span className="case-id-pill">{selected.status.replace("-", " ")}</span></div><p>{selected.notes}</p><CaseProgress item={selected} onAcknowledge={() => changeCase((item, at) => ({ ...item, status: "acknowledged", actions: addAction(item, at, "Control Team acknowledged the alert") }))} onAssign={() => changeCase((item, at) => ({ ...item, status: "assigned", responderId: "demo-support", actions: addAction(item, at, "Example support member assigned") }))} onStart={() => changeCase((item, at) => ({ ...item, status: "in-progress", actions: addAction(item, at, "Responder status updated: Case in progress") }))} /><div className="preview-actions"><span>{tr("Assigned support", "నియమించిన సహాయకుడు")}: <strong>{selected.responderId ? tr("Example support member", "నమూనా సహాయక సభ్యుడు") : tr("Not assigned", "నియమించలేదు")}</strong></span><button type="button" className="button button-safe button-small" disabled={selected.status === "resolved"} onClick={() => changeCase((item, at) => ({ ...item, status: "resolved", actions: addAction(item, at, "Example case resolved") }))}>{tr("Mark example resolved", "ఉదాహరణను పరిష్కరించండి")}</button></div></div>
        <div className="chat-panel"><div className="chat-header"><h3>{tr("Example support chat", "నమూనా సహాయ చాట్")}</h3><span className="status-pill">{tr("Not sent", "పంపబడదు")}</span></div><div className="chat-messages">{selected.chat.map((item) => <div className={`chat-bubble ${item.senderRole === "operator" ? "self" : ""}`} key={item.id}><div className="chat-meta"><span>{item.from}</span></div><div>{item.text}</div></div>)}</div><form className="chat-form" onSubmit={sendDemoMessage}><label className="sr-only" htmlFor="preview-message">{tr("Example message", "నమూనా సందేశం")}</label><input id="preview-message" className="field-input" maxLength={300} value={message} onChange={(event) => setMessage(event.target.value)} placeholder={tr("Type a practice message", "సాధన సందేశాన్ని టైప్ చేయండి")} disabled={selected.status === "resolved"} /><button className="button button-primary button-small" disabled={!message.trim() || selected.status === "resolved"}>{tr("Try send", "పంపడం ప్రయత్నించండి")}</button></form></div>
      </section>
    </div>
  </div>;
}
