import { useEffect, useMemo, useRef, useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import type { CheckIn, RescueCase } from "../types";
import { formatDateTimeLabel, type DeviceTelemetry } from "../utils/telemetry";

const PRESET_MINUTES = [15, 30, 45, 60];

export function SafeWalkPage({
  checkIns,
  telemetry,
  onRefreshCheckIns,
  onEscalatedCase,
  onToast,
}: {
  checkIns: CheckIn[];
  telemetry: DeviceTelemetry;
  onRefreshCheckIns: () => Promise<void>;
  onEscalatedCase: (createdCase: RescueCase) => void;
  onToast: (msg: string) => void;
}) {
  const [destination, setDestination] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [customMinutes, setCustomMinutes] = useState("");
  const [notes, setNotes] = useState("");
  const [locationText, setLocationText] = useState(telemetry.locationLabel);
  const [submitting, setSubmitting] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoEscalatedIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (telemetry.geoStatus === "ready" && !locationText) {
      setLocationText(telemetry.locationLabel);
    }
  }, [telemetry, locationText]);

  const activeCheckIn = useMemo(
    () => checkIns.find((item) => item.status === "active") ?? null,
    [checkIns],
  );

  useEffect(() => {
    if (!activeCheckIn) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeCheckIn]);

  const remainingSeconds = useMemo(() => {
    if (!activeCheckIn) return 0;
    const diff = Math.floor((new Date(activeCheckIn.expiresAt).getTime() - nowMs) / 1000);
    return Math.max(0, diff);
  }, [activeCheckIn, nowMs]);

  useEffect(() => {
    if (!activeCheckIn || activeCheckIn.status !== "active") return;
    if (remainingSeconds > 0) return;
    if (autoEscalatedIds.current.has(activeCheckIn.id)) return;
    autoEscalatedIds.current.add(activeCheckIn.id);

    void rescueApi
      .escalateCheckIn(activeCheckIn.id)
      .then(async ({ case: createdCase }) => {
        onToast("Safe-Walk timer expired — RESCUE Alert case created.");
        await onRefreshCheckIns();
        onEscalatedCase(createdCase);
      })
      .catch((err: Error) => {
        onToast(`Could not auto-escalate check-in: ${err.message}`);
      });
  }, [activeCheckIn, remainingSeconds, onRefreshCheckIns, onEscalatedCase, onToast]);

  async function handleStart(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedCustom = Number(customMinutes);
    const finalMinutes =
      customMinutes.trim() && Number.isFinite(parsedCustom) && parsedCustom >= 1
        ? Math.min(240, Math.round(parsedCustom))
        : durationMinutes;

    if (!destination.trim()) {
      onToast("Please enter your destination or route.");
      return;
    }

    setSubmitting(true);
    try {
      await rescueApi.createCheckIn({
        destination: destination.trim(),
        durationMinutes: finalMinutes,
        notes: notes.trim() || undefined,
        location: locationText.trim() || telemetry.locationLabel,
      });
      setDestination("");
      setNotes("");
      setCustomMinutes("");
      await onRefreshCheckIns();
      onToast(`Safe-Walk started for ${finalMinutes} minutes.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not start Safe-Walk.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleComplete(id: string) {
    setBusyAction("complete");
    try {
      await rescueApi.completeCheckIn(id);
      await onRefreshCheckIns();
      onToast("Glad you arrived safely! Safe-Walk completed.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not complete Safe-Walk.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExtend(id: string) {
    setBusyAction("extend");
    try {
      await rescueApi.extendCheckIn(id, 10);
      await onRefreshCheckIns();
      onToast("Added 10 minutes to your Safe-Walk timer.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not extend Safe-Walk.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleEscalate(id: string) {
    setBusyAction("escalate");
    autoEscalatedIds.current.add(id);
    try {
      const { case: createdCase } = await rescueApi.escalateCheckIn(id);
      await onRefreshCheckIns();
      onToast("RESCUE Alert case created from Safe-Walk.");
      onEscalatedCase(createdCase);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not escalate Safe-Walk.");
    } finally {
      setBusyAction(null);
    }
  }

  const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, "0");
  const secs = String(remainingSeconds % 60).padStart(2, "0");

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">TIMED CHECK-IN</div>
          <h1>
            Safe-Walk<span>.</span>
          </h1>
          <p>
            Share your route and expected arrival time. If the timer reaches zero, RESCUE
            automatically creates a RESCUE Alert case.
          </p>
        </div>
      </div>

      <div className="two-col-grid">
        <section className="card panel">
          {activeCheckIn ? (
            <>
              <div className="section-heading">
                <div>
                  <div className="eyebrow">ACTIVE CHECK-IN</div>
                  <h2>Walking to {activeCheckIn.destination}</h2>
                </div>
                <span className="status-pill">
                  <span className="status-dot green" /> Active
                </span>
              </div>

              <div className="safewalk-timer-display" aria-live="polite">
                <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 4 }}>
                  TIME REMAINING BEFORE RESCUE ALERT
                </div>
                <div className="safewalk-clock">
                  {mins}:{secs}
                </div>
                <div style={{ fontSize: 13, opacity: 0.85, marginTop: 6 }}>
                  Expected by {formatDateTimeLabel(activeCheckIn.expiresAt)}
                </div>
              </div>

              <div style={{ fontSize: 14, color: "var(--slate-700)", display: "grid", gap: 6 }}>
                <div>
                  <strong>Starting location:</strong> {activeCheckIn.location || "Not provided"}
                </div>
                {activeCheckIn.notes && (
                  <div>
                    <strong>Notes:</strong> {activeCheckIn.notes}
                  </div>
                )}
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                <button
                  type="button"
                  className="button button-safe full-button"
                  disabled={busyAction !== null}
                  onClick={() => handleComplete(activeCheckIn.id)}
                >
                  <Icon name="check" size={17} />
                  {busyAction === "complete" ? "Confirming…" : "I'm Safe — End Check-In"}
                </button>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <button
                    type="button"
                    className="button"
                    disabled={busyAction !== null}
                    onClick={() => handleExtend(activeCheckIn.id)}
                  >
                    <Icon name="clock" size={16} />
                    {busyAction === "extend" ? "Extending…" : "+10 min"}
                  </button>
                  <button
                    type="button"
                    className="button button-rose"
                    disabled={busyAction !== null}
                    onClick={() => handleEscalate(activeCheckIn.id)}
                  >
                    <Icon name="alert" size={16} />
                    {busyAction === "escalate" ? "Creating…" : "Create RESCUE Alert"}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <form onSubmit={handleStart} style={{ display: "grid", gap: 14 }}>
              <div>
                <div className="eyebrow">NEW SAFE-WALK</div>
                <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>Start a Timed Check-In</h2>
              </div>

              <div className="field-group">
                <label htmlFor="sw-destination">Destination or route</label>
                <input
                  id="sw-destination"
                  className="field-input"
                  type="text"
                  required
                  maxLength={140}
                  placeholder="e.g. Home via Oak Street Station"
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                />
              </div>

              <div className="field-group">
                <span className="field-label">Duration</span>
                <div className="duration-chips">
                  {PRESET_MINUTES.map((minsOption) => (
                    <button
                      key={minsOption}
                      type="button"
                      className={`duration-chip ${
                        !customMinutes && durationMinutes === minsOption ? "active" : ""
                      }`}
                      onClick={() => {
                        setDurationMinutes(minsOption);
                        setCustomMinutes("");
                      }}
                    >
                      {minsOption} min
                    </button>
                  ))}
                  <input
                    className="field-input"
                    type="number"
                    min={1}
                    max={240}
                    placeholder="Custom (min)"
                    aria-label="Custom duration in minutes"
                    style={{ width: 130 }}
                    value={customMinutes}
                    onChange={(event) => setCustomMinutes(event.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="sw-location">Current location</label>
                <input
                  id="sw-location"
                  className="field-input"
                  type="text"
                  maxLength={180}
                  placeholder="Current location or landmark"
                  value={locationText}
                  onChange={(event) => setLocationText(event.target.value)}
                />
              </div>

              <div className="field-group">
                <label htmlFor="sw-notes">Notes (companion, transport, clothing)</label>
                <textarea
                  id="sw-notes"
                  className="field-textarea"
                  maxLength={300}
                  placeholder="Optional details for responders if the timer expires…"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </div>

              <button type="submit" className="button button-primary full-button" disabled={submitting}>
                <Icon name="walk" size={17} />
                {submitting ? "Starting Safe-Walk…" : "Start Safe-Walk Timer"}
              </button>
            </form>
          )}
        </section>

        <section className="card panel">
          <div>
            <div className="eyebrow">RECENT CHECK-INS</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>Walk History</h2>
          </div>

          {checkIns.length === 0 ? (
            <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
              No Safe-Walk check-ins yet. Start a timer whenever you&apos;re traveling alone.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {checkIns.slice(0, 8).map((item) => (
                <article
                  key={item.id}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 11,
                    border: "1px solid var(--border)",
                    background: "var(--plum-50)",
                    display: "grid",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 14, color: "var(--plum-950)" }}>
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
                        ? "Arrived safe"
                        : item.status === "escalated"
                          ? "RESCUE Alert created"
                          : "Active"}
                    </span>
                  </div>
                  <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                    {item.durationMinutes} min · Started {formatDateTimeLabel(item.createdAt)}
                  </span>
                  {item.notes && (
                    <span style={{ fontSize: 13, color: "var(--slate-700)" }}>{item.notes}</span>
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
