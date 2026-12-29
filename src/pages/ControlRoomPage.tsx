import { useEffect, useRef, useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import { CaseProgress } from "../components/CaseProgress";
import { QueueShortcuts } from "../components/QueueShortcuts";
import { StationSelect } from "../components/StationSelect";
import stations from "../asr-stations.json";
import type { AuditEntry, AuthUser, CheckIn, RescueCase, Responder } from "../types";
import { useLanguage } from "../language";
import { formatDateTimeLabel, formatTimeLabel } from "../utils/telemetry";

const RESPONDER_STATUSES = [
  "Alert received",
  "Reviewing case",
  "Calling user",
  "Dispatched",
  "En route",
  "Arrived",
  "Case in progress",
  "Case resolved",
];

export function ControlRoomPage({
  user,
  onStationChange,
  cases,
  checkIns,
  responders,
  liveStatus,
  casesSyncState,
  selectedId,
  onSelectCase,
  onCaseUpdated,
  onRespondersUpdated,
  onToast,
}: {
  user: AuthUser;
  onStationChange: (station: string) => void;
  cases: RescueCase[];
  checkIns: CheckIn[];
  responders: Responder[];
  liveStatus: "connecting" | "live" | "reconnecting";
  casesSyncState: "loading" | "current" | "error";
  selectedId: string;
  onSelectCase: (id: string) => void;
  onCaseUpdated: (updated: RescueCase) => void;
  onRespondersUpdated: (items: Responder[]) => void;
  onToast: (msg: string) => void;
}) {
  const { tr } = useLanguage();
  const [tab, setTab] = useState<"cases" | "directory" | "audit">("cases");
  const [pendingResponderId, setPendingResponderId] = useState("");
  const [assigningResponder, setAssigningResponder] = useState(false);
  const [pendingStatus, setPendingStatus] = useState("");
  const [savingCase, setCaseActionBusy] = useState(false);
  const actionInFlight = useRef(false);
  const casePanel = useRef<HTMLElement>(null);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const [newResponderName, setNewResponderName] = useState("");
  const [responderPhone, setResponderPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const station = user.station ?? "Paderu";
  const [changingStation, setChangingStation] = useState(false);
  const caseActionBusy = savingCase || changingStation;
  const [profileStation, setProfileStation] = useState("");
  const [editingResponderId, setEditingResponderId] = useState<string | null>(null);
  const [savingResponder, setSavingResponder] = useState(false);
  const responsibleOperator = responders.find((item) => item.id === editingResponderId)?.operatorEmail || user.email;
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const orderedCases = [...cases].sort((a, b) => {
    const severity = { Critical: 0, High: 1, Elevated: 2, Low: 3 };
    if ((a.status === "resolved") !== (b.status === "resolved")) {
      return a.status === "resolved" ? 1 : -1;
    }
    return (
      severity[a.danger] - severity[b.danger] ||
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  });

  const selected = orderedCases.find((item) => item.id === selectedId);
  const chatText = selected ? chatDrafts[selected.id] ?? "" : "";
  const unreadCount = cases.filter((item) => item.status !== "resolved" && item.isUnread).length;
  const directoryResponder = responders.find((item) => item.id === selected?.responderId);
  const selectedResponder = selected?.assignedResponder ?? directoryResponder;
  const acknowledgement = selected?.actions.find(
    (action) => action.label === "Control Team acknowledged the alert",
  );
  const verifiedResponders = responders.filter(
    (item) => item.verified && item.kind === "control" && Boolean(item.phone && item.operatorUserId)
      && Object.keys(stations).includes(item.station),
  );

  useEffect(() => {
    setPendingResponderId(selected?.responderId ?? "");
  }, [selected?.id, selected?.responderId]);

  useEffect(() => {
    setPendingStatus(selected?.responderAction ?? "");
  }, [selected?.id, selected?.responderAction]);

  async function switchStation(next: string) {
    setChangingStation(true);
    try {
      const saved = await rescueApi.setStation(next);
      onStationChange(saved.station);
      onToast(tr("Operating station changed", "పోలీస్ స్టేషన్ మార్చబడింది") + " · " + saved.station);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not change station.");
    } finally {
      setChangingStation(false);
    }
  }

  useEffect(() => {
    if (tab !== "audit") return;
    let cancelled = false;
    setLoadingAudit(true);
    rescueApi
      .audit()
      .then((rows) => {
        if (!cancelled) setAuditEntries(rows);
      })
      .catch((err: Error) => {
        if (!cancelled) onToast(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingAudit(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, onToast, cases]);

  function focusPanel(target: HTMLElement | null) {
    if (!target) return;
    // The sticky header wraps on small screens, especially in Telugu.
    const headerHeight = document.querySelector(".app-shell .topbar")?.getBoundingClientRect().height ?? 0;
    const panel = target.closest(".queue-shortcuts") ?? target;
    target.focus({ preventScroll: true });
    window.scrollBy({ top: panel.getBoundingClientRect().top - headerHeight - 12 });
  }

  function openCase(id: string, trigger: HTMLButtonElement) {
    lastTrigger.current = trigger;
    onSelectCase(id);
    // The first selection mounts the case panel. Reopening it should also move focus.
    requestAnimationFrame(() => focusPanel(casePanel.current));
  }

  function returnToQueue() {
    const trigger = lastTrigger.current;
    focusPanel(trigger?.isConnected ? trigger : document.getElementById("shortcuts-title"));
  }

  async function runCaseAction(action: () => Promise<RescueCase>, successMsg?: string) {
    if (actionInFlight.current || changingStation) return false;
    actionInFlight.current = true;
    setCaseActionBusy(true);
    try {
      const updated = await action();
      onCaseUpdated(updated);
      if (successMsg) onToast(successMsg);
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Action failed.");
      return false;
    } finally {
      actionInFlight.current = false;
      setCaseActionBusy(false);
    }
  }

  async function assignSupport() {
    if (!selected || !pendingResponderId || pendingResponderId === selected.responderId || actionInFlight.current || changingStation) return;
    actionInFlight.current = true;
    setCaseActionBusy(true);
    setAssigningResponder(true);
    try {
      if (!acknowledgement) {
        const acknowledgedCase = await rescueApi.acknowledge(selected.id);
        onCaseUpdated(acknowledgedCase);
      }
      const updated = await rescueApi.assign(selected.id, pendingResponderId);
      onCaseUpdated(updated);
      onToast(`Support assigned to ${updated.profileName}'s case.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not assign support to this case.");
    } finally {
      setAssigningResponder(false);
      actionInFlight.current = false;
      setCaseActionBusy(false);
    }
  }

  function editProfile(profile?: Responder) {
    setEditingResponderId(profile?.id ?? null);
    setNewResponderName(profile?.name ?? "");
    setResponderPhone(profile?.phone ?? "");
    setContactEmail(profile?.contactEmail ?? "");
    setProfileStation(profile && Object.keys(stations).includes(profile.station) ? profile.station : "");
    if (profile) document.getElementById("resp-name")?.focus();
  }

  async function handleAddResponder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newResponderName.trim()) return;
    setSavingResponder(true);
    try {
      const body = {
        name: newResponderName.trim(), phone: responderPhone.trim(), contactEmail: contactEmail.trim(),
        station: profileStation || station, operatorEmail: responsibleOperator,
      };
      const saved = editingResponderId
        ? await rescueApi.updateResponder(editingResponderId, body)
        : await rescueApi.addResponder(body);
      onRespondersUpdated(editingResponderId ? responders.map((item) => item.id === saved.id ? saved : item) : [...responders, saved]);
      editProfile();
      onToast(`Saved ${saved.name}. Local approval may be required before assignment.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not add responder.");
    } finally {
      setSavingResponder(false);
    }
  }

  async function handleVerifyResponder(responder: Responder) {
    try {
      const verified = await rescueApi.verifyResponder(responder.id);
      onRespondersUpdated(responders.map((r) => (r.id === verified.id ? verified : r)));
      onToast(`${verified.name} locally approved for assignment.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not verify responder.");
    }
  }

  async function handleSendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !chatText.trim()) return;
    const caseId = selected.id;
    const draft = chatText;
    const message = chatText.trim();
    if (await runCaseAction(() => rescueApi.sendMessage(caseId, message))) {
      setChatDrafts((previous) => previous[caseId] === draft ? { ...previous, [caseId]: "" } : previous);
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{tr("ASR DISTRICT · SHARED QUEUE", "అల్లూరి జిల్లా · ఉమ్మడి కేసుల జాబితా")}</div>
          <h1>
            {tr("RESCUE Control Room", "RESCUE కంట్రోల్ రూమ్")}<span>.</span>
          </h1>
          <p>
            {tr("The audit log records your operating station. Changing it keeps all district cases visible.", "మీరు ఎంచుకున్న స్టేషన్ ఆడిట్ లాగ్‌లో నమోదవుతుంది. స్టేషన్ మార్చినా అన్ని జిల్లా కేసులు కనిపిస్తాయి.")}
          </p>
        </div>
        <StationSelect id="operating-station" label={tr("Operating police station", "పోలీస్ స్టేషన్")}
          value={station} onChange={switchStation} disabled={caseActionBusy || savingResponder} />
        <div className="duration-chips station-tabs" role="tablist" aria-label="Control Room sections">
          <button
            type="button"
            className={`duration-chip ${tab === "cases" ? "active" : ""}`}
            onClick={() => setTab("cases")}
          >
            Cases ({cases.filter((c) => c.status !== "resolved").length} open)
          </button>
          <button
            type="button"
            className={`duration-chip ${tab === "directory" ? "active" : ""}`}
            onClick={() => setTab("directory")}
          >
            Responders ({responders.length})
          </button>
          <button
            type="button"
            className={`duration-chip ${tab === "audit" ? "active" : ""}`}
            onClick={() => setTab("audit")}
          >
            Audit Log
          </button>
        </div>
      </div>

      {tab === "cases" && (
        <>
          {checkIns.some((item) => item.status === "active") && <section className="card panel" style={{ marginBottom: 16 }}>
            <div className="section-heading"><div><div className="eyebrow">{tr("JOURNEY MONITOR", "ప్రయాణ పర్యవేక్షణ")}</div><h2>{tr("Active journeys", "ప్రస్తుత ప్రయాణాలు")}</h2></div></div>
            <div className="journey-monitor">{checkIns.filter((item) => item.status === "active").map((item) => <article key={item.id} className="journey-monitor-item"><strong>{item.userName || "Member"} · {item.destination}</strong><span>{tr("Location", "స్థలం")}: {item.location || tr("Not provided", "అందించలేదు")}</span><span>{tr("Next check-in", "తదుపరి చెక్ ఇన్")}: {item.nextCheckAt ? formatDateTimeLabel(item.nextCheckAt) : tr("Not set", "సెట్ చేయలేదు")}</span><span>{tr("Automated call", "ఆటోమేటిక్ కాల్")}: {item.voiceCallsEnabled ? (item.lastCallStatus || tr("scheduled", "షెడ్యూల్ చేయబడింది")) : tr("off", "ఆఫ్")}</span>{(item.voicePhone || item.userPhone) && <a className="button button-small" href={`tel:${(item.voicePhone || item.userPhone || "").replace(/[^\d+]/g, "")}`}>{tr("Call member manually", "వ్యక్తికి కాల్ చేయండి")}</a>}</article>)}</div>
          </section>}
          {orderedCases.length === 0 ? (
            <div className="card panel">
              <strong>{casesSyncState === "loading" ? tr("Loading alerts…", "హెచ్చరికలు లోడ్ అవుతున్నాయి…") : casesSyncState === "error" ? tr("Unable to refresh alerts", "హెచ్చరికలను నవీకరించలేకపోయాం") : tr("No active or recorded RESCUE Alert cases.", "ప్రస్తుతం RESCUE హెచ్చరిక కేసులు లేవు.")}</strong>
              <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>{casesSyncState === "error" ? tr("The app will retry automatically.", "యాప్ స్వయంచాలకంగా మళ్లీ ప్రయత్నిస్తుంది.") : tr("New RESCUE Alerts and escalated Safe-Walk timers appear here as they arrive.", "కొత్త హెచ్చరికలు మరియు ప్రయాణ హెచ్చరికలు ఇక్కడ కనిపిస్తాయి.")}</p>
            </div>
          ) : (
            <div className="control-grid">
              <QueueShortcuts queue={orderedCases} selectedId={selectedId} onOpen={openCase} />
              <aside className="card panel">
                <div className="section-heading">
                  <div>
                    <div className="eyebrow">{tr("ALERT QUEUE", "హెచ్చరికల జాబితా")}</div>
                    <h2 style={{ fontSize: 18 }}>{tr("Alert Queue", "హెచ్చరికల జాబితా")}</h2>
                    <small>{tr("Select an alert to mark it as read.", "హెచ్చరికను చదివినట్లు గుర్తించడానికి ఎంచుకోండి.")}</small>
                  </div>
                  <span className="status-pill">
                    <span className={`status-dot ${liveStatus === "live" && casesSyncState === "current" ? "green" : "amber"}`} /> {casesSyncState === "error" ? tr("Sync error", "సమకాలీకరణ లోపం") : liveStatus === "live" && casesSyncState === "current" ? tr("Live queue", "లైవ్ జాబితా") : tr("Connecting", "కనెక్ట్ అవుతోంది")}
                  </span>
                </div>
                <div className="queue-unread-summary" role="status">{casesSyncState === "loading" ? tr("Loading alerts…", "హెచ్చరికలు లోడ్ అవుతున్నాయి…") : casesSyncState === "error" ? tr("Unable to refresh alerts. Retrying…", "హెచ్చరికలను నవీకరించలేకపోయాం. మళ్లీ ప్రయత్నిస్తున్నాం…") : `${unreadCount} ${tr("unread open alerts", "చదవని ఓపెన్ హెచ్చరికలు")}`}</div>
                <div className="queue-list">
                  {orderedCases.map((item, index) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`queue-item ${selected?.id === item.id ? "selected" : ""}`}
                      aria-pressed={selected?.id === item.id}
                      onClick={(event) => openCase(item.id, event.currentTarget)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>#{index + 1} · {item.profileName}</strong>
                        {item.isUnread && item.status !== "resolved" && <span className="unread-label">{tr("Unread", "చదవలేదు")}</span>}
                        <span className={`severity-badge ${item.danger.toLowerCase()}`}>
                          {item.danger}
                        </span>
                      </div>
                      <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                        {item.id} · {item.status}
                      </span>
                      <span style={{ fontSize: 12, color: "var(--slate-500)" }}>
                        {tr("Created", "సృష్టించిన సమయం")} {formatTimeLabel(item.createdAt)} · {item.location}
                      </span>
                      <span style={{ fontSize: 12, color: "var(--slate-600)" }}>{tr("Battery", "బ్యాటరీ")}: {item.batteryPercent === null ? tr("Not reported", "అందుబాటులో లేదు") : `${item.batteryPercent}%`}</span>
                    </button>
                  ))}
                </div>
              </aside>

              {!selected && <section className="card panel"><strong>{tr("Select an alert to view its details", "వివరాలను చూడటానికి హెచ్చరికను ఎంచుకోండి")}</strong><p>{tr("Unread alerts are marked in the queue. Selecting one marks it as read for your account.", "చదవని హెచ్చరికలు జాబితాలో గుర్తించబడతాయి. ఒకటి ఎంచుకుంటే మీ ఖాతాకు చదివినట్లు గుర్తించబడుతుంది.")}</p></section>}

              {selected && (
                <section className="case-workspace" tabIndex={-1} ref={casePanel} aria-labelledby="selected-case-title">
                  <div className="control-hero">
                    <div>
                      <div className="control-hero-label">SELECTED {selected.status === "resolved" ? "RESOLVED" : "ACTIVE"} CASE</div>
                      <h2 id="selected-case-title">{selected.profileName}</h2>
                      <p><Icon name="pin" size={16} /> {selected.location || "Location unavailable"}</p>
                      <span>{selected.id} · {selected.danger} priority · {selected.status.replace("-", " ")} · {tr("Battery", "బ్యాటరీ")}: {selected.batteryPercent === null ? tr("Not reported", "అందుబాటులో లేదు") : `${selected.batteryPercent}%`}</span>
                    </div>
                    <div className="control-hero-actions">
                      <button type="button" className="button button-small" onClick={returnToQueue}>
                        <span aria-hidden="true">↑</span> {tr("Back to queue", "జాబితాకు తిరిగి వెళ్లండి")}
                      </button>
                      {selected.latitude !== null && selected.longitude !== null && (
                        <a className="button button-small" href={`https://maps.google.com/?q=${selected.latitude},${selected.longitude}`} target="_blank" rel="noreferrer">Open location in map</a>
                      )}
                      {selected.userPhone && <a className="button button-small" href={`tel:${selected.userPhone.replace(/[^\d+]/g, "")}`}>Call member</a>}
                    </div>
                  </div>
                  <div className="card panel">
                    <div className="section-heading">
                      <div>
                        <div className="eyebrow">CASE DISPATCH</div>
                        <h2>
                          {selected.profileName} · {selected.id}
                        </h2>
                      </div>
                      <span className="case-id-pill">{selected.status.replace("-", " ")}</span>
                    </div>

                    <div>
                      <div className="eyebrow" style={{ marginBottom: 8 }}>{selected.status === "resolved" ? tr("CASE PROGRESS", "కేసు పురోగతి") : tr("CASE ACTIONS", "కేసు చర్యలు")}</div>
                      {selected.status === "resolved" && <p className="case-closed-notice" role="status">{tr("This case is closed. Its timeline is read-only; choose an open case to acknowledge, assign support, update status, or send a message.", "ఈ కేసు ముగిసింది. వివరాలను మాత్రమే చూడవచ్చు; చర్యల కోసం ఓపెన్ కేసును ఎంచుకోండి.")}</p>}
                      <CaseProgress
                        item={selected}
                        responder={selectedResponder}
                        busy={caseActionBusy}
                        needsSupportProfile={verifiedResponders.length === 0}
                        onAcknowledge={() => void runCaseAction(() => rescueApi.acknowledge(selected.id), "Alert acknowledged.")}
                        onAssign={() => { if (verifiedResponders.length === 0) { setTab("directory"); onToast("Add and locally approve a support member, then return to the case."); } else document.getElementById("ctrl-assign")?.focus(); }}
                        onAccept={directoryResponder?.operatorUserId === user.id ? () => void runCaseAction(() => rescueApi.acceptAssignment(selected.id), "Assignment accepted.") : undefined}
                        onStart={() => void runCaseAction(() => rescueApi.setResponderStatus(selected.id, "Case in progress"), "Case is in progress.")}
                        onResolve={() => void runCaseAction(() => rescueApi.closeCase(selected.id), "Case resolved.")}
                      />
                      <details className="case-actions-help">
                        <summary>{tr("How case actions work", "కేసు చర్యలు ఎలా పని చేస్తాయి")}</summary>
                        <ol>
                          <li>{tr("Acknowledge records that the Control Team has seen the alert.", "స్వీకరించడం ద్వారా కంట్రోల్ టీమ్ హెచ్చరికను చూసినట్లు నమోదు అవుతుంది.")}</li>
                          <li>{tr("Select an approved support member and assign them to this case. Call them manually; assignment does not notify them.", "ఆమోదించిన సహాయకుడిని ఈ కేసుకు కేటాయించి, వారికి స్వయంగా కాల్ చేయండి. కేటాయింపు ద్వారా సమాచారం పంపబడదు.")}</li>
                          <li>{tr("Choose a responder status and press Update status to save it. Use chat to message the member in this app.", "సహాయకుడి స్థితిని ఎంచుకుని నవీకరణ బటన్ నొక్కండి. యాప్‌లో సందేశం పంపడానికి చాట్ ఉపయోగించండి.")}</li>
                          <li>{tr("Mark resolved only when the case can be closed. Closed cases are read-only.", "కేసును ముగించవచ్చని నిర్ధారించిన తర్వాత మాత్రమే పరిష్కరించబడినట్లు గుర్తించండి. ముగిసిన కేసులను చూడడం మాత్రమే సాధ్యం.")}</li>
                          <li>{tr("Police and emergency-service integration is unavailable; this app does not contact them.", "పోలీసులు మరియు అత్యవసర సేవల అనుసంధానం లేదు; ఈ యాప్ వారిని సంప్రదించదు.")}</li>
                        </ol>
                      </details>
                    </div>

                    <div className="case-summary">
                      <div className="case-stat">
                        <small>Location</small>
                        <strong>
                          {selected.location}
                          {selected.latitude !== null && selected.longitude !== null && (
                            <>
                              {" · "}
                              <a
                                href={`https://maps.google.com/?q=${selected.latitude},${selected.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                title="Open coordinates in external Google Maps"
                              >
                                Open external map
                              </a>
                            </>
                          )}
                        </strong>
                      </div>
                      <div className="case-stat">
                        <small>Member Phone</small>
                        <strong>{selected.userPhone || "Not set"}</strong>
                      </div>
                      <div className="case-stat">
                        <small>Battery</small>
                        <strong>
                          {selected.batteryPercent !== null
                            ? `${selected.batteryPercent}%`
                            : "Unknown"}
                        </strong>
                      </div>
                      <div className="case-stat">
                        <small>Trusted Contacts · not notified by demo</small>
                        <strong>
                          {selected.trustedContactDetails.length
                            ? selected.trustedContactDetails
                                .map((contact) =>
                                  `${contact.name} (${contact.relationship}) · ${contact.phone}${
                                    contact.email ? ` · ${contact.email}` : ""
                                  }`,
                                )
                                .join(", ")
                            : selected.trustedContacts.length
                              ? selected.trustedContacts.join(", ")
                            : "None"}
                        </strong>
                      </div>
                      <div className="case-stat">
                        <small>Alert taken by</small>
                        <strong>{acknowledgement?.actor ?? "Awaiting acknowledgement"}</strong>
                        {acknowledgement && (
                          <small>Acknowledged {formatTimeLabel(acknowledgement.at)}</small>
                        )}
                      </div>
                      <div className="case-stat">
                        <small>Assigned support member</small>
                        <strong>{selectedResponder?.name ?? (selected.responderId ? "Previous support profile unavailable — reassign" : "Not assigned")}</strong>
                        {selectedResponder?.station && <span>{selectedResponder.station}</span>}
                        {selectedResponder?.phone && <a href={`tel:${selectedResponder.phone}`}>{selectedResponder.phone}</a>}
                        {selectedResponder?.contactEmail && <a href={`mailto:${selectedResponder.contactEmail}`}>{selectedResponder.contactEmail}</a>}
                        {selected.responderId && <small>{selected.assignmentAcceptedAt ? `Accepted by ${selected.assignmentAcceptedBy} · ${formatDateTimeLabel(selected.assignmentAcceptedAt)}` : selected.assignmentHasOperatorAccount ? "Awaiting operator acceptance" : "Reassign to a station operator"}</small>}
                      </div>
                    </div>

                    {selected.notes && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          background: "var(--rose-50)",
                          border: "1px solid #ecc0cb",
                          fontSize: 13,
                        }}
                      >
                        <strong>Member Notes:</strong> {selected.notes}
                      </div>
                    )}

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                      {!acknowledgement && selected.status !== "resolved" && <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={caseActionBusy}
                        onClick={() =>
                          runCaseAction(
                            () => rescueApi.acknowledge(selected.id),
                            "Alert acknowledged.",
                          )
                        }
                      >
                        Acknowledge Alert
                      </button>}
                      {selected.responderId && directoryResponder?.operatorUserId === user.id && !selected.assignmentAcceptedAt && selected.status !== "resolved" && (
                        <button type="button" className="button button-primary button-small" disabled={caseActionBusy} onClick={() => void runCaseAction(() => rescueApi.acceptAssignment(selected.id), "Assignment accepted.")}>Accept Assignment</button>
                      )}
                      {selectedResponder?.phone && <a className="button button-small" href={`tel:${selectedResponder.phone}`}><Icon name="phone" size={14} />Call Assigned Support</a>}
                      {selected.userPhone && (
                        <a
                          className="button button-rose button-small"
                          href={`tel:${selected.userPhone.replace(/[^\d+]/g, "")}`}
                        >
                          <Icon name="phone" size={14} />
                          Call Member (phone app)
                        </a>
                      )}
                      {selected.status !== "resolved" && (
                        <button
                          type="button"
                          className="button button-safe button-small"
                          disabled={caseActionBusy}
                          onClick={() =>
                            runCaseAction(() => rescueApi.closeCase(selected.id), "Case resolved.")
                          }
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                    <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 12 }}>
                      Statuses are entered by operators; assigning support does not send a notification.
                      Police and emergency-service integration is unavailable.
                    </p>

                    {selected.status !== "resolved" && <div className="two-col-grid">
                      <div className="field-group">
                        <label htmlFor="ctrl-assign">Assign support to this case</label>
                        <select
                          id="ctrl-assign"
                          className="field-select"
                          disabled={caseActionBusy || verifiedResponders.length === 0}
                          value={pendingResponderId}
                          onChange={(event) => setPendingResponderId(event.target.value)}
                        >
                          <option value="">Select support member…</option>
                          {selected.responderId && !verifiedResponders.some((r) => r.id === selected.responderId) && <option value={selected.responderId}>Previous assignment unavailable — select a support member</option>}
                          {verifiedResponders.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.station} · {r.name} · {r.phone}
                            </option>
                          ))}
                        </select>
                        <button type="button" className="button button-primary button-small" disabled={caseActionBusy || !pendingResponderId || pendingResponderId === selected.responderId} onClick={() => void assignSupport()}>
                          {assigningResponder ? tr("Assigning…", "కేటాయిస్తున్నారు…") : !acknowledgement ? tr("Acknowledge & assign to this case", "కేసును స్వీకరించి సహాయకుడిని కేటాయించండి") : selected.responderId ? tr("Reassign support", "మరొక సహాయకుడిని కేటాయించండి") : tr("Assign to this case", "ఈ కేసుకు కేటాయించండి")}
                        </button>
                        <small>{verifiedResponders.length === 0 ? tr("First add and locally approve a support member in Responders.", "ముందుగా Responders లో సహాయకుడిని చేర్చి స్థానికంగా ఆమోదించండి.") : tr("Select an approved member, then press the assign button. Approving a profile alone does not assign a case.", "ఆమోదించిన సభ్యుడిని ఎంచుకుని కేటాయించే బటన్ నొక్కండి. ప్రొఫైల్ ఆమోదం మాత్రమే కేసుకు కేటాయించదు.")}</small>
                        {verifiedResponders.length === 0 && <button type="button" className="button button-small" onClick={() => setTab("directory")}>{tr("Add support member", "సహాయకుడిని చేర్చండి")}</button>}
                      </div>

                      <div className="field-group">
                        <label htmlFor="ctrl-status">Responder status</label>
                        <select
                          id="ctrl-status"
                          className="field-select"
                          disabled={
                            caseActionBusy ||
                            !selected.responderId ||
                            selectedResponder?.kind !== "control"
                          }
                          value={pendingStatus}
                          onChange={(event) => setPendingStatus(event.target.value)}
                        >
                          {!RESPONDER_STATUSES.includes(selected.responderAction) && <option value={selected.responderAction}>{selected.responderAction}</option>}
                          {RESPONDER_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button type="button" className="button button-small" disabled={caseActionBusy || !selected.responderId || selectedResponder?.kind !== "control" || !pendingStatus || pendingStatus === selected.responderAction} onClick={() => void runCaseAction(() => rescueApi.setResponderStatus(selected.id, pendingStatus), `Status updated to ${pendingStatus}.`)}>{tr("Update status", "స్థితిని నవీకరించండి")}</button>
                        <small>{!selected.responderId ? tr("Assign support before updating the responder status.", "స్థితిని నవీకరించే ముందు సహాయకుడిని కేటాయించండి.") : pendingStatus === "Case resolved" ? tr("Updating to Case resolved will close this case.", "కేసు పరిష్కరించబడినట్లు మార్చితే కేసు ముగుస్తుంది.") : tr("Choose a status and press Update status to save it.", "స్థితిని ఎంచుకుని నవీకరణ బటన్ నొక్కండి.")}</small>
                      </div>
                    </div>}

                    {selectedResponder?.kind === "police" && !selected.policeConfirmed && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          background: "var(--amber-100)",
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <span style={{ fontSize: 13, color: "var(--amber-700)" }}>
                          Police dispatch is unavailable: this demo has no approved official
                          integration. This record does not contact police.
                        </span>
                        <span className="status-pill">Official channel unavailable</span>
                      </div>
                    )}

                    {selectedResponder?.kind === "police" &&
                      selected.policeConfirmed &&
                      !selected.officialActionConfirmed && (
                        <div
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            background: "var(--amber-100)",
                            display: "flex",
                            flexWrap: "wrap",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <span style={{ fontSize: 13, color: "var(--amber-700)" }}>
                            Official police status cannot be verified in this demo.
                          </span>
                          <span className="status-pill">Official channel unavailable</span>
                        </div>
                      )}
                  </div>

                  <div className="two-col-grid">
                    <div className="chat-panel">
                      <div className="chat-header">
                        <h3>Two-Way Chat with Member</h3>
                      </div>
                      <div className="chat-messages">
                        {selected.chat.length === 0 ? (
                          <p style={{ margin: 0, fontSize: 13, color: "var(--slate-500)" }}>
                            No messages yet.
                          </p>
                        ) : (
                          selected.chat.map((msg) => (
                            <div
                              key={msg.id}
                              className={`chat-bubble ${
                                msg.senderRole === "operator" ? "self" : ""
                              }`}
                            >
                              <div className="chat-meta">
                                <span>{msg.from}</span>
                                <span>{formatTimeLabel(msg.at)}</span>
                              </div>
                              <div>{msg.text}</div>
                            </div>
                          ))
                        )}
                      </div>
                      {selected.status !== "resolved" ? <form className="chat-form" onSubmit={handleSendMessage}>
                        <label htmlFor="ctrl-chat-input" className="sr-only">
                          Reply to member
                        </label>
                        <input
                          id="ctrl-chat-input"
                          className="field-input"
                          type="text"
                          placeholder="Send guidance or reassurance to member…"
                          disabled={caseActionBusy}
                          value={chatText}
                          onChange={(event) => { const value = event.target.value; setChatDrafts((previous) => ({ ...previous, [selected.id]: value })); }}
                        />
                        <button
                          type="submit"
                          className="button button-primary button-small"
                          disabled={caseActionBusy || !chatText.trim()}
                        >
                          Send
                        </button>
                      </form> : <p className="case-closed-notice">{tr("Chat is closed for this resolved case.", "ముగిసిన ఈ కేసుకు చాట్ మూసివేయబడింది.")}</p>}
                    </div>

                    <div className="card panel">
                      <h3 style={{ margin: 0, fontSize: 16 }}>Case Action Timeline</h3>
                      <div className="audit-list">
                        {selected.actions.map((act) => (
                          <div key={act.id} className="audit-row">
                            <strong>{formatTimeLabel(act.at)}</strong> · {act.label}
                            <div style={{ fontSize: 12, color: "var(--slate-600)" }}>
                              {act.actor}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {tab === "directory" && (
        <div className="two-col-grid">
          <section className="card panel">
            <h2 style={{ margin: 0, fontSize: 18 }}>Support Team Directory</h2>
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 13 }}>{tr("Review each profile and its station before approving it for local assignments. RESCUE does not notify police.", "స్థానిక కేటాయింపుకు ఆమోదించే ముందు వివరాలు, స్టేషన్‌ను తనిఖీ చేయండి. RESCUE పోలీసులకు సమాచారం పంపదు.")}</p>
            {responders.length === 0 && <p style={{ margin: 0, color: "var(--slate-600)" }}>No support members added yet.</p>}
            <div style={{ display: "grid", gap: 10 }}>
              {responders.map((r) => (
                <article
                  key={r.id}
                  style={{
                    padding: 14,
                    borderRadius: 11,
                    border: "1px solid var(--border)",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div>
                    <strong style={{ color: "var(--plum-950)" }}>{r.name}</strong>
                    <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                      {r.station} · {r.phone || "Phone not set"}{r.contactEmail && ` · ${r.contactEmail}`}<br />
                      {r.operatorEmail ? `Operator · ${r.operatorEmail}` : "Edit to link a station operator"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {r.kind !== "control" ? (
                    <span className="status-pill">Official integration unavailable</span>
                  ) : !r.operatorUserId || !Object.keys(stations).includes(r.station) ? <span className="status-pill">Update profile</span> : r.verified ? (
                    <span className="verified-badge">
                      <Icon name="check" size={12} /> Locally approved
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => handleVerifyResponder(r)}
                      disabled={changingStation}
                    >
                      Approve locally
                    </button>
                  )}
                  {r.kind === "control" && <button type="button" className="button button-small" disabled={savingResponder} onClick={() => editProfile(r)}>Edit</button>}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="card panel">
            <form onSubmit={handleAddResponder} style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>{editingResponderId ? "Edit Support Member" : "Add Support Member"}</h2>
              <StationSelect id="resp-station" label={tr("Police station · ASR district", "పోలీస్ స్టేషన్ · అల్లూరి జిల్లా")}
                value={profileStation || station} onChange={setProfileStation} disabled={savingResponder || changingStation}
                help={tr("Responsible operator", "బాధ్యత వహించే ఆపరేటర్") + " · " + responsibleOperator} />
              <div className="field-group">
                <label htmlFor="resp-name">Responder full name</label>
                <input
                  id="resp-name"
                  className="field-input"
                  type="text"
                  required
                  maxLength={100}
                  placeholder="e.g. Elena Brooks"
                  value={newResponderName}
                  onChange={(event) => setNewResponderName(event.target.value)}
                />
              </div>
              <div className="field-group"><label htmlFor="resp-phone">Support phone number</label><input id="resp-phone" className="field-input" type="tel" required maxLength={30} placeholder="9876543210 or +919876543210" aria-describedby="resp-phone-help" value={responderPhone} onChange={(event) => setResponderPhone(event.target.value)} /><small id="resp-phone-help">Enter a 10-digit Indian mobile number or an international number starting with + and the country code.</small></div>
              <div className="field-group"><label htmlFor="resp-contact-email">Contact email (optional)</label><input id="resp-contact-email" className="field-input" type="email" maxLength={254} placeholder="person@gmail.com" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} aria-describedby="resp-contact-email-help" /><small id="resp-contact-email-help">Adding a profile does not create a login or send a message.</small></div>
              <button type="submit" className="button button-primary" disabled={savingResponder || changingStation}>
                <Icon name="plus" size={16} />
                {savingResponder ? "Saving…" : editingResponderId ? "Save Changes" : "Add for Local Approval"}
              </button>
              {editingResponderId && <button type="button" className="button" disabled={savingResponder} onClick={() => editProfile()}>Cancel editing</button>}
            </form>
          </section>
        </div>
      )}

      {tab === "audit" && (
        <section className="card panel">
          <div className="section-heading">
            <h2 style={{ margin: 0, fontSize: 18 }}>System Audit Log</h2>
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                setLoadingAudit(true);
                void rescueApi
                  .audit()
                  .then(setAuditEntries)
                  .catch((error: Error) => onToast(error.message))
                  .finally(() => setLoadingAudit(false));
              }}
            >
              <Icon name="refresh" size={14} />
              Refresh
            </button>
          </div>
          {loadingAudit ? (
            <p style={{ margin: 0, fontSize: 14, color: "var(--slate-600)" }}>
              Loading audit entries…
            </p>
          ) : auditEntries.length === 0 ? (
            <p style={{ margin: 0, fontSize: 14, color: "var(--slate-600)" }}>
              No audit entries recorded yet.
            </p>
          ) : (
            <div className="audit-list" style={{ maxHeight: 520 }}>
              {auditEntries.map((entry) => (
                <div key={entry.id} className="audit-row">
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong>{entry.label}</strong>
                    <span style={{ fontSize: 12, color: "var(--slate-600)" }}>
                      {formatDateTimeLabel(entry.at)}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--slate-600)" }}>
                    Actor: {entry.actor}
                    {entry.caseId ? ` · Case: ${entry.caseId}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
