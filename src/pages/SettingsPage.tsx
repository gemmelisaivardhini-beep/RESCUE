import { useEffect, useState } from "react";
import { rescueApi } from "../api";
import { Icon, ShieldIcon } from "../components/Icons";
import type {
  NotifyChannels,
  PrivacyConsents,
  ProfileDangerLevel,
  TapPattern,
  UserProfile,
} from "../types";

export function SettingsPage({
  profile,
  onProfileSaved,
  onToast,
}: {
  profile: UserProfile | null;
  onProfileSaved: (updated: UserProfile) => void;
  onToast: (msg: string) => void;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [safeWord, setSafeWord] = useState(profile?.safeWord ?? "");
  const [tapPattern, setTapPattern] = useState<TapPattern>(profile?.tapPattern ?? "3_taps");
  const [silentAlert, setSilentAlert] = useState(profile?.silentAlert ?? true);
  const [defaultDangerLevel, setDefaultDangerLevel] = useState<ProfileDangerLevel>(
    profile?.defaultDangerLevel ?? "high",
  );
  const [notifyChannels, setNotifyChannels] = useState<NotifyChannels>(
    profile?.notifyChannels ?? { push: true, sms: true, whatsapp: false },
  );
  const [consents, setConsents] = useState<PrivacyConsents>(
    profile?.consents ?? { shareLocation: false, captureAudio: false, capturePhoto: false },
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setName(profile.name);
    setPhone(profile.phone);
    setSafeWord(profile.safeWord);
    setTapPattern(profile.tapPattern);
    setSilentAlert(profile.silentAlert);
    setDefaultDangerLevel(profile.defaultDangerLevel);
    setNotifyChannels(profile.notifyChannels);
    setConsents(profile.consents);
  }, [profile]);

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      onToast("Name cannot be empty.");
      return;
    }
    setSaving(true);
    try {
      const updated = await rescueApi.updateProfile({
        name: name.trim(),
        phone: phone.trim(),
        safeWord: safeWord.trim(),
        tapPattern,
        silentAlert,
        defaultDangerLevel,
        notifyChannels,
        consents,
      });
      onProfileSaved(updated);
      onToast("Safety profile and preferences saved.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PERSONALIZE YOUR PROTECTION</div>
          <h1>
            Profile &amp; Settings<span>.</span>
          </h1>
          <p>
            Configure your personal details, RESCUE Alert trigger, delivery preferences, and privacy
            consents.
          </p>
        </div>
      </div>

      <form onSubmit={handleSave} className="two-col-grid">
        <div style={{ display: "grid", gap: 16 }}>
          <section className="card panel">
            <div className="card-topline">
              <span className="card-icon">
                <Icon name="users" size={18} />
              </span>
              <h2 style={{ margin: 0, fontSize: 18 }}>Personal Identity &amp; Safe Word</h2>
            </div>

            <div className="field-group">
              <label htmlFor="prof-name">Full name</label>
              <input
                id="prof-name"
                className="field-input"
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="prof-phone">Mobile phone number</label>
              <input
                id="prof-phone"
                className="field-input"
                type="tel"
                maxLength={32}
                placeholder="+1 555 019 4200"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="prof-safeword">Personal safe word (shared only with responders)</label>
              <input
                id="prof-safeword"
                className="field-input"
                type="text"
                maxLength={60}
                placeholder="e.g. Jasmine tea"
                value={safeWord}
                onChange={(event) => setSafeWord(event.target.value)}
              />
            </div>
          </section>

          <section className="card panel">
            <div className="card-topline">
              <span className="card-icon rose">
                <ShieldIcon size={18} />
              </span>
              <h2 style={{ margin: 0, fontSize: 18 }}>RESCUE Alert Activation &amp; Priority</h2>
            </div>

            <div className="field-group">
              <span className="field-label">Panic Shield tap pattern</span>
              <div className="choice-row">
                <button
                  type="button"
                  className={`choice-card ${tapPattern === "3_taps" ? "selected" : ""}`}
                  onClick={() => setTapPattern("3_taps")}
                  aria-pressed={tapPattern === "3_taps"}
                >
                  <strong>3 rapid taps · Default</strong>
                  <span style={{ fontSize: 13, color: "var(--slate-600)" }}>Within 3 seconds</span>
                </button>
                <button
                  type="button"
                  className={`choice-card ${tapPattern === "5_taps" ? "selected" : ""}`}
                  onClick={() => setTapPattern("5_taps")}
                  aria-pressed={tapPattern === "5_taps"}
                >
                  <strong>5 rapid taps</strong>
                  <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                    Within 5 seconds · high-security trigger
                  </span>
                </button>
              </div>
            </div>

            <div className="silent-row">
              <div>
                <strong>Silent Alert default</strong>
                <span>Create the local case discreetly; no loud sound or external delivery</span>
              </div>
              <button
                type="button"
                className={`switch ${silentAlert ? "on" : ""}`}
                role="switch"
                aria-checked={silentAlert}
                aria-label="Toggle Silent Alert default"
                onClick={() => setSilentAlert((prev) => !prev)}
              >
                <span />
              </button>
            </div>

            <div className="field-group">
              <label htmlFor="prof-danger">Default RESCUE Alert danger level</label>
              <select
                id="prof-danger"
                className="field-select"
                value={defaultDangerLevel}
                onChange={(event) =>
                  setDefaultDangerLevel(event.target.value as ProfileDangerLevel)
                }
              >
                <option value="high">High — Urgent support needed</option>
                <option value="critical">Critical — Immediate support requested</option>
              </select>
            </div>
          </section>
        </div>

        <div style={{ display: "grid", gap: 16 }}>
          <section className="card panel">
            <div className="card-topline">
              <span className="card-icon">
                <Icon name="chat" size={18} />
              </span>
              <h2 style={{ margin: 0, fontSize: 18 }}>Notification Channels</h2>
            </div>

            {(
              [
                { key: "push", title: "Push notification preference", detail: "Saved only; push delivery is not configured in this demo" },
                { key: "sms", title: "SMS preference", detail: "Saved only; SMS delivery is not configured in this demo" },
                { key: "whatsapp", title: "WhatsApp preference", detail: "Saved only; WhatsApp delivery is not configured in this demo" },
              ] as const
            ).map((ch) => (
              <label className="consent-row" key={ch.key}>
                <span>
                  <strong style={{ display: "block", fontSize: 14 }}>{ch.title}</strong>
                  <span style={{ fontSize: 13, color: "var(--slate-600)" }}>{ch.detail}</span>
                </span>
                <input
                  type="checkbox"
                  checked={notifyChannels[ch.key]}
                  onChange={() =>
                    setNotifyChannels((prev) => ({ ...prev, [ch.key]: !prev[ch.key] }))
                  }
                />
              </label>
            ))}
          </section>

          <section className="card panel">
            <div className="card-topline">
              <span className="card-icon safe">
                <Icon name="lock" size={18} />
              </span>
              <h2 style={{ margin: 0, fontSize: 18 }}>Privacy &amp; Consent</h2>
            </div>

            <label className="consent-row">
              <span>
                <strong style={{ display: "block", fontSize: 14 }}>
                  Share live location during active cases
                </strong>
                <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                  Requires browser permission; shares only with this local demo and stops when the
                  alert ends or you turn consent off.
                </span>
              </span>
              <input
                type="checkbox"
                checked={consents.shareLocation}
                onChange={(event) =>
                  setConsents((prev) => ({ ...prev, shareLocation: event.target.checked }))
                }
              />
            </label>

            <label className="consent-row">
              <span>
                <strong style={{ display: "block", fontSize: 14 }}>
                  Audio recording consent preference
                </strong>
                <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                  Stored as a preference only; audio recording is not available in this demo.
                </span>
              </span>
              <input
                type="checkbox"
                checked={consents.captureAudio}
                onChange={(event) =>
                  setConsents((prev) => ({ ...prev, captureAudio: event.target.checked }))
                }
              />
            </label>

            <label className="consent-row">
              <span>
                <strong style={{ display: "block", fontSize: 14 }}>
                  Photo/video evidence consent preference
                </strong>
                <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                  Stays off unless you explicitly opt in; evidence capture is not available in this demo.
                </span>
              </span>
              <input
                type="checkbox"
                checked={consents.capturePhoto}
                onChange={(event) =>
                  setConsents((prev) => ({ ...prev, capturePhoto: event.target.checked }))
                }
              />
            </label>

            <button type="submit" className="button button-primary full-button" disabled={saving}>
              <Icon name="check" size={16} />
              {saving ? "Saving preferences…" : "Save Profile & Preferences"}
            </button>

            <p style={{ margin: 0, fontSize: 12, color: "var(--slate-500)" }}>
              Safety note: this local demo does not send push, SMS, or WhatsApp messages and has no
              official emergency-service integration. It never indicates police have been contacted
              without verified official confirmation. If you are in immediate physical danger,
              call local emergency services directly.
            </p>
          </section>
        </div>
      </form>
    </div>
  );
}
