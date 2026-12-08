import { useEffect, useRef, useState } from "react";
import { Icon, ShieldIcon } from "../components/Icons";
import { CaseProgress } from "../components/CaseProgress";
import { useLanguage } from "../language";
import type {
  AuthUser,
  RescueCase,
  Responder,
  TrustedContact,
  UserProfile,
} from "../types";
import { formatTimeLabel, type DeviceTelemetry } from "../utils/telemetry";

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
  onNavigate: (view: "safewalk" | "contacts" | "resources" | "settings") => void;
}) {
  const { tr } = useLanguage();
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
            {tr(greetingForHour(), "నమస్కారం")}, {firstNameOf(user)}
            <span>.</span>
          </h1>
          <p>
            {tr("Your safety tools, journey check-ins, and support in one place.", "మీ భద్రతా సాధనాలు, ప్రయాణ చెక్ ఇన్‌లు మరియు సహాయం ఒకే చోట.")}
          </p>
        </div>
        <div className="heading-actions">
          <span className="status-pill">
            <span className={`status-dot ${telemetry.geoStatus === "ready" ? "green" : "amber"}`} />
            {telemetry.batteryPercent !== null ? `Battery ${telemetry.batteryPercent}%` : "Safety ready"}
          </span>
        </div>
      </div>

      <section className={`alert-hero ${caseIsActive ? "hero-active" : ""}`}>
        <div className="hero-copy">
          <div className="eyebrow">
            {caseIsActive ? tr("ACTIVE RESCUE ALERT", "ప్రస్తుత RESCUE హెచ్చరిక") : tr("RESCUE ALERT", "RESCUE హెచ్చరిక")}
          </div>
          <h2>
            {caseIsActive
              ? tr("Your RESCUE alert is active.", "మీ RESCUE హెచ్చరిక సక్రియంగా ఉంది.")
              : tr("Ask for help quickly.", "త్వరగా సహాయం కోరండి.")}
          </h2>
          <p>
            {caseIsActive
              ? tr("Your case is in the local Control Room. Use the chat below to share updates.", "మీ కేసు స్థానిక కంట్రోల్ రూమ్‌లో ఉంది. వివరాలు తెలియజేయడానికి కింది చాట్ ఉపయోగించండి.")
              : tr(`Tap the shield ${requiredTaps} times within ${tapWindowSecs} seconds to create an alert. You have 3 seconds to cancel.`, `హెచ్చరిక కోసం ${tapWindowSecs} సెకన్లలో షీల్డ్‌ను ${requiredTaps} సార్లు నొక్కండి. రద్దు చేయడానికి 3 సెకన్లు ఉంటాయి.`)}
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
            <div className="case-stat"><small>{tr("Case person", "కేసులో వ్యక్తి")}</small><strong>{activeCase.profileName}</strong></div>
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
              RESPONSE TRACKER
            </div>
            <CaseProgress item={activeCase} responder={activeResponder} />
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
                          <Icon name="check" size={12} /> Locally approved
                        </span>
                      )}
                    </div>
                    <span>
                      {activeResponder.role} · {activeResponder.officialId}
                    </span>
                    {activeResponder.phone && <span>{tr("Phone", "ఫోన్")}: <a href={`tel:${responderTel}`}>{activeResponder.phone}</a></span>}
                    {activeResponder.contactEmail && <span>{tr("Email", "ఇమెయిల్")}: <a href={`mailto:${activeResponder.contactEmail}`}>{activeResponder.contactEmail}</a></span>}
                    <span>
                      {activeResponder.station} · Status:{" "}
                      <strong>
                        {activeCase.responderAction}
                      </strong>
                    </span>
                    <span>{activeCase.assignmentAcceptedAt ? `Assignment accepted by ${activeCase.assignmentAcceptedBy}` : activeCase.assignmentHasOperatorAccount === false ? "Contact only — no Control Room login linked" : "Waiting for the assigned support member to accept"}</span>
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
                    <strong>{activeCase.responderId ? "Assigned support details are unavailable" : "Waiting for Control Team"}</strong>
                    <span>
                      {activeCase.responderId ? "Ask the Control Room to check the assigned support profile." : "The case is visible in the local Control Room. A Control Team operator can review it and assign support."}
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
            <h3>{tr("Safe Journey", "సురక్షిత ప్రయాణం")}</h3>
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
              {tr("Start Safe Journey", "సురక్షిత ప్రయాణం ప్రారంభించండి")}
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
                    .join(", ")}${contacts.length > 2 ? ` +${contacts.length - 2} more` : ""} saved as trusted contacts. They are not notified by this demo.`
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
              <span className="eyebrow">{tr("SUPPORT", "సహాయం")}</span>
            </div>
            <h3>{tr("Emergency Helplines", "అత్యవసర సహాయ నంబర్లు")}</h3>
            <p>{tr("Find support and emergency contact numbers.", "సహాయ మరియు అత్యవసర నంబర్లను కనుగొనండి.")}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: "auto" }}>
              <button
                type="button"
                className="button button-small"
                onClick={() => onNavigate("resources")}
              >
                {tr("View helplines", "సహాయ నంబర్లు")}
              </button>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
