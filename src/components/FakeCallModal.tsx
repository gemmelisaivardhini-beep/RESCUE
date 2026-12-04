import { useEffect, useState } from "react";
import { Icon } from "./Icons";

export function FakeCallModal({
  callerName = "Mom",
  callerLabel = "Mobile",
  onClose,
}: {
  callerName?: string;
  callerLabel?: string;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<"ringing" | "connected">("ringing");
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (phase !== "ringing") return;
    if ("vibrate" in navigator) {
      navigator.vibrate([240, 180, 240]);
    }
    const pulse = window.setInterval(() => {
      if ("vibrate" in navigator) {
        navigator.vibrate([240, 180, 240]);
      }
    }, 2400);
    return () => {
      window.clearInterval(pulse);
      if ("vibrate" in navigator) navigator.vibrate(0);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "connected") return;
    const timer = window.setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const mins = String(Math.floor(seconds / 60)).padStart(2, "0");
  const secs = String(seconds % 60).padStart(2, "0");

  return (
    <div className="modal-backdrop fake-call-backdrop" role="presentation">
      <section
        className="fake-call-screen"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fake-call-caller"
      >
        <div className="fake-call-top">
          <span className="fake-call-badge">
            {phase === "ringing" ? "Incoming call" : `${mins}:${secs}`}
          </span>
          <div className={`fake-call-avatar ${phase === "ringing" ? "ringing" : ""}`}>
            <span>{callerName[0]?.toUpperCase() ?? "M"}</span>
          </div>
          <h2 id="fake-call-caller">{callerName}</h2>
          <p>{callerLabel}</p>
        </div>

        {phase === "connected" ? (
          <div className="fake-call-connected">
            <div className="fake-call-pad">
              <button
                type="button"
                className={`fake-call-tool ${muted ? "active" : ""}`}
                onClick={() => setMuted((prev) => !prev)}
                aria-pressed={muted}
              >
                <span>{muted ? "Muted" : "Mute"}</span>
              </button>
              <button
                type="button"
                className={`fake-call-tool ${speaker ? "active" : ""}`}
                onClick={() => setSpeaker((prev) => !prev)}
                aria-pressed={speaker}
              >
                <span>{speaker ? "Speaker On" : "Speaker"}</span>
              </button>
              <button type="button" className="fake-call-tool" onClick={onClose}>
                <span>Hide</span>
              </button>
            </div>
            <div className="fake-call-actions single">
              <button
                type="button"
                className="fake-call-btn decline"
                onClick={onClose}
                aria-label="End call"
              >
                <Icon name="phone" size={22} />
                <span>End Call</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="fake-call-actions">
            <button
              type="button"
              className="fake-call-btn decline"
              onClick={onClose}
              aria-label="Decline call"
            >
              <Icon name="phone" size={22} />
              <span>Decline</span>
            </button>
            <button
              type="button"
              className="fake-call-btn accept"
              onClick={() => setPhase("connected")}
              aria-label="Accept call"
            >
              <Icon name="phoneCall" size={22} />
              <span>Accept</span>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
