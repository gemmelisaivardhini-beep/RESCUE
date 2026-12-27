import { useEffect, useState } from "react";
import { rescueApi } from "../api";
import { Icon, ShieldIcon } from "../components/Icons";
import { signInWithGoogle } from "../firebase";
import type { AuthUser, ResourcesPayload } from "../types";
import { ResourcesPage } from "./ResourcesPage";
import { LanguageSelector, useLanguage } from "../language";
import { consumeLandingView, rememberLandingView, type MemberLandingView } from "../utils/landingIntent";

export function LandingAuth({
  firebaseEnabled,
  initialNotice,
  onAuthenticated,
}: {
  firebaseEnabled: boolean;
  initialNotice: string;
  onAuthenticated: (user: AuthUser, requestedView?: MemberLandingView) => void;
}) {
  const { tr } = useLanguage();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [showPublicResources, setShowPublicResources] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialNotice);
  const [resources, setResources] = useState<ResourcesPayload | null>(null);
  const [requestedView, setRequestedView] = useState<MemberLandingView>();
  const [featureNotice, setFeatureNotice] = useState("");

  function togglePublicResources(show: boolean) {
    setShowPublicResources(show);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showAccountForm(nextMode: "login" | "register") {
    setMode(nextMode);
    setError("");
    document.getElementById("auth-heading")?.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById("auth-heading")?.focus({ preventScroll: true });
  }

  function openMemberFeature(view: MemberLandingView, name: string) {
    setRequestedView(view);
    rememberLandingView(view);
    setFeatureNotice(tr(`Sign in or create an account to open ${name}.`, `${name} తెరవడానికి సైన్ ఇన్ చేయండి లేదా ఖాతా సృష్టించండి.`));
    showAccountForm("login");
  }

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
        const res = await rescueApi.login(email.trim(), password, "member");
        onAuthenticated(res.user, requestedView);
      } else {
        const res = await rescueApi.register({
          name: name.trim(),
          email: email.trim(),
          password,
        });
        onAuthenticated(res.user, requestedView);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError("");
    setLoading(true);
    try {
      const idToken = await signInWithGoogle();
      const result = await rescueApi.firebaseLogin(idToken);
      onAuthenticated(result.user, requestedView);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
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
          onClick={() => togglePublicResources(false)}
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
          <LanguageSelector />
          <a className="button button-small" href="/control-room" onClick={() => { consumeLandingView(); }}>
            <Icon name="control" size={15} />
            {tr("Control Room sign in", "కంట్రోల్ రూమ్ సైన్ ఇన్")}
          </a>
          <button
            type="button"
            className="button button-small"
            onClick={() => togglePublicResources(!showPublicResources)}
          >
            <Icon name="phone" size={15} />
            {showPublicResources ? tr("Sign in / Register", "సైన్ ఇన్ / నమోదు") : tr("Helplines", "సహాయ నంబర్లు")}
          </button>
        </div>
      </header>

      <main className="landing-main">
        {showPublicResources ? (
          <ResourcesPage
            preloaded={resources}
            onBack={() => togglePublicResources(false)}
          />
        ) : (
          <>
            <div className="landing-grid">
              <section className="landing-hero">
                <div className="eyebrow">RESCUE · WOMEN&apos;S SAFETY &amp; SUPPORT</div>
                <h1>
                  {tr("Your safety,", "మీ భద్రత,")} <span>{tr("within reach.", "మీ చేతుల్లో.")}</span>
                </h1>
                <p className="landing-lead">
                  {tr("Create a local safety alert, share your journey and check in along the way. External alerts and automatic calls require configuration.", "స్థానిక భద్రతా హెచ్చరికను సృష్టించండి మరియు ప్రయాణంలో చెక్ ఇన్ చేయండి. బాహ్య హెచ్చరికలు మరియు ఆటోమేటిక్ కాల్స్‌కు కాన్ఫిగరేషన్ అవసరం.")}
                </p>

                <div className="landing-cta-row">
                  <button
                    type="button"
                    className="button button-rose"
                    onClick={() => togglePublicResources(true)}
                  >
                    <Icon name="phone" size={17} />
                    {tr("View helplines", "సహాయ నంబర్లు చూడండి")}
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => showAccountForm("register")}
                  >
                    {tr("Create an account", "ఖాతా సృష్టించండి")}
                  </button>
                </div>

                <div className="feature-grid">
                  <button type="button" className="feature-tile" onClick={() => openMemberFeature("dashboard", tr("RESCUE Alert", "RESCUE హెచ్చరిక"))}>
                    <span className="feature-tile-icon">
                      <ShieldIcon size={18} />
                    </span>
                    <strong className="feature-tile-title">{tr("RESCUE Alert", "RESCUE హెచ్చరిక")}</strong>
                    <span className="feature-tile-description">
                      {tr("Create an alert with a few taps and share your location with consent.", "కొన్ని ట్యాప్‌లతో హెచ్చరికను సృష్టించండి మరియు అనుమతితో మీ స్థలాన్ని పంచుకోండి.")}
                    </span>
                  </button>
                  <button type="button" className="feature-tile" onClick={() => openMemberFeature("safewalk", tr("Safe Journey", "సురక్షిత ప్రయాణం"))}>
                    <span className="feature-tile-icon">
                      <Icon name="walk" size={18} />
                    </span>
                    <strong className="feature-tile-title">{tr("Safe Journey", "సురక్షిత ప్రయాణం")}</strong>
                    <span className="feature-tile-description">
                      {tr("Set your route and check in during your journey.", "మీ మార్గాన్ని సెట్ చేసి ప్రయాణంలో చెక్ ఇన్ చేయండి.")}
                    </span>
                  </button>
                  <button type="button" className="feature-tile" onClick={() => openMemberFeature("contacts", tr("Trusted Contacts", "విశ్వసనీయ పరిచయాలు"))}>
                    <span className="feature-tile-icon">
                      <Icon name="users" size={18} />
                    </span>
                    <strong className="feature-tile-title">{tr("Trusted Contacts", "విశ్వసనీయ పరిచయాలు")}</strong>
                    <span className="feature-tile-description">
                      {tr("Keep trusted people and their contact details together.", "విశ్వసనీయ వ్యక్తులు మరియు వారి ఫోన్ వివరాలను ఒకేచోట ఉంచండి.")}
                    </span>
                  </button>
                  <a className="feature-tile" href="/control-room" onClick={() => { consumeLandingView(); }}>
                    <span className="feature-tile-icon">
                      <Icon name="chat" size={18} />
                    </span>
                    <strong className="feature-tile-title">{tr("Control Room", "కంట్రోల్ రూమ్")}</strong>
                    <span className="feature-tile-description">
                      {tr("Review alerts and communicate with the local support team.", "హెచ్చరికలను చూడండి మరియు స్థానిక సహాయ బృందంతో మాట్లాడండి.")}
                    </span>
                  </a>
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
                    {tr("Sign In", "సైన్ ఇన్")}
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
                    {tr("Create Account", "ఖాతా సృష్టించండి")}
                  </button>
                </div>

                <div className="eyebrow">
                  {mode === "login" ? tr("WELCOME BACK", "తిరిగి స్వాగతం") : tr("GET STARTED", "ప్రారంభించండి")}
                </div>
                <h2 id="auth-heading" tabIndex={-1}>
                  {mode === "login" ? tr("User sign in", "యూజర్ సైన్ ఇన్") : tr("Create your RESCUE account", "RESCUE ఖాతా సృష్టించండి")}
                </h2>
                <p className="auth-description">
                  {mode === "login"
                    ? tr("Use your user account to access your safety dashboard and journey check-ins. Control Room operators must use the separate Control Room sign-in.", "మీ భద్రతా డాష్‌బోర్డ్ మరియు ప్రయాణ చెక్ ఇన్‌ల కోసం యూజర్ ఖాతాను ఉపయోగించండి. ఆపరేటర్లు ప్రత్యేక కంట్రోల్ రూమ్ సైన్ ఇన్‌ను ఉపయోగించాలి.")
                    : tr("Create a personal safety account. Operator accounts are provisioned separately.", "వ్యక్తిగత భద్రతా ఖాతాను సృష్టించండి. ఆపరేటర్ ఖాతాలు విడిగా అందించబడతాయి.")}
                </p>

                {featureNotice && <p className="auth-feature-notice" role="status">{featureNotice}</p>}

                {error && (
                  <div className="auth-error" role="alert">
                    {error}
                  </div>
                )}

                {(
                  <>
                    <button
                      type="button"
                      className="google-signin-button"
                      disabled={!firebaseEnabled || loading}
                      onClick={() => void handleGoogleSignIn()}
                    >
                      <span className="google-letter" aria-hidden="true">
                        G
                      </span>
                      {tr("Continue with Google", "Google తో కొనసాగించండి")}
                    </button>
                    {!firebaseEnabled && <small>{tr("Firebase Google sign-in is not configured yet. Ask the administrator to finish setup.", "Firebase Google సైన్ ఇన్ ఇంకా కాన్ఫిగర్ చేయలేదు. సెటప్ పూర్తి చేయడానికి నిర్వాహకుడిని అడగండి.")}</small>}
                    <div className="auth-divider">
                      <span>or continue with email</span>
                    </div>
                  </>
                )}

                <form className="auth-form" onSubmit={handleSubmit}>
                  {mode === "register" && (
                    <>
                      <div className="field-group">
                        <label htmlFor="auth-name">{tr("Full name", "పూర్తి పేరు")}</label>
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
                    <label htmlFor="auth-email">{tr("Email address", "ఇమెయిల్ చిరునామా")}</label>
                    <input
                      id="auth-email"
                      className="field-input"
                      type="email"
                      autoComplete="section-rescue-user username"
                      required
                      maxLength={254}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>

                  <div className="field-group">
                    <label htmlFor="auth-password">{tr("Password", "పాస్‌వర్డ్")}</label>
                    <input
                      id="auth-password"
                      className="field-input"
                      type="password"
                      autoComplete={mode === "login" ? "section-rescue-user current-password" : "section-rescue-user new-password"}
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
                        ? tr("Sign In", "సైన్ ఇన్")
                        : tr("Create Account", "ఖాతా సృష్టించండి")}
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
                    onClick={() => togglePublicResources(true)}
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
