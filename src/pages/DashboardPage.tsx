import { useEffect, useRef, useState } from "react";
import { Icon, ShieldIcon } from "../components/Icons";
import type {
  AuthUser,
  RescueCase,
  Responder,
  TrustedContact,
  UserProfile,
} from "../types";
import { formatTimeLabel, type DeviceTelemetry } from "../utils/telemetry";

const STAGES = [
  "RESCUE Alert Sent",
  "Control Team Notified",
  "Control Team Acknowledged",
  "Support Member Assigned",
  "Police/Emergency Service Contacted",
  "Case In Progress",
  "Case Resolved",
];

const INCIDENT_TAGS = [
  "Following me",
  "Unsafe transport",
  "Uncomfortable situation",
  "Medical help",
  "Home safety",
];

function greetingForHour(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function firstNameOf(user: AuthUser): string {
  const part = user.name.trim().split(/\s+/)[0];
  return part || user.email.split("@")[0] || "there";
}

export function DashboardPage({
  user,
  profile,
  contacts,
  selectedContactIds,
  onToggleContact,
  activeCase,
  activeResponder,
  telemetry,
  refreshingTelemetry,
  onRefreshTelemetry,
  silent,
  onToggleSilent,
  selectedTags,
  onToggleTag,
  alertNotes,
  onChangeAlertNotes,
  tapCount,
  countdown,
  onShieldTap,
  onCancelCountdown,
  onRefreshCaseLocation,
  onSendMessage,
  onCloseCase,
  onOpenFakeCall,
  onNavigate,
}: {
  user: AuthUser;
  profile: UserProfile | null;
  contacts: TrustedContact[];
  selectedContactIds: string[];
  onToggleContact: (contactId: string) => void;
  activeCase?: RescueCase;
  activeResponder?: Responder;
  telemetry: DeviceTelemetry;
  refreshingTelemetry: boolean;
  onRefreshTelemetry: () => void;
  silent: boolean;
  onToggleSilent: () => void;
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  alertNotes: string;
  onChangeAlertNotes: (value: string) => void;
  tapCount: number;
  countdown: number | null;
  onShieldTap: () => void;
  onCancelCountdown: () => void;
  onRefreshCaseLocation: (item: RescueCase) => Promise<void>;
  onSendMessage: (item: RescueCase, text: string) => Promise<void>;
  onCloseCase: (item: RescueCase) => Promise<void>;
  onOpenFakeCall: () => void;
  onNavigate: (view: "safewalk" | "contacts" | "resources" | "settings") => void;
}) {
  const [chatText, setChatText] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [updatingTelemetry, setUpdatingTelemetry] = useState(false);
  const [closingCase, setClosingCase] = useState(false);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const requiredTaps = profile?.tapPattern === "5_taps" ? 5 : 3;
  const tapWindowSecs = requiredTaps === 5 ? 5 : 3;
  const caseIsActive = Boolean(activeCase && activeCase.status !== "resolved");
  const acknowledgement = activeCase?.actions.find(
    (action) => action.label === "Control Team acknowledged the alert",
  );

  useEffect(() => {
    if (countdown === null) return;
    cancelBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancelCountdown();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [countdown, onCancelCountdown]);

  const completedStages = activeCase
    ? new Set([
        "RESCUE Alert Sent",
        ...(activeCase.status !== "received"
          ? ["Control Team Notified", "Control Team Acknowledged"]
          : []),
        ...(activeResponder?.kind === "control" ? ["Support Member Assigned"] : []),
        ...(activeCase.status === "in-progress" || activeCase.status === "resolved"
          ? ["Case In Progress"]
          : []),
        ...(activeCase.status === "resolved" ? ["Case Resolved"] : []),
      ])
    : new Set<string>();

  async function handleChatSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeCase || !chatText.trim()) return;
    setSendingChat(true);
    try {
      await onSendMessage(activeCase, chatText.trim());
      setChatText("");
    } finally {
      setSendingChat(false);
    }
  }

  async function handleLiveLocationRefresh() {
    if (!activeCase) return;
    setUpdatingTelemetry(true);
    try {
      await onRefreshCaseLocation(activeCase);
    } finally {
      setUpdatingTelemetry(false);
    }
  }

  async function handleEndAlert() {
    if (!activeCase) return;
    setClosingCase(true);
    try {
      await onCloseCase(activeCase);
    } finally {
      setClosingCase(false);
    }
  }

  const responderTel = activeResponder?.phone?.replace(/[^\d+]/g, "");

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">MY SAFETY DASHBOARD</div>
          <h1>
            {greetingForHour()}, {firstNameOf(user)}
            <span>.</span>
          </h1>
          <p>
            Discreet RESCUE Alert support, consent-based location sharing, and quick tools whenever
            you need them.
          </p>
        </div>
        <div className="heading-actions">
          <button type="button" className="button button-small" onClick={onOpenFakeCall}>
            <Icon name="phoneCall" size={15} />
            Fake Call Deterrent
          </button>
          <span className="status-pill">
            <span className={`status-dot ${telemetry.geoStatus === "ready" ? "green" : "amber"}`} />
            {telemetry.batteryPercent !== null ? `Battery ${telemetry.batteryPercent}%` : "Safety ready"}
          </span>
        </div>
      </div>

      <section className={`alert-hero ${caseIsActive ? "hero-active" : ""}`}>
        <div className="hero-copy">
          <div className="eyebrow">
            {caseIsActive ? "ACTIVE RESCUE ALERT" : "RESCUE ALERT SHIELD"}
          </div>
          <h2>
            {caseIsActive
              ? "Your RESCUE alert is active."
              : "A discreet, rapid way to ask for help."}
          </h2>
          <p>
            {caseIsActive
              ? "Your case is available in the local Control Room. Use the chat below to share updates or end the alert once you are safe."
              : `Tap the shield ${requiredTaps} times within ${tapWindowSecs} seconds to start a RESCUE Alert. You'll have 3 seconds to cancel.`}
          </p>

          {!caseIsActive && (
            <>
              <div className="tap-hint" aria-live="polite">
                <span className="tap-dots" aria-hidden="true">
                  {Array.from({ length: requiredTaps }, (_, idx) => (
                    <i key={idx} className={tapCount >= idx + 1 ? "filled" : ""} />
                  ))}
                </span>
                <span>
                  {tapCount > 0
                    ? `${tapCount} of ${requiredTaps} taps`
                    : `${requiredTaps} rapid taps · ${tapWindowSecs}s window`}
                </span>
              </div>

              <div className="tag-selector" role="group" aria-label="Quick incident tags">
                {INCIDENT_TAGS.map((tag) => {
                  const selected = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={`tag-pill ${selected ? "selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => onToggleTag(tag)}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>

              <div className="alert-contact-picker">
                <strong>Include trusted contacts in this case</strong>
                <span>Local case details only; this demo does not notify contacts.</span>
                {contacts.length > 0 ? (
                  contacts.map((contact) => (
                    <label key={contact.id}>
                      <input
                        type="checkbox"
                        checked={selectedContactIds.includes(contact.id)}
                        onChange={() => onToggleContact(contact.id)}
                      />
                      <span>
                        {contact.name}
                        <small>{contact.relationship} · {contact.phone}</small>
                      </span>
                    </label>
                  ))
                ) : (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onNavigate("contacts")}
                  >
                    Add a trusted contact
                  </button>
                )}
              </div>

              <div style={{ marginTop: 10, maxWidth: 460 }}>
                <label htmlFor="alert-notes" className="sr-only">
                  Optional situation notes
                </label>
                <input
                  id="alert-notes"
                  className="field-input"
                  type="text"
                  maxLength={240}
                  placeholder="Optional note (e.g. Gate 3, blue jacket, cab plate)…"
                  value={alertNotes}
                  onChange={(event) => onChangeAlertNotes(event.target.value)}
                />
              </div>
            </>
          )}
        </div>

        <div className="hero-action">
          {caseIsActive && activeCase ? (
            <div className="hero-live-state">
              <span className="pulse-ring">
                <span />
              </span>
              <span>ALERT ACTIVE</span>
              <strong>{activeCase.id}</strong>
            </div>
          ) : (
            <button
              type="button"
              className="rescue-button"
              onClick={onShieldTap}
              aria-label={`Tap ${requiredTaps} times rapidly to start a RESCUE Alert`}
            >
              <span className="rescue-button-inner">
                <ShieldIcon size={38} />
                <span>RESCUE</span>
              </span>
            </button>
          )}
          <span className="button-caption">
            {caseIsActive
              ? `${activeCase?.silent ? "Silent Alert" : "Standard Alert"} · local demo`
              : silent
                ? "Silent Alert · no loud alarm"
                : "Standard alert mode"}
          </span>
          {!caseIsActive && (
            <small className="button-caption">
              Screen shield only; a browser app cannot detect your phone&apos;s power button.
            </small>
          )}
        </div>

        <div className="hero-options">
          <div className="silent-row">
            <div>
              <strong>Silent Alert</strong>
              <span>No loud sound; external delivery is not configured</span>
            </div>
            <button
              type="button"
              className={`switch ${silent ? "on" : ""}`}
              role="switch"
              aria-checked={caseIsActive ? (activeCase?.silent ?? silent) : silent}
              aria-label="Toggle Silent Alert"
              disabled={caseIsActive}
              onClick={onToggleSilent}
            >
              <span />
            </button>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-line" title={telemetry.locationLabel}>
              <Icon name="pin" size={14} />
              <span>{telemetry.locationLabel}</span>
            </div>
            <div className="telemetry-line">
              <Icon name="battery" size={14} />
              <span>
                {telemetry.batteryPercent !== null
                  ? `Device battery: ${telemetry.batteryPercent}%`
                  : "Battery readout unavailable"}
              </span>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={onRefreshTelemetry}
              disabled={refreshingTelemetry}
            >
              <Icon name="refresh" size={13} />
              {refreshingTelemetry ? "Checking GPS…" : "Refresh GPS & battery"}
            </button>
          </div>
        </div>
      </section>

      {countdown !== null && (
        <div className="modal-backdrop" role="presentation">
          <section
            className="countdown-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="countdown-title"
          >
            <span className="card-icon rose" style={{ margin: "0 auto", width: 48, height: 48 }}>
              <ShieldIcon size={26} />
            </span>
            <div className="eyebrow">RESCUE ALERT</div>
            <h2 id="countdown-title" style={{ margin: 0 }}>
              Sending in {countdown}…
            </h2>
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              A local demo case will be created for the Control Room. Push, SMS, and WhatsApp
              delivery are not configured. Press Escape or Cancel if triggered by mistake.
            </p>
            <div className="countdown-track">
              <span style={{ width: `${((3 - countdown) / 3) * 100}%` }} />
            </div>
            <button
              ref={cancelBtnRef}
              type="button"
              className="button button-danger-outline full-button"
              onClick={onCancelCountdown}
            >
              Cancel alert (Esc)
            </button>
          </section>
        </div>
      )}

      {caseIsActive && activeCase ? (
        <section className="card active-case" aria-labelledby="active-case-heading">
          <div className="section-heading">
            <div>
              <div className="eyebrow">LIVE RESPONSE</div>
              <h2 id="active-case-heading">Active Case &amp; Support Chat</h2>
            </div>
            <div className="heading-actions">
              <span className="case-id-pill">{activeCase.id}</span>
              <button
                type="button"
                className="button button-small"
                onClick={handleLiveLocationRefresh}
                disabled={updatingTelemetry}
              >
                <Icon name="pin" size={15} />
                {updatingTelemetry ? "Updating…" : "Refresh Live Location"}
              </button>
              <button
                type="button"
                className="button button-safe button-small"
                onClick={handleEndAlert}
                disabled={closingCase}
              >
                <Icon name="check" size={15} />
                {closingCase ? "Ending…" : "I'm Safe — End Alert"}
              </button>
            </div>
          </div>

          <div className="case-summary">
            <div className="case-stat">
              <small>Alert started</small>
              <strong>{formatTimeLabel(activeCase.createdAt)}</strong>
            </div>
            <div className="case-stat">
              <small>Alert taken by</small>
              <strong>{acknowledgement?.actor ?? "Awaiting Control Team acknowledgement"}</strong>
              {acknowledgement && (
                <small>Acknowledged {formatTimeLabel(acknowledgement.at)}</small>
              )}
            </div>
            <div className="case-stat">
              <small>Location</small>
              <strong>{activeCase.location}</strong>
            </div>
            <div className="case-stat">
              <small>Priority &amp; Mode</small>
              <strong>
                {activeCase.danger} · {activeCase.silent ? "Silent" : "Standard"}
              </strong>
            </div>
            <div className="case-stat">
              <small>Battery</small>
              <strong>
                {activeCase.batteryPercent !== null ? `${activeCase.batteryPercent}%` : "Not reported"}
              </strong>
            </div>
          </div>

          {activeCase.notes && (
            <div
              style={{
                padding: "11px 14px",
                borderRadius: 10,
                background: "var(--plum-50)",
                border: "1px solid var(--border)",
                fontSize: 13,
              }}
            >
              <strong>Incident details:</strong> {activeCase.notes}
            </div>
          )}

          <div>
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              7-STAGE RESPONSE TRACKER
            </div>
            <div className="case-status-grid">
              {STAGES.map((stage) => {
                const done = completedStages.has(stage);
                return (
                  <div
                    className={`case-stage ${done ? "done" : ""} ${
                      stage === "Police/Emergency Service Contacted" ? "unavailable" : ""
                    }`}
                    key={stage}
                  >
                    <span className="stage-mark">{done ? <Icon name="check" size={12} /> : null}</span>
                    <span>
                      {stage}
                      {stage === "Police/Emergency Service Contacted" && (
                        <small className="stage-note"> · official integration unavailable</small>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            <p style={{ margin: "8px 0 0", color: "var(--slate-600)", fontSize: 12 }}>
              Police or emergency services are not contacted by this demo. Audio calls and
              recording or evidence capture are not available here.
            </p>
          </div>

          <div className="active-case-columns">
            <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
              <div className="eyebrow">ASSIGNED RESPONDER</div>
              {activeResponder ? (
                <div className="responder-card">
                  <span className="avatar avatar-responder">
                    {activeResponder.name
                      .split(" ")
                      .map((part) => part[0])
                      .join("")}
                  </span>
                  <div className="responder-info">
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <strong>{activeResponder.name}</strong>
                      {activeResponder.verified && (
                        <span className="verified-badge">
                          <Icon name="check" size={12} /> Verified
                        </span>
                      )}
                    </div>
                    <span>
                      {activeResponder.role} · {activeResponder.officialId}
                    </span>
                    <span>
                      {activeResponder.station} · Status:{" "}
                      <strong>
                        {activeCase.responderAction}
                      </strong>
                    </span>
                  </div>
                  {responderTel ? (
                    <a className="button button-rose button-small" href={`tel:${responderTel}`}>
                      <Icon name="phone" size={15} />
                      Call Responder (phone app)
                    </a>
                  ) : (
                    <span className="status-pill">Audio call unavailable</span>
                  )}
                </div>
              ) : (
                <div className="responder-card">
                  <div className="responder-info">
                    <strong>Control Team Reviewing Alert</strong>
                    <span>
                      The case is visible in the local Control Room. A Control Team operator can
                      review it and assign support.
                    </span>
                  </div>
                  <a className="button button-small" href="tel:18007997233">
                    <Icon name="phone" size={15} />
                    24/7 Helpline
                  </a>
                </div>
              )}

              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "#fff",
                  fontSize: 13,
                  color: "var(--slate-600)",
                }}
              >
                <strong style={{ color: "var(--plum-950)", display: "block", marginBottom: 4 }}>
                  Trusted Contacts Selected · not notified in this demo
                </strong>
                {activeCase.trustedContactDetails.length > 0
                  ? activeCase.trustedContactDetails
                      .map((contact) => `${contact.name} · ${contact.phone}`)
                      .join(", ")
                  : activeCase.trustedContacts.length > 0
                    ? activeCase.trustedContacts.join(", ")
                  : "No contacts selected — manage your circle in Trusted Circle."}
              </div>
            </div>

            <div className="chat-panel" aria-label="Local demo support chat">
              <div className="chat-header">
                <h3>Direct Chat with Support Team</h3>
                <span className="status-pill">
                  <span className="status-dot amber" /> Local demo chat
                </span>
              </div>
              <div className="chat-messages">
                {activeCase.chat.length === 0 ? (
                  <p style={{ margin: 0, color: "var(--slate-500)", fontSize: 13 }}>
                    Send a message to share where you are, safe words, or what help you need.
                  </p>
                ) : (
                  activeCase.chat.map((msg) => {
                    const isSelf =
                      msg.senderRole === "member" ||
                      msg.from.toLowerCase().includes(user.name.toLowerCase());
                    return (
                      <div key={msg.id} className={`chat-bubble ${isSelf ? "self" : ""}`}>
                        <div className="chat-meta">
                          <span>{isSelf ? "You" : msg.from}</span>
                          <span>{formatTimeLabel(msg.at)}</span>
                        </div>
                        <div>{msg.text}</div>
                      </div>
                    );
                  })
                )}
              </div>
              <form className="chat-form" onSubmit={handleChatSubmit}>
                <label htmlFor="member-chat-input" className="sr-only">
                  Message support team
                </label>
                <input
                  id="member-chat-input"
                  className="field-input"
                  type="text"
                  maxLength={500}
                  placeholder="Type a safe message to your responder…"
                  value={chatText}
                  onChange={(event) => setChatText(event.target.value)}
                />
                <button
                  type="submit"
                  className="button button-primary button-small"
                  disabled={sendingChat || !chatText.trim()}
                >
                  Send
                </button>
              </form>
            </div>
          </div>
        </section>
      ) : (
        <div className="dashboard-grid">
          <article className="card feature-card">
            <div className="card-topline">
              <span className="card-icon">
                <Icon name="walk" size={18} />
              </span>
              <span className="eyebrow">TIMED CHECK-IN</span>
            </div>
            <h3>Safe-Walk Timer</h3>
            <p>
              Heading home or meeting someone new? Set a countdown that creates a RESCUE Alert if
              you don&apos;t check in safely.
            </p>
            <button
              type="button"
              className="button button-small"
              onClick={() => onNavigate("safewalk")}
              style={{ marginTop: "auto", alignSelf: "flex-start" }}
            >
              Start Safe-Walk
            </button>
          </article>

          <article className="card feature-card">
            <div className="card-topline">
              <span className="card-icon rose">
                <Icon name="users" size={18} />
              </span>
              <span className="eyebrow">YOUR CIRCLE</span>
            </div>
            <h3>Trusted Contacts ({contacts.length})</h3>
            <p>
              {contacts.length > 0
                ? `${contacts
                    .slice(0, 2)
                    .map((c) => c.name)
                    .join(", ")}${contacts.length > 2 ? ` +${contacts.length - 2} more` : ""} ready for alert notifications.`
                : "Add family or close friends so they can be reached with one tap."}
            </p>
            <button
              type="button"
              className="button button-small"
              onClick={() => onNavigate("contacts")}
              style={{ marginTop: "auto", alignSelf: "flex-start" }}
            >
              Manage Trusted Circle
            </button>
          </article>

          <article className="card feature-card">
            <div className="card-topline">
              <span className="card-icon safe">
                <Icon name="phoneCall" size={18} />
              </span>
              <span className="eyebrow">DISCREET DETERRENT</span>
            </div>
            <h3>Fake Call &amp; Helplines</h3>
            <p>
              Trigger a realistic incoming call from &ldquo;Mom&rdquo; to step away from an
              uncomfortable moment, or reach 24/7 helplines.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: "auto" }}>
              <button type="button" className="button button-rose button-small" onClick={onOpenFakeCall}>
                Simulate Call
              </button>
              <button
                type="button"
                className="button button-small"
                onClick={() => onNavigate("resources")}
              >
                24/7 Helplines
              </button>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
