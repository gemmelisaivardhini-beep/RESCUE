import { useState } from "react";
import { Icon } from "../components/Icons";
import { CaseProgress } from "../components/CaseProgress";
import { useLanguage } from "../language";
import type { CheckIn, RescueCase } from "../types";
import { formatDateTimeLabel } from "../utils/telemetry";

export function HistoryPage({
  cases,
  checkIns,
}: {
  cases: RescueCase[];
  checkIns: CheckIn[];
}) {
  const { tr } = useLanguage();
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(cases[0]?.id ?? null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "finished">("all");
  const query = search.trim().toLowerCase();
  const visibleCases = cases.filter((item) =>
    (status === "all" || (status === "finished" ? item.status === "resolved" : item.status !== "resolved")) &&
    [item.id, item.profileName, item.location, item.notes, item.status].some((value) => value.toLowerCase().includes(query)),
  );
  const visibleCheckIns = checkIns.filter((item) =>
    (status === "all" || (status === "finished" ? item.status !== "active" : item.status === "active")) &&
    [item.userName || "", item.destination, item.location, item.notes, item.status].some((value) => value.toLowerCase().includes(query)),
  );

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ACTIVITY &amp; TRANSCRIPTS</div>
          <h1>
            {tr("Safety History", "భద్రతా చరిత్ర")}<span>.</span>
          </h1>
          <p>{tr("Control Room access: review cases, messages and journeys.", "కంట్రోల్ రూమ్: కేసులు, సందేశాలు మరియు ప్రయాణాలను చూడండి.")}</p>
        </div>
      </div>

      <div className="card panel" style={{ marginBottom: 18, display: "flex", flexWrap: "wrap", gap: 12 }}>
        <div className="field-group" style={{ flex: "1 1 220px" }}>
          <label htmlFor="history-search">{tr("Search history", "చరిత్రలో వెతకండి")}</label>
          <input id="history-search" className="field-input" type="search" placeholder="Search case, place, or notes" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="field-group" style={{ flex: "0 1 180px" }}>
          <label htmlFor="history-status">{tr("Status", "స్థితి")}</label>
          <select id="history-status" className="field-input" value={status} onChange={(event) => setStatus(event.target.value as "all" | "active" | "finished")}>
            <option value="all">{tr("All activity", "అన్నీ")}</option>
            <option value="active">{tr("Active", "సక్రియంగా ఉన్నవి")}</option>
            <option value="finished">{tr("Finished", "పూర్తయినవి")}</option>
          </select>
        </div>
      </div>

      <div className="two-col-grid">
        <section className="card panel">
          <div>
            <div className="eyebrow">{tr("RESCUE ALERTS", "RESCUE హెచ్చరికలు")}</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>{tr("Past & Current Cases", "గత మరియు ప్రస్తుత కేసులు")} ({visibleCases.length})</h2>
          </div>

          {visibleCases.length === 0 ? (
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              No RESCUE Alert cases match your filters.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {visibleCases.map((item) => {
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
                          {item.profileName} · {item.id}
                        </strong>
                        <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                          {formatDateTimeLabel(item.createdAt)} · {item.location}
                        </div>
                        <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                          {tr("Battery", "బ్యాటరీ")}: {item.batteryPercent === null ? tr("Not reported", "అందుబాటులో లేదు") : `${item.batteryPercent}%`}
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
                        {isOpen ? tr("Hide details", "వివరాలు దాచండి") : tr("View details", "వివరాలు చూడండి")}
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
                          <div className="eyebrow" style={{ marginBottom: 6 }}>CASE PROGRESS</div>
                          <CaseProgress item={item} />
                        </div>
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
                                    <span>{formatDateTimeLabel(msg.at)}</span>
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
                                <strong>{formatDateTimeLabel(act.at)}</strong> · {act.label} (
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
              Check-In History ({visibleCheckIns.length})
            </h2>
          </div>

          {visibleCheckIns.length === 0 ? (
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              No Safe-Walk check-ins match your filters.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {visibleCheckIns.map((item) => (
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
                      {item.userName ? `${item.userName} · ` : ""}{item.destination}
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
                  {item.completedAt && <div style={{ fontSize: 12, color: "var(--slate-500)" }}>Ended: {formatDateTimeLabel(item.completedAt)}</div>}
                  {item.caseId && <div style={{ fontSize: 12, color: "var(--slate-500)" }}>Alert case: {item.caseId}</div>}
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
