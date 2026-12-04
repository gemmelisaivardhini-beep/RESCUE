import { useEffect, useState } from "react";
import { rescueApi } from "../api";
import { Icon, ShieldIcon } from "../components/Icons";
import type { AuthUser, ResourcesPayload, UserRole } from "../types";
import { ResourcesPage } from "./ResourcesPage";

export function LandingAuth({
  googleEnabled,
  initialNotice,
  onAuthenticated,
  onQuickExit,
}: {
  googleEnabled: boolean;
  initialNotice: string;
  onAuthenticated: (user: AuthUser) => void;
  onQuickExit: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [showPublicResources, setShowPublicResources] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("member");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialNotice);
  const [resources, setResources] = useState<ResourcesPayload | null>(null);

  useEffect(() => {
    setError(initialNotice);
  }, [initialNotice]);

  useEffect(() => {
    let cancelled = false;
    rescueApi
      .resources()
      .then((payload) => {
        if (!cancelled) setResources(payload);
      })
      .catch(() => {
        // Non-blocking preview
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (mode === "register") {
      if (!name.trim()) {
        setError("Please enter your full name.");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters.");
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === "login") {
        const res = await rescueApi.login(email.trim(), password);
        onAuthenticated(res.user);
      } else {
        const res = await rescueApi.register({
          name: name.trim(),
          email: email.trim(),
          password,
          role,
        });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="landing-shell">
      <header className="topbar">
        <button
          type="button"
          className="brand"
          onClick={() => setShowPublicResources(false)}
          aria-label="RESCUE Home"
        >
          <span className="brand-mark">
            <ShieldIcon size={22} />
          </span>
          <span className="brand-text">
            <span className="brand-name">
              RESCUE<span className="brand-period">.</span>
            </span>
            <span className="brand-sub">Women&apos;s Safety &amp; Support</span>
          </span>
        </button>

        <div className="topbar-right">
          <button
            type="button"
            className="button button-small"
            onClick={() => setShowPublicResources((prev) => !prev)}
          >
            <Icon name="phone" size={15} />
            {showPublicResources ? "Sign In / Register" : "24/7 Helplines"}
          </button>
          <button
            type="button"
            className="quick-exit-btn"
            onClick={onQuickExit}
            aria-label="Quick Exit to discreet weather page (or press Escape twice)"
          >
            <Icon name="exit" size={16} />
            <span>Quick Exit</span>
            <span className="quick-exit-kbd">Esc×2</span>
          </button>
        </div>
      </header>

      <main className="landing-main">
        {showPublicResources ? (
          <ResourcesPage
            preloaded={resources}
            onBack={() => setShowPublicResources(false)}
          />
        ) : (
          <>
            <div className="landing-grid">
              <section className="landing-hero">
                <div className="eyebrow">RESCUE · WOMEN&apos;S SAFETY &amp; SUPPORT</div>
                <h1>
                  Calm, immediate support <span>on your terms.</span>
                </h1>
                <p className="landing-lead">
                  RESCUE brings discreet RESCUE Alert cases, Safe-Walk timed check-ins, trusted circle
                  coordination, 24/7 verified helplines, and instant Quick Exit privacy together in
                  one supportive space built for women. This is a local demo; external alerts are
                  not delivered.
                </p>

                <div className="landing-cta-row">
                  <button
                    type="button"
                    className="button button-rose"
                    onClick={() => setShowPublicResources(true)}
                  >
                    <Icon name="phone" size={17} />
                    Explore 24/7 Emergency Helplines
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => setMode("register")}
                  >
                    Create Free Safety Account
                  </button>
                </div>

                <div className="feature-grid">
                  <div className="feature-tile">
                    <span className="feature-tile-icon">
                      <ShieldIcon size={18} />
                    </span>
                    <h3>RESCUE Alert Shield</h3>
                    <p>
                      Rapid-tap activation, silent mode, consent-based location sharing, and local
                      demo chat.
                    </p>
                  </div>
                  <div className="feature-tile">
                    <span className="feature-tile-icon">
                      <Icon name="walk" size={18} />
                    </span>
                    <h3>Safe-Walk Timer</h3>
                    <p>
                      Set your route and arrival time. A RESCUE Alert case is created if you
                      don&apos;t check in safely.
                    </p>
                  </div>
                  <div className="feature-tile">
                    <span className="feature-tile-icon">
                      <Icon name="users" size={18} />
                    </span>
                    <h3>Trusted Circle</h3>
                    <p>
                      Keep family and friends one tap away with priority contacts, relationships,
                      and direct call buttons.
                    </p>
                  </div>
                  <div className="feature-tile">
                    <span className="feature-tile-icon">
                      <Icon name="exit" size={18} />
                    </span>
                    <h3>Quick Exit (Esc×2)</h3>
                    <p>
                      Instantly switch screens to neutral Weather &amp; Botanical Notes whenever you
                      need privacy.
                    </p>
                  </div>
                </div>
              </section>

              <section className="auth-card" aria-labelledby="auth-heading">
                <div className="auth-tabs" role="tablist" aria-label="Account access">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "login"}
                    className={mode === "login" ? "active" : ""}
                    onClick={() => {
                      setMode("login");
                      setError("");
                    }}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "register"}
                    className={mode === "register" ? "active" : ""}
                    onClick={() => {
                      setMode("register");
                      setError("");
                    }}
                  >
                    Create Account
                  </button>
                </div>

                <div className="eyebrow">
                  {mode === "login" ? "WELCOME BACK" : "GET STARTED IN SECONDS"}
                </div>
                <h2 id="auth-heading">
                  {mode === "login" ? "Sign in to RESCUE" : "Create your RESCUE account"}
                </h2>
                <p className="auth-description">
                  {mode === "login"
                    ? "Access your safety dashboard, Safe-Walk timer, and trusted circle."
                    : "Choose personal safety access or join as a responder / control room operator."}
                </p>

                {error && (
                  <div className="auth-error" role="alert">
                    {error}
                  </div>
                )}

                {googleEnabled && (
                  <>
                    <button
                      type="button"
                      className="google-signin-button"
                      onClick={() => window.location.assign("/api/auth/google")}
                    >
                      <span className="google-letter" aria-hidden="true">
                        G
                      </span>
                      Continue with Google
                    </button>
                    <div className="auth-divider">
                      <span>or continue with email</span>
                    </div>
                  </>
                )}

                <form className="auth-form" onSubmit={handleSubmit}>
                  {mode === "register" && (
                    <>
                      <div className="field-group">
                        <span className="field-label">Account type</span>
                        <div className="role-toggle">
                          <button
                            type="button"
                            className={`role-option ${role === "member" ? "selected" : ""}`}
                            onClick={() => setRole("member")}
                            aria-pressed={role === "member"}
                          >
                            <strong>Personal Safety</strong>
                            <span>RESCUE Alert, Safe-Walk &amp; Circle</span>
                          </button>
                          <button
                            type="button"
                            className={`role-option ${role === "operator" ? "selected" : ""}`}
                            onClick={() => setRole("operator")}
                            aria-pressed={role === "operator"}
                          >
                            <strong>Responder / Control Room</strong>
                            <span>Triage &amp; dispatch support</span>
                          </button>
                        </div>
                      </div>

                      <div className="field-group">
                        <label htmlFor="auth-name">Full name</label>
                        <input
                          id="auth-name"
                          className="field-input"
                          type="text"
                          autoComplete="name"
                          required
                          maxLength={100}
                          placeholder="e.g. Maya Patel"
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                        />
                      </div>
                    </>
                  )}

                  <div className="field-group">
                    <label htmlFor="auth-email">Email address</label>
                    <input
                      id="auth-email"
                      className="field-input"
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={254}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>

                  <div className="field-group">
                    <label htmlFor="auth-password">Password</label>
                    <input
                      id="auth-password"
                      className="field-input"
                      type="password"
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      required
                      minLength={mode === "register" ? 8 : undefined}
                      maxLength={128}
                      placeholder={mode === "register" ? "At least 8 characters" : "Your password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </div>

                  <button
                    type="submit"
                    className="button button-primary full-button"
                    disabled={loading}
                    style={{ marginTop: 4 }}
                  >
                    {loading
                      ? mode === "login"
                        ? "Signing in…"
                        : "Creating account…"
                      : mode === "login"
                        ? "Sign In"
                        : "Create Account"}
                  </button>
                </form>
              </section>
            </div>

            {resources && resources.helplines.length > 0 && (
              <section className="helpline-preview-banner" aria-label="24/7 Emergency Helplines">
                <div>
                  <div className="eyebrow">IMMEDIATE HELP — NO SIGN-IN REQUIRED</div>
                  <strong style={{ fontSize: 16, color: "var(--plum-950)" }}>
                    24/7 Support Helplines
                  </strong>
                </div>
                <div className="helpline-preview-pills">
                  {resources.helplines.slice(0, 3).map((item) => (
                    <a
                      key={item.id}
                      className="helpline-chip"
                      href={`tel:${item.phone.replace(/[^\d+]/g, "")}`}
                    >
                      <Icon name="phone" size={14} />
                      <span>
                        {item.name}: {item.phone}
                      </span>
                    </a>
                  ))}
                  <button
                    type="button"
                    className="button button-small"
                    onClick={() => setShowPublicResources(true)}
                  >
                    View all helplines &amp; safety plan
                  </button>
                </div>
              </section>
            )}

            <footer className="page-footer">
              <span>RESCUE · Women&apos;s Safety &amp; Support</span>
              <span>
                In immediate life-threatening danger, please contact your local emergency number
                directly.
              </span>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
