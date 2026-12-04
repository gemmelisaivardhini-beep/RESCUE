import { useEffect, useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import type { AuditEntry, RescueCase, Responder } from "../types";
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
  cases,
  responders,
  selectedId,
  onSelectCase,
  onCaseUpdated,
  onRespondersUpdated,
  onToast,
}: {
  cases: RescueCase[];
  responders: Responder[];
  selectedId: string;
  onSelectCase: (id: string) => void;
  onCaseUpdated: (updated: RescueCase) => void;
  onRespondersUpdated: (items: Responder[]) => void;
  onToast: (msg: string) => void;
}) {
  const [tab, setTab] = useState<"cases" | "directory" | "audit">("cases");
  const [newResponderName, setNewResponderName] = useState("");
  const [chatText, setChatText] = useState("");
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

  const selected = orderedCases.find((item) => item.id === selectedId) ?? orderedCases[0];
  const selectedResponder = responders.find((item) => item.id === selected?.responderId);
  const acknowledgement = selected?.actions.find(
    (action) => action.label === "Control Team acknowledged the alert",
  );
  const verifiedResponders = responders.filter(
    (item) => item.verified && item.kind === "control",
  );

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
  }, [tab, onToast]);

  async function runCaseAction(promise: Promise<RescueCase>, successMsg?: string) {
    try {
      const updated = await promise;
      onCaseUpdated(updated);
      if (successMsg) onToast(successMsg);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Action failed.");
    }
  }

  async function handleAddResponder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newResponderName.trim()) return;
    try {
      const created = await rescueApi.addResponder(newResponderName.trim());
      onRespondersUpdated([...responders, created]);
      setNewResponderName("");
      onToast(`Added ${created.name} (pending verification).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not add responder.");
    }
  }

  async function handleVerifyResponder(responder: Responder) {
    try {
      const verified = await rescueApi.verifyResponder(responder.id);
      onRespondersUpdated(responders.map((r) => (r.id === verified.id ? verified : r)));
      onToast(`${verified.name} verified for dispatch.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not verify responder.");
    }
  }

  async function handleSendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !chatText.trim()) return;
    const message = chatText.trim();
    await runCaseAction(rescueApi.sendMessage(selected.id, message));
    setChatText("");
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">OPERATOR CONSOLE</div>
          <h1>
            RESCUE Control Room<span>.</span>
          </h1>
          <p>
            Triage local demo alerts, coordinate support, and communicate with members. No external
            notifications or official emergency-service integration is configured.
          </p>
        </div>
        <div className="duration-chips" role="tablist" aria-label="Control Room sections">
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
          {orderedCases.length === 0 ? (
            <div className="card panel">
              <strong>No active or recorded RESCUE Alert cases.</strong>
              <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
                New RESCUE Alerts and escalated Safe-Walk timers appear here via 5-second local
                polling.
              </p>
            </div>
          ) : (
            <div className="control-grid">
              <aside className="card panel">
                <div className="section-heading">
                  <div>
                    <div className="eyebrow">LIVE QUEUE</div>
                    <h2 style={{ fontSize: 18 }}>Alert Queue</h2>
                  </div>
                  <span className="status-pill">
                    <span className="status-dot green" /> Updates every 5s
                  </span>
                </div>
                <div className="queue-list">
                  {orderedCases.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`queue-item ${selected?.id === item.id ? "selected" : ""}`}
                      onClick={() => onSelectCase(item.id)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>{item.profileName}</strong>
                        <span className={`severity-badge ${item.danger.toLowerCase()}`}>
                          {item.danger}
                        </span>
                      </div>
                      <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                        {item.id} · {item.status}
                      </span>
                      <span style={{ fontSize: 12, color: "var(--slate-500)" }}>
                        Waiting{" "}
                        {Math.max(
                          0,
                          Math.floor((Date.now() - new Date(item.createdAt).getTime()) / 60_000),
                        )}{" "}
                        min · {formatTimeLabel(item.createdAt)} · {item.location}
                      </span>
                    </button>
                  ))}
                </div>
              </aside>

              {selected && (
                <section style={{ display: "grid", gap: 16 }}>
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
                        <strong>{selectedResponder?.name ?? "Not assigned"}</strong>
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
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={selected.status !== "received"}
                        onClick={() =>
                          runCaseAction(
                            rescueApi.acknowledge(selected.id),
                            "Alert acknowledged.",
                          )
                        }
                      >
                        Acknowledge Alert
                      </button>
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
                          onClick={() =>
                            runCaseAction(rescueApi.closeCase(selected.id), "Case resolved.")
                          }
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                    <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 12 }}>
                      Police and emergency-service escalation is unavailable until an approved
                      official integration is configured.
                    </p>

                    <div className="two-col-grid">
                      <div className="field-group">
                        <label htmlFor="ctrl-assign">Assign verified responder</label>
                        <select
                          id="ctrl-assign"
                          className="field-select"
                          disabled={selected.status === "resolved"}
                          value={selected.responderId ?? ""}
                          onChange={(event) => {
                            if (event.target.value) {
                              void runCaseAction(
                                rescueApi.assign(selected.id, event.target.value),
                                "Responder assigned.",
                              );
                            }
                          }}
                        >
                          <option value="">Select verified responder…</option>
                          {verifiedResponders.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} · {r.role}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="field-group">
                        <label htmlFor="ctrl-status">Responder status</label>
                        <select
                          id="ctrl-status"
                          className="field-select"
                          disabled={
                            selected.status === "resolved" ||
                            !selected.responderId ||
                            selectedResponder?.kind !== "control"
                          }
                          value={selected.responderAction}
                          onChange={(event) =>
                            void runCaseAction(
                              rescueApi.setResponderStatus(selected.id, event.target.value),
                              `Status updated to ${event.target.value}.`,
                            )
                          }
                        >
                          {RESPONDER_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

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
                      <form className="chat-form" onSubmit={handleSendMessage}>
                        <label htmlFor="ctrl-chat-input" className="sr-only">
                          Reply to member
                        </label>
                        <input
                          id="ctrl-chat-input"
                          className="field-input"
                          type="text"
                          placeholder="Send guidance or reassurance to member…"
                          disabled={selected.status === "resolved"}
                          value={chatText}
                          onChange={(event) => setChatText(event.target.value)}
                        />
                        <button
                          type="submit"
                          className="button button-primary button-small"
                          disabled={selected.status === "resolved" || !chatText.trim()}
                        >
                          Send
                        </button>
                      </form>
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
            <h2 style={{ margin: 0, fontSize: 18 }}>Responder Directory</h2>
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
                      {r.role} · {r.station} ({r.officialId})
                    </div>
                  </div>
                  {r.kind !== "control" ? (
                    <span className="status-pill">Official integration unavailable</span>
                  ) : r.verified ? (
                    <span className="verified-badge">
                      <Icon name="check" size={12} /> Verified
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => handleVerifyResponder(r)}
                    >
                      Verify Responder
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>

          <section className="card panel">
            <form onSubmit={handleAddResponder} style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>Register New Responder</h2>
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
              <button type="submit" className="button button-primary">
                <Icon name="plus" size={16} />
                Add Responder for Verification
              </button>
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
