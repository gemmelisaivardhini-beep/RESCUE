import { useState } from "react";
import { Icon } from "../components/Icons";
import type { CheckIn, RescueCase } from "../types";
import { formatDateTimeLabel, formatTimeLabel } from "../utils/telemetry";

export function HistoryPage({
  cases,
  checkIns,
}: {
  cases: RescueCase[];
  checkIns: CheckIn[];
}) {
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(cases[0]?.id ?? null);

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ACTIVITY &amp; TRANSCRIPTS</div>
          <h1>
            Safety History<span>.</span>
          </h1>
          <p>Review your past RESCUE Alert cases, message transcripts, and Safe-Walk check-ins.</p>
        </div>
      </div>

      <div className="two-col-grid">
        <section className="card panel">
          <div>
            <div className="eyebrow">RESCUE ALERTS</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>Past &amp; Current Cases ({cases.length})</h2>
          </div>

          {cases.length === 0 ? (
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              No RESCUE Alert cases recorded on your account.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {cases.map((item) => {
                const isOpen = expandedCaseId === item.id;
                return (
                  <article
                    key={item.id}
                    style={{
                      padding: 15,
                      borderRadius: 12,
                      border: "1px solid var(--border)",
                      background: isOpen ? "var(--plum-50)" : "#fff",
                      display: "grid",
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <div>
                        <strong style={{ color: "var(--plum-950)", fontSize: 15 }}>
                          {item.id}
                        </strong>
                        <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                          {formatDateTimeLabel(item.createdAt)} · {item.location}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className={`severity-badge ${item.danger.toLowerCase()}`}>
                          {item.danger}
                        </span>
                        <span className="status-pill">
                          <span
                            className={`status-dot ${
                              item.status === "resolved" ? "green" : "rose"
                            }`}
                          />
                          {item.status.replace("-", " ")}
                        </span>
                      </div>
                    </div>

                    {item.notes && (
                      <div style={{ fontSize: 13, color: "var(--slate-700)" }}>
                        <strong>Notes:</strong> {item.notes}
                      </div>
                    )}

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--slate-500)" }}>
                        {item.chat.length} message(s) · {item.actions.length} timeline event(s)
                      </span>
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => setExpandedCaseId(isOpen ? null : item.id)}
                        aria-expanded={isOpen}
                      >
                        {isOpen ? "Hide transcript" : "View transcript"}
                      </button>
                    </div>

                    {isOpen && (
                      <div
                        style={{
                          borderTop: "1px solid var(--border)",
                          paddingTop: 10,
                          display: "grid",
                          gap: 10,
                        }}
                      >
                        <div>
                          <div className="eyebrow" style={{ marginBottom: 6 }}>
                            MESSAGE TRANSCRIPT
                          </div>
                          {item.chat.length === 0 ? (
                            <p style={{ margin: 0, fontSize: 13, color: "var(--slate-500)" }}>
                              No messages in this case.
                            </p>
                          ) : (
                            <div style={{ display: "grid", gap: 6 }}>
                              {item.chat.map((msg) => (
                                <div key={msg.id} className="chat-bubble">
                                  <div className="chat-meta">
                                    <span>{msg.from}</span>
                                    <span>{formatTimeLabel(msg.at)}</span>
                                  </div>
                                  <div>{msg.text}</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <div className="eyebrow" style={{ marginBottom: 6 }}>
                            TIMELINE
                          </div>
                          <div style={{ display: "grid", gap: 6 }}>
                            {item.actions.map((act) => (
                              <div key={act.id} style={{ fontSize: 13, color: "var(--slate-700)" }}>
                                <strong>{formatTimeLabel(act.at)}</strong> · {act.label} (
                                {act.actor})
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="card panel">
          <div>
            <div className="eyebrow">SAFE-WALK LOG</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>
              Check-In History ({checkIns.length})
            </h2>
          </div>

          {checkIns.length === 0 ? (
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              No Safe-Walk check-ins yet.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {checkIns.map((item) => (
                <article
                  key={item.id}
                  style={{
                    padding: 14,
                    borderRadius: 11,
                    border: "1px solid var(--border)",
                    background: "#fff",
                    display: "grid",
                    gap: 5,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 14, color: "var(--plum-950)" }}>
                      <Icon name="walk" size={14} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                      {item.destination}
                    </strong>
                    <span className="status-pill">
                      <span
                        className={`status-dot ${
                          item.status === "safe"
                            ? "green"
                            : item.status === "escalated"
                              ? "rose"
                              : "amber"
                        }`}
                      />
                      {item.status === "safe"
                        ? "Completed safely"
                        : item.status === "escalated"
                          ? "RESCUE Alert created"
                          : "Active"}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                    Duration: {item.durationMinutes} min · {formatDateTimeLabel(item.createdAt)}
                  </div>
                  {item.location && (
                    <div style={{ fontSize: 12, color: "var(--slate-500)" }}>
                      Location: {item.location}
                    </div>
                  )}
                  {item.notes && (
                    <div style={{ fontSize: 13, color: "var(--slate-700)" }}>{item.notes}</div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
