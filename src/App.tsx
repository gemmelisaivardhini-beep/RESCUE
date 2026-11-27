import { useEffect, useMemo, useRef, useState } from "react";
import { rescueApi, type DangerLevel, type Responder, type RescueCase } from "./api";

type View = "dashboard" | "control" | "settings";
type AuthState =
  | { status: "checking" }
  | { status: "unauthenticated" }
  | { status: "authenticated"; email: string };
const demoTrustedContacts = [
  { id: "maya", name: "Maya Chen", relationship: "Sister", phone: "+91 XXXXX 4821" },
  { id: "jordan", name: "Jordan Patel", relationship: "Friend", phone: "+91 XXXXX 0916" },
];

const stages = [
  "RESCUE Alert Sent",
  "Control Team Notified",
  "Control Team Acknowledged",
  "Support Member Assigned",
  "Police/Emergency Service Contacted",
  "Case In Progress",
  "Case Resolved",
];
const timeLabel = (value: string) =>
  new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function ShieldIcon({ size = 25 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 3 19 6v5.1c0 4.5-2.9 7.7-7 9.9-4.1-2.2-7-5.4-7-9.9V6l7-3Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="m9.3 12.1 1.8 1.8 3.8-4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Icon({
  name,
  size = 19,
}: {
  name: "home" | "settings" | "control" | "pin" | "clock" | "check" | "chat";
  size?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  const paths = {
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.7-1.4-2.4L7.3 15a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1-.1 2Z" /></>,
    control: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M8 8h8M8 12h5M8 16h8" /></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8 11h.01M12 11h.01M16 11h.01" /></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function App() {
  const [authState, setAuthState] = useState<AuthState>({ status: "checking" });
  const [authNotice, setAuthNotice] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [view, setView] = useState<View>("dashboard");
  const [triggerCount, setTriggerCount] = useState<3 | 5>(3);
  const [silent, setSilent] = useState(true);
  const [danger, setDanger] = useState<DangerLevel>("Elevated");
  const [selectedContactIds, setSelectedContactIds] = useState(["maya", "jordan"]);
  const [notificationChannels, setNotificationChannels] = useState({ push: true, sms: true, whatsapp: false });
  const [tapCount, setTapCount] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cases, setCases] = useState<RescueCase[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [responders, setResponders] = useState<Responder[]>([]);
  const [backendReady, setBackendReady] = useState(false);
  const [chatText, setChatText] = useState("");
  const [toast, setToast] = useState("");
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [evidenceConsent, setEvidenceConsent] = useState(false);
  const [locationConsent, setLocationConsent] = useState(true);
  const [newResponderName, setNewResponderName] = useState("");
  const tapTimes = useRef<number[]>([]);
  const activeCase = useMemo(
    () => cases.find((item) => item.id === selectedId) ?? cases[0],
    [cases, selectedId],
  );
  const selectedResponder = responders.find(
    (responder) => responder.id === activeCase?.responderId,
  );

  useEffect(() => {
    let cancelled = false;
    const authError = new URLSearchParams(window.location.search).get("authError");
    const authErrorMessages: Record<string, string> = {
      google_cancelled: "Google sign-in was cancelled.",
      google_unavailable: "Google sign-in is not configured on this server yet.",
      google_account_unprovisioned: "This Google account has not been provisioned for RESCUE. Contact your administrator.",
      google_failed: "Google sign-in could not be completed. Please try again.",
    };
    if (authError && authErrorMessages[authError]) {
      setAuthNotice(authErrorMessages[authError]);
      window.history.replaceState({}, "", window.location.pathname);
    }
    Promise.all([rescueApi.session(), rescueApi.authProviders()])
      .then(([session, providers]) => {
        if (cancelled) return;
        setGoogleEnabled(providers.googleEnabled);
        if (session.authenticated && session.email) {
          setAuthState({ status: "authenticated", email: session.email });
        } else {
          setAuthState({ status: "unauthenticated" });
        }
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setAuthState({ status: "unauthenticated" });
        setAuthNotice((current) => current || `Can't reach the RESCUE API. Start it with npm run dev:api, then try again. ${error.message}`);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (authState.status !== "authenticated") return;
    let cancelled = false;
    Promise.all([rescueApi.health(), rescueApi.cases(), rescueApi.responders()])
      .then(([, loadedCases, loadedResponders]) => {
        if (cancelled) return;
        setCases(loadedCases);
        setSelectedId(loadedCases[0]?.id ?? "");
        setResponders(loadedResponders);
        setBackendReady(true);
      })
      .catch((error: Error) => {
        if (cancelled) return;
        if (error.message === "Sign in to continue.") {
          setAuthState({ status: "unauthenticated" });
          setAuthNotice("Your session has expired. Sign in again.");
          return;
        }
        setToast(`Local API unavailable. Start the backend and reload: ${error.message}`);
      });
    return () => { cancelled = true; };
  }, [authState.status]);

  useEffect(() => {
    if (view !== "control" || !backendReady) return;
    let active = true;
    const timer = window.setInterval(() => {
      Promise.all([rescueApi.cases(), rescueApi.responders()])
        .then(([latestCases, latestResponders]) => {
          if (!active) return;
          setCases(latestCases);
          setResponders(latestResponders);
        })
        .catch((error: Error) => {
          if (!active) return;
          setBackendReady(false);
          setToast(`Local API connection lost: ${error.message}`);
        });
    }, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [view, backendReady]);

  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      setTapCount(0);
      tapTimes.current = [];
      void rescueApi.createCase({
        danger,
        silent,
        trustedContacts: demoTrustedContacts.filter((contact) => selectedContactIds.includes(contact.id)).map((contact) => contact.name),
        notificationChannels: Object.entries(notificationChannels).filter(([, enabled]) => enabled).map(([channel]) => channel),
        locationConsent,
        recordingConsent,
        evidenceConsent,
      }).then((created) => {
        setCases((previous) => [created, ...previous]);
        setSelectedId(created.id);
        setView("dashboard");
        setToast("Demo alert created. No real notifications were sent.");
      }).catch((error: Error) => {
        setToast(`Alert could not be created by the local API: ${error.message}`);
      });
      return;
    }
    const timer = window.setTimeout(() => setCountdown((current) => current === null ? null : current - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, danger, silent, selectedContactIds, notificationChannels, locationConsent, recordingConsent, evidenceConsent]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function persistCase(operation: Promise<RescueCase>, onSaved?: (item: RescueCase) => void) {
    void operation.then((saved) => {
      setCases((items) => items.map((item) => item.id === saved.id ? saved : item));
      onSaved?.(saved);
    }).catch((error: Error) => {
      setToast(`The local API rejected the action: ${error.message}`);
    });
  }

  function activateTap() {
    if (!backendReady) {
      setToast("The local API is unavailable. Start it with npm run dev:api, then reload.");
      return;
    }
    if (countdown !== null || (activeCase && activeCase.status !== "resolved")) return;
    const now = Date.now();
    const windowMs = triggerCount === 3 ? 3000 : 5000;
    const recent = tapTimes.current.filter((time) => now - time <= windowMs);
    if (recent.length > 0 && now - recent[recent.length - 1] < 120) {
      setToast("Please tap deliberately to activate.");
      return;
    }
    recent.push(now);
    tapTimes.current = recent;
    setTapCount(recent.length);
    if ("vibrate" in navigator) navigator.vibrate(18);
    if (recent.length >= triggerCount) {
      tapTimes.current = [];
      setCountdown(3);
    } else {
      window.setTimeout(() => {
        const remaining = tapTimes.current.filter((time) => Date.now() - time <= windowMs);
        tapTimes.current = remaining;
        setTapCount(remaining.length);
      }, windowMs + 20);
    }
  }

  function cancelCountdown() {
    setCountdown(null);
    setTapCount(0);
    tapTimes.current = [];
    setToast("Alert cancelled.");
  }

  function acknowledge(item: RescueCase) {
    persistCase(rescueApi.acknowledge(item.id));
  }

  function assignResponder(item: RescueCase, responderId: string) {
    const responder = responders.find((candidate) => candidate.id === responderId);
    if (!responder?.verified) {
      setToast("Only approved, verified demo responders can be assigned.");
      return;
    }
    persistCase(rescueApi.assign(item.id, responderId));
  }

  function confirmPolice(item: RescueCase) {
    const responder = responders.find((candidate) => candidate.id === item.responderId);
    if (!responder || responder.kind !== "police" || !responder.verified) {
      setToast("Assign an approved, verified police profile before confirming.");
      return;
    }
    persistCase(rescueApi.confirmPoliceAssignment(item.id));
  }

  function setResponderAction(item: RescueCase, status: string) {
    persistCase(rescueApi.setResponderStatus(item.id, status));
  }

  function confirmPoliceStatus(item: RescueCase) {
    const responder = responders.find((candidate) => candidate.id === item.responderId);
    if (!item.policeConfirmed || responder?.kind !== "police") {
      setToast("A verified police assignment is required before confirming a status update.");
      return;
    }
    persistCase(rescueApi.confirmPoliceStatus(item.id));
  }

  function addChat(item: RescueCase) {
    if (!chatText.trim()) return;
    const message = chatText.trim();
    persistCase(rescueApi.sendMessage(item.id, message), () => setChatText(""));
  }

  function endCase(item: RescueCase) {
    persistCase(rescueApi.closeCase(item.id), () => setToast("Demo case ended. Location sharing stopped."));
  }

  function addResponder() {
    if (!newResponderName.trim()) return;
    void rescueApi.addResponder(newResponderName.trim()).then((responder) => {
      setResponders((items) => [...items, responder]);
      setNewResponderName("");
      setToast("Profile added as pending. Verify it before assignment.");
    }).catch((error: Error) => setToast(`Could not add responder profile: ${error.message}`));
  }

  function verifyResponder(responder: Responder) {
    void rescueApi.verifyResponder(responder.id).then((verified) => {
      setResponders((items) => items.map((item) => item.id === verified.id ? verified : item));
      setToast("Demo admin approval recorded. No authority database was checked.");
    }).catch((error: Error) => setToast(`Could not verify responder profile: ${error.message}`));
  }

  async function signIn(email: string, password: string) {
    setAuthLoading(true);
    setAuthNotice("");
    try {
      const session = await rescueApi.login(email, password);
      setAuthState({ status: "authenticated", email: session.email });
    } catch (error) {
      setAuthNotice(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setAuthLoading(false);
    }
  }

  function continueWithGoogle() {
    if (!googleEnabled) {
      setAuthNotice("Google sign-in is not configured yet. Ask your administrator to configure Google OAuth.");
      return;
    }
    window.location.assign("/api/auth/google");
  }

  function signOut() {
    void rescueApi.logout().then(() => {
      setAuthState({ status: "unauthenticated" });
      setCases([]);
      setSelectedId("");
    }).catch((error: Error) => {
      setToast(`Could not sign out: ${error.message}`);
    });
  }

  if (authState.status === "checking") {
    return <div className="auth-page"><div className="auth-loading">Checking your session…</div></div>;
  }
  if (authState.status === "unauthenticated") {
    return (
      <LoginPage
        onSubmit={signIn}
        onGoogleClick={continueWithGoogle}
        googleEnabled={googleEnabled}
        loading={authLoading}
        notice={authNotice}
      />
    );
  }

  return (
    <div className="app-shell">
      <div className="demo-banner">
        <span className="demo-dot" />
        LOCAL DEMO API {backendReady ? "CONNECTED" : "OFFLINE"} · Delivery, live location, calls, and responder verification are simulated. No real services are contacted.
      </div>
      <header className="topbar">
        <button className="brand" onClick={() => setView("dashboard")} aria-label="RESCUE home">
          <span className="brand-mark"><ShieldIcon size={23} /></span>
          <span className="brand-name">RESCUE<span className="brand-period">.</span></span>
        </button>
        <div className="topbar-right">
          <span className="environment-pill"><span /> Demo environment</span>
          <button className="profile-button" onClick={() => setView("settings")} aria-label="Open profile and settings">
            <span className="avatar avatar-user">{authState.email[0].toUpperCase()}</span>
            <span className="profile-name">{authState.email}</span>
            <span className="chevron">⌄</span>
          </button>
          <button className="button button-quiet sign-out-button" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-label">YOUR SPACE</div>
          <nav className="nav-list" aria-label="Main navigation">
            <button className={`nav-item ${view === "dashboard" ? "active" : ""}`} onClick={() => setView("dashboard")}>
              <Icon name="home" /> <span>My safety</span>
            </button>
            <button className={`nav-item ${view === "control" ? "active" : ""}`} onClick={() => setView("control")}>
              <Icon name="control" /> <span>RESCUE Control Room</span>
              {cases.length > 0 && <span className="nav-count">{cases.filter((item) => item.status !== "resolved").length}</span>}
            </button>
            <button className={`nav-item ${view === "settings" ? "active" : ""}`} onClick={() => setView("settings")}>
              <Icon name="settings" /> <span>Settings</span>
            </button>
          </nav>
          <div className="sidebar-bottom">
            <div className="help-card">
              <span className="help-icon"><ShieldIcon size={18} /></span>
              <div><strong>Here when you need us.</strong><p>Your safety preferences stay in your control.</p></div>
              <button onClick={() => setView("settings")} aria-label="Go to safety preferences">↗</button>
            </div>
            <div className="sidebar-foot">RESCUE · DEMO BUILD 0.1</div>
          </div>
        </aside>

        <main className="main-content">
          {view === "dashboard" && (
            <Dashboard
              activeCase={activeCase}
              apiReady={backendReady}
              activeResponder={selectedResponder && (selectedResponder.kind !== "police" || activeCase?.policeConfirmed) ? selectedResponder : undefined}
              silent={silent}
              setSilent={setSilent}
              triggerCount={triggerCount}
              tapCount={tapCount}
              countdown={countdown}
              activateTap={activateTap}
              cancelCountdown={cancelCountdown}
              endCase={endCase}
              setView={setView}
              recordingConsent={recordingConsent}
              evidenceConsent={evidenceConsent}
              locationConsent={locationConsent}
              setToast={setToast}
              reportIncorrect={() => setToast("Report saved in this demo. No real support request was sent.")}
            />
          )}
          {view === "settings" && (
            <Settings
              triggerCount={triggerCount}
              setTriggerCount={setTriggerCount}
              silent={silent}
              setSilent={setSilent}
              danger={danger}
              setDanger={setDanger}
              selectedContactIds={selectedContactIds}
              setSelectedContactIds={setSelectedContactIds}
              notificationChannels={notificationChannels}
              setNotificationChannels={setNotificationChannels}
              recordingConsent={recordingConsent}
              setRecordingConsent={setRecordingConsent}
              evidenceConsent={evidenceConsent}
              setEvidenceConsent={setEvidenceConsent}
              locationConsent={locationConsent}
              setLocationConsent={setLocationConsent}
            />
          )}
          {view === "control" && (
            <ControlRoom
              cases={cases}
              selectedId={selectedId}
              setSelectedId={setSelectedId}
              responders={responders}
              newResponderName={newResponderName}
              setNewResponderName={setNewResponderName}
              addResponder={addResponder}
              verifyResponder={verifyResponder}
              acknowledge={acknowledge}
              assignResponder={assignResponder}
              confirmPolice={confirmPolice}
              confirmPoliceStatus={confirmPoliceStatus}
              setResponderAction={setResponderAction}
              chatText={chatText}
              setChatText={setChatText}
              addChat={addChat}
              setToast={setToast}
            />
          )}
        </main>
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function LoginPage({
  onSubmit,
  onGoogleClick,
  googleEnabled,
  loading,
  notice,
}: {
  onSubmit: (email: string, password: string) => void;
  onGoogleClick: () => void;
  googleEnabled: boolean;
  loading: boolean;
  notice: string;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(email, password);
  }

  return (
    <main className="auth-page">
      <a className="auth-brand" href="/" aria-label="RESCUE home">
        <span className="brand-mark"><ShieldIcon size={23} /></span>
        <span className="brand-name">RESCUE<span className="brand-period">.</span></span>
      </a>
      <section className="auth-card" aria-labelledby="login-title">
        <span className="auth-icon"><ShieldIcon size={25} /></span>
        <div className="eyebrow">WELCOME BACK</div>
        <h1 id="login-title">Sign in to RESCUE</h1>
        <p className="auth-description">Use the account provided by your RESCUE administrator.</p>
        {notice && <div className="auth-error" role="alert">{notice}</div>}
        <button className="google-signin-button" type="button" onClick={onGoogleClick}>
          <span className="google-letter" aria-hidden="true">G</span>
          Continue with Google
        </button>
        {!googleEnabled && <p className="google-config-note">Google sign-in is currently unavailable.</p>}
        <div className="auth-divider"><span>or sign in with email</span></div>
        <form className="auth-form" onSubmit={submit}>
          <label htmlFor="login-email">Email address</label>
          <input
            id="login-email"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button className="auth-submit" type="submit" disabled={loading}>
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="auth-footnote">Need access? Contact your RESCUE administrator.</p>
      </section>
      <p className="auth-privacy">Private demo access · Accounts are provisioned by an administrator</p>
    </main>
  );
}

function Dashboard({
  activeCase,
  apiReady,
  activeResponder,
  silent,
  setSilent,
  triggerCount,
  tapCount,
  countdown,
  activateTap,
  cancelCountdown,
  endCase,
  setView,
  recordingConsent,
  evidenceConsent,
  locationConsent,
  setToast,
  reportIncorrect,
}: {
  activeCase?: RescueCase;
  apiReady: boolean;
  activeResponder?: Responder;
  silent: boolean;
  setSilent: (value: boolean) => void;
  triggerCount: 3 | 5;
  tapCount: number;
  countdown: number | null;
  activateTap: () => void;
  cancelCountdown: () => void;
  endCase: (item: RescueCase) => void;
  setView: (view: View) => void;
  recordingConsent: boolean;
  evidenceConsent: boolean;
  locationConsent: boolean;
  setToast: (value: string) => void;
  reportIncorrect: () => void;
}) {
  const caseIsActive = activeCase && activeCase.status !== "resolved";
  const completedStages = activeCase
    ? new Set([
      "RESCUE Alert Sent",
      "Control Team Notified",
      ...(activeCase.status !== "received" ? ["Control Team Acknowledged"] : []),
      ...(activeResponder?.kind === "control" ? ["Support Member Assigned"] : []),
      ...(activeCase.policeConfirmed ? ["Police/Emergency Service Contacted"] : []),
      ...(activeCase.status === "in-progress" || activeCase.status === "resolved" ? ["Case In Progress"] : []),
      ...(activeCase.status === "resolved" ? ["Case Resolved"] : []),
    ])
    : new Set<string>();

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">YOUR SAFETY, ON YOUR TERMS</div><h1>Good afternoon, Ava<span>.</span></h1><p>A little more peace of mind, wherever the day takes you.</p></div>
        <div className="last-synced"><span className="status-dot green" /> Preferences active for this session</div>
      </div>

      <section className={`alert-hero ${caseIsActive ? "hero-active" : ""}`}>
        <div className="hero-copy">
          <div className="hero-label"><span className="hero-label-line" /> YOUR SAFETY SHORTCUT</div>
          <h2>{caseIsActive ? "Your alert is in progress." : "A discreet way to ask for help."}</h2>
          <p>{caseIsActive ? "Your RESCUE Control Team case is open. You can message the team or review your case below." : `Tap the shield ${triggerCount} times quickly to start a RESCUE Alert. We'll give you a moment to cancel.`}</p>
          {!caseIsActive && (
            <div className="tap-hint"><span className="tap-dots"><i className={tapCount >= 1 ? "filled" : ""} /><i className={tapCount >= 2 ? "filled" : ""} /><i className={tapCount >= 3 ? "filled" : ""} /><i className={tapCount >= 4 ? "filled" : ""} /><i className={tapCount >= 5 ? "filled" : ""} /></span>
              <span>{tapCount > 0 ? `${tapCount} of ${triggerCount} taps` : `${triggerCount} rapid taps · ${triggerCount === 3 ? "within 3 seconds" : "within 5 seconds"}`}</span>
            </div>
          )}
        </div>
        <div className="hero-action">
          {caseIsActive ? (
            <div className="hero-live-state"><span className="pulse-ring"><span /></span><span>ALERT ACTIVE</span><strong>{activeCase.id}</strong></div>
          ) : (
            <button className="rescue-button" onClick={activateTap} disabled={!apiReady} aria-label={`Tap ${triggerCount} times to activate a RESCUE Alert`}>
              <span className="rescue-button-inner"><ShieldIcon size={41} /><span>RESCUE</span></span>
            </button>
          )}
          <span className="button-caption">{caseIsActive ? "Control Team notified · demo" : apiReady ? "Discreet · no loud sound" : "Start local API to activate"}</span>
        </div>
        {!caseIsActive && (
          <div className="hero-options">
            <span className="option-label">SILENT ALERT</span>
            <span className="option-note">Discreet Control Team notification</span>
            <button className={`switch ${silent ? "on" : ""}`} role="switch" aria-checked={silent} onClick={() => setSilent(!silent)} aria-label="Toggle Silent Alert"><span /></button>
          </div>
        )}
      </section>

      <div className="trust-note"><span className="trust-shield"><ShieldIcon size={17} /></span><span>RESCUE connects you with our Control Team and your trusted contacts. <strong>Emergency services are never shown as contacted unless officially confirmed.</strong></span></div>

      {countdown !== null && (
        <div className="modal-backdrop" role="presentation">
          <section className="countdown-dialog" role="dialog" aria-modal="true" aria-labelledby="countdown-title">
            <span className="countdown-icon"><ShieldIcon size={30} /></span>
            <div className="eyebrow">RESCUE ALERT</div>
            <h2 id="countdown-title">Sending in {countdown}…</h2>
            <p>Your Control Team and selected trusted contacts will be notified in this demo. No real notifications are sent.</p>
            <div className="countdown-track"><span style={{ width: `${((3 - countdown) / 3) * 100}%` }} /></div>
            <button className="button button-danger-outline full-button" onClick={cancelCountdown}>Cancel alert</button>
          </section>
        </div>
      )}

      {caseIsActive ? (
        <section className="active-case card">
          <div className="section-heading">
            <div><div className="eyebrow">YOUR ACTIVE CASE</div><h2>Case overview</h2></div>
            <span className="case-id">{activeCase.id}</span>
          </div>
          <div className="case-summary">
            <div className="case-stat"><span className="stat-icon"><Icon name="clock" /></span><div><small>Alert started</small><strong>{new Date(activeCase.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</strong></div></div>
            <div className="case-stat"><span className="stat-icon"><Icon name="pin" /></span><div><small>Location sharing</small><strong>{locationConsent ? "Demo only · not live" : "Not shared"}</strong></div></div>
            <div className="case-stat"><span className="stat-icon"><span className="danger-dot" /></span><div><small>Danger level</small><strong>{activeCase.danger}</strong></div></div>
          </div>
          <div className="case-status-grid">
            {stages.map((stage) => <div className={`case-stage ${completedStages.has(stage) ? "done" : ""}`} key={stage}><span className="stage-mark">{completedStages.has(stage) ? <Icon name="check" size={14} /> : null}</span><span>{stage}</span>{stage === "Police/Emergency Service Contacted" && !activeCase.policeConfirmed && <em>Only after official confirmation</em>}</div>)}
          </div>
          <div className="responder-section">
            <div className="responder-section-title"><div><div className="eyebrow">PEOPLE SUPPORTING YOU</div><h3>Assigned Responders</h3></div><button className="text-button" onClick={() => setView("control")}>View case timeline <span>↗</span></button></div>
            {activeResponder ? (
              <div className="responder-card">
                <span className="avatar avatar-responder">{activeResponder.name.split(" ").map((part) => part[0]).join("")}</span>
                <div className="responder-info"><div className="responder-name">{activeResponder.kind === "police" ? "Assigned Police Officer" : "RESCUE Control Team"} <span className={`verified-badge ${activeResponder.kind === "police" ? "police" : ""}`}><Icon name="check" size={12} /> Verified {activeResponder.kind === "police" ? "Police Officer" : "RESCUE Team"} · demo</span></div>
                  <strong>{activeResponder.role === "Police Inspector" ? activeResponder.name : activeResponder.name}</strong>
                  <span>{activeResponder.role} · {activeResponder.officialId}</span>
                  <span>{activeResponder.station} · Official contact not connected</span>
                </div>
                <div className="responder-actions"><span className="action-status"><i /> {activeResponder.kind === "police" && !activeCase.officialActionConfirmed ? "Official status update pending" : activeCase.responderAction}</span><button className="button button-small" onClick={() => setView("control")}>Message safely</button><button className="button button-small button-quiet" onClick={() => setToast("Demo only: calling is not connected.")}>Call control room</button></div>
              </div>
            ) : (
              <div className="assignment-pending"><span className="pending-icon">i</span><div><strong>RESCUE Control Team is handling your case.</strong><p>Responder assignment pending. Police assignment has not been confirmed.</p></div></div>
            )}
            <button className="report-button" onClick={reportIncorrect}>Report incorrect responder information <span>↗</span></button>
          </div>
          <div className="case-footer"><span><span className="status-dot green" /> {locationConsent ? "Location sharing is active in this demo" : "Location sharing is off"}</span><button className="button button-danger-outline" onClick={() => endCase(activeCase)}>End alert safely</button></div>
          <div className="consent-footnote">Optional capture permissions: audio {recordingConsent ? "consented" : "off"} · photo/video {evidenceConsent ? "consented" : "off"}. No recording or capture occurs in this prototype.</div>
        </section>
      ) : (
        <div className="dashboard-lower">
          <section className="card preference-card">
            <div className="card-topline"><span className="card-icon pale-green"><Icon name="settings" /></span><span className="eyebrow">MADE FOR YOU</span></div>
            <h3>Your activation preference</h3>
            <p>Choose the tap pattern that feels right for you. Haptic feedback is used when supported by your device.</p>
            <div className="preference-pill"><span className="pref-number">{triggerCount}</span><span>rapid taps</span><span className="pref-separator" /><span>within {triggerCount === 3 ? "3" : "5"} seconds</span><button onClick={() => setView("settings")}>Change</button></div>
          </section>
          <section className="card contacts-card">
            <div className="card-topline"><span className="card-icon pale-blue"><Icon name="chat" /></span><span className="eyebrow">YOUR CIRCLE</span></div>
            <h3>Trusted contacts</h3>
            <p>Your chosen people can be notified when you start a RESCUE Alert.</p>
            <div className="contact-row"><div className="avatar-stack"><span className="avatar avatar-contact-one">M</span><span className="avatar avatar-contact-two">J</span><span className="avatar avatar-add">+</span></div><span className="contact-demo-label">Sample contacts · delivery simulated</span><button className="arrow-link" onClick={() => setView("settings")} aria-label="Manage trusted contacts">↗</button></div>
            <div className="channel-tags"><span>Push</span><span>SMS</span><span>WhatsApp optional</span></div>
          </section>
          <section className="card reassurance-card">
            <div className="reassurance-art"><span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" /><span className="art-center"><ShieldIcon size={27} /></span><span className="art-star star-one">✦</span><span className="art-star star-two">✦</span></div>
            <div><span className="eyebrow">A GENTLER KIND OF SAFETY</span><h3>You're in control.</h3><p>Every RESCUE Alert starts with you. You can cancel before it sends and end an active case when you're safe.</p><button className="text-button" onClick={() => setView("settings")}>Review privacy & consent <span>↗</span></button></div>
          </section>
        </div>
      )}
      <footer className="page-footer"><span>RESCUE Alert connects you to our Control Team and trusted contacts.</span><span>Police or emergency services are contacted only after verified official confirmation.</span></footer>
    </>
  );
}

function Settings({
  triggerCount,
  setTriggerCount,
  silent,
  setSilent,
  danger,
  setDanger,
  selectedContactIds,
  setSelectedContactIds,
  notificationChannels,
  setNotificationChannels,
  recordingConsent,
  setRecordingConsent,
  evidenceConsent,
  setEvidenceConsent,
  locationConsent,
  setLocationConsent,
}: {
  triggerCount: 3 | 5;
  setTriggerCount: (value: 3 | 5) => void;
  silent: boolean;
  setSilent: (value: boolean) => void;
  danger: DangerLevel;
  setDanger: (value: DangerLevel) => void;
  selectedContactIds: string[];
  setSelectedContactIds: (value: string[]) => void;
  notificationChannels: { push: boolean; sms: boolean; whatsapp: boolean };
  setNotificationChannels: (value: { push: boolean; sms: boolean; whatsapp: boolean }) => void;
  recordingConsent: boolean;
  setRecordingConsent: (value: boolean) => void;
  evidenceConsent: boolean;
  setEvidenceConsent: (value: boolean) => void;
  locationConsent: boolean;
  setLocationConsent: (value: boolean) => void;
}) {
  return (
    <>
      <div className="page-heading page-heading-simple"><div><div className="eyebrow">PERSONALIZE YOUR SUPPORT</div><h1>Settings<span>.</span></h1><p>Make RESCUE feel right for you. Changes are saved in this demo session.</p></div></div>
      <div className="settings-layout">
        <div className="settings-main">
          <section className="settings-card card">
            <div className="setting-title"><span className="setting-icon"><ShieldIcon size={19} /></span><div><h2>Activation shortcut</h2><p>Set the tap pattern for starting a RESCUE Alert.</p></div></div>
            <div className="choice-row">
              <button className={`choice-card ${triggerCount === 3 ? "selected" : ""}`} onClick={() => setTriggerCount(3)}><span className="choice-radio" /><strong>3 taps</strong><span>Within 3 seconds</span><small>Recommended · Default</small></button>
              <button className={`choice-card ${triggerCount === 5 ? "selected" : ""}`} onClick={() => setTriggerCount(5)}><span className="choice-radio" /><strong>5 taps</strong><span>Within 5 seconds</span><small>High-security trigger</small></button>
            </div>
            <div className="setting-footnote"><span>⌁</span> Subtle vibration feedback after each tap, where your device supports it. No loud sound.</div>
          </section>

          <section className="settings-card card">
            <div className="setting-title"><span className="setting-icon"><span className="moon-icon">◒</span></span><div><h2>Silent Alert</h2><p>Quietly notify the RESCUE Control Team without loud sounds.</p></div><button className={`switch ${silent ? "on" : ""}`} role="switch" aria-checked={silent} onClick={() => setSilent(!silent)} aria-label="Toggle Silent Alert"><span /></button></div>
            <div className="setting-divider" />
            <div className="inline-setting"><div><strong>Default danger level</strong><p>Choose the level that best describes your situation.</p></div><select value={danger} onChange={(event) => setDanger(event.target.value as DangerLevel)} aria-label="Default danger level"><option>Low</option><option>Elevated</option><option>High</option><option>Critical</option></select></div>
          </section>

          <section className="settings-card card">
            <div className="setting-title"><span className="setting-icon"><Icon name="chat" /></span><div><h2>Trusted contacts</h2><p>Choose which channels may be used for demo notifications.</p></div></div>
            <div className="trusted-contact-list">
              {demoTrustedContacts.map((contact) => (
                <label className="trusted-contact-option" key={contact.id}>
                  <span className={`consent-check ${selectedContactIds.includes(contact.id) ? "checked" : ""}`}>{selectedContactIds.includes(contact.id) && <Icon name="check" size={13} />}</span>
                  <span className="avatar avatar-contact-one">{contact.name.split(" ").map((part) => part[0]).join("")}</span>
                  <span className="contact-option-info"><strong>{contact.name} · {contact.relationship}</strong><small>{contact.phone} · sample contact</small></span>
                  <input type="checkbox" checked={selectedContactIds.includes(contact.id)} onChange={() => setSelectedContactIds(selectedContactIds.includes(contact.id) ? selectedContactIds.filter((id) => id !== contact.id) : [...selectedContactIds, contact.id])} />
                </label>
              ))}
            </div>
            <div className="channel-setting-list">
              {(["push", "sms", "whatsapp"] as const).map((channel) => (
                <label className="channel-setting" key={channel}><span className="channel-logo">{channel === "push" ? "↗" : channel === "sms" ? "▤" : "◉"}</span><span><strong>{channel === "whatsapp" ? "WhatsApp" : channel === "sms" ? "SMS" : "Push notification"}</strong><small>{channel === "whatsapp" ? "Optional · requires your consent" : "Demo only · delivery not connected"}</small></span><input type="checkbox" checked={notificationChannels[channel]} onChange={() => setNotificationChannels({ ...notificationChannels, [channel]: !notificationChannels[channel] })} /></label>
              ))}
            </div>
          </section>

          <section className="settings-card card">
            <div className="setting-title"><span className="setting-icon"><Icon name="pin" /></span><div><h2>Privacy & consent</h2><p>Optional sharing is off until you opt in.</p></div></div>
            <div className="consent-list">
              <ConsentRow title="Share my live location during an active case" detail="In a real service this requires location permission and stops when the case ends." checked={locationConsent} onChange={setLocationConsent} />
              <ConsentRow title="Enable live audio recording" detail="Requires a separate, clear consent each time in a production service. Not recorded in this demo." checked={recordingConsent} onChange={setRecordingConsent} />
              <ConsentRow title="Allow photo and video evidence capture" detail="Requires camera permission and a separate consent in a production service. Not captured in this demo." checked={evidenceConsent} onChange={setEvidenceConsent} />
            </div>
          </section>
        </div>
        <aside className="settings-aside">
          <div className="privacy-card"><span className="privacy-card-icon"><ShieldIcon size={21} /></span><h3>Your information, with care.</h3><p>Only share what you choose. This prototype does not transmit or store personal data on a server.</p><div className="privacy-rule"><span>✓</span> Police are never shown as contacted without verified confirmation</div><div className="privacy-rule"><span>✓</span> Official responder details only</div></div>
          <div className="safety-smallprint"><strong>Safety note</strong><p>RESCUE Alert connects you to the RESCUE Control Team and trusted contacts. It is not a substitute for emergency services.</p></div>
        </aside>
      </div>
      <footer className="page-footer"><span>RESCUE Alert connects you to our Control Team and trusted contacts.</span><span>Police or emergency services are contacted only after verified official confirmation.</span></footer>
    </>
  );
}

function ConsentRow({ title, detail, checked, onChange }: { title: string; detail: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="consent-row"><span className={`consent-check ${checked ? "checked" : ""}`}>{checked && <Icon name="check" size={13} />}</span><span><strong>{title}</strong><small>{detail}</small></span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;
}

function ControlRoom({
  cases,
  selectedId,
  setSelectedId,
  responders,
  newResponderName,
  setNewResponderName,
  addResponder,
  verifyResponder,
  acknowledge,
  assignResponder,
  confirmPolice,
  confirmPoliceStatus,
  setResponderAction,
  chatText,
  setChatText,
  addChat,
  setToast,
}: {
  cases: RescueCase[];
  selectedId: string;
  setSelectedId: (id: string) => void;
  responders: Responder[];
  newResponderName: string;
  setNewResponderName: (value: string) => void;
  addResponder: () => void;
  verifyResponder: (responder: Responder) => void;
  acknowledge: (item: RescueCase) => void;
  assignResponder: (item: RescueCase, responderId: string) => void;
  confirmPolice: (item: RescueCase) => void;
  confirmPoliceStatus: (item: RescueCase) => void;
  setResponderAction: (item: RescueCase, status: string) => void;
  chatText: string;
  setChatText: (value: string) => void;
  addChat: (item: RescueCase) => void;
  setToast: (value: string) => void;
}) {
  const [tab, setTab] = useState<"cases" | "directory">("cases");
  const selected = cases.find((item) => item.id === selectedId) ?? cases[0];
  const selectedResponder = responders.find((item) => item.id === selected?.responderId);
  const orderedCases = [...cases].sort((a, b) => {
    const severity = { Critical: 0, High: 1, Elevated: 2, Low: 3 };
    return severity[a.danger] - severity[b.danger] || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  const availableResponders = responders.filter((item) => item.verified);

  return (
    <>
      <div className="page-heading control-heading">
        <div><div className="eyebrow">INCIDENT RESPONSE · DEMO</div><h1>RESCUE Control Room<span>.</span></h1><p>Review alerts, coordinate support, and keep every action accountable.</p></div>
        <span className="role-pill"><span /> Authorized admin · demo</span>
      </div>
      <div className="control-tabs"><button className={tab === "cases" ? "active" : ""} onClick={() => setTab("cases")}>Active cases <span>{cases.filter((item) => item.status !== "resolved").length}</span></button><button className={tab === "directory" ? "active" : ""} onClick={() => setTab("directory")}>Responder directory <span>{responders.length}</span></button></div>
      {tab === "cases" ? (
        cases.length === 0 ? (
          <div className="empty-control card"><span className="empty-control-icon"><Icon name="control" size={24} /></span><h2>No incoming alerts</h2><p>When a user creates a demo RESCUE Alert, it will appear here. Use the dashboard to try the activation flow.</p><div className="empty-privacy"><Icon name="check" size={15} /> No police or emergency service connection is configured.</div></div>
        ) : (
          <div className="control-grid">
            <aside className="case-queue card">
              <div className="queue-heading"><div><span className="eyebrow">INCOMING</span><h2>Alert queue <span className="live-tag"><i /> LIVE DEMO</span></h2></div><span className="queue-total">{orderedCases.filter((item) => item.status !== "resolved").length} open</span></div>
              <div className="priority-note"><span>↗</span> Prioritized by danger level, then wait time</div>
              <div className="queue-list">{orderedCases.map((item) => <button key={item.id} className={`queue-item ${selected?.id === item.id ? "selected" : ""} ${item.status === "resolved" ? "resolved" : ""}`} onClick={() => setSelectedId(item.id)}><span className={`queue-priority ${item.danger.toLowerCase()}`} /><span className="queue-main"><strong>{item.id}</strong><span>{item.danger} · {item.location}</span><small><Icon name="clock" size={13} /> {new Date(item.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {item.status === "resolved" ? "Resolved" : item.status}</small></span><span className="queue-arrow">›</span></button>)}</div>
              <div className="queue-disclaimer">Demo alerts use no live location, real names, or external notification channels.</div>
            </aside>
            {selected && (
              <section className="case-console">
                <div className="case-console-top card">
                  <div className="console-title"><div><span className="eyebrow">CASE DETAILS</span><h2>{selected.id} <span className={`status-chip ${selected.status}`}>{selected.status.replace("-", " ")}</span></h2></div><button className="more-button" onClick={() => setToast("Case action menu is available in this demo.")}>···</button></div>
                  <div className="console-facts"><span><b>Danger</b><i className={`severity-label ${selected.danger.toLowerCase()}`}>{selected.danger}</i></span><span><b>Started</b>{new Date(selected.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span><span><b>Waiting</b>{selected.status === "resolved" ? "Closed" : "Just now"}</span></div>
                  <div className="map-placeholder">
                    <div className="map-grid-lines" /><span className="map-road road-a" /><span className="map-road road-b" /><span className="map-road road-c" /><span className="map-park" /><span className="map-pin"><Icon name="pin" size={20} /></span><span className="map-label map-label-one">DEMO AREA</span><span className="map-label map-label-two">Live map unavailable</span><div className="map-legend"><span><i /> User location · simulated</span></div>
                  </div>
                  <div className="location-line"><span><Icon name="pin" size={15} /> {selected.location}</span><span className="location-lock">⌑ Demo location only</span></div>
                  <div className="case-context"><span><b>USER PROFILE</b>{selected.profileName} · Battery {selected.batteryPercent === null ? "unavailable in demo" : `${selected.batteryPercent}%`}</span><span><b>TRUSTED CONTACTS</b>{selected.trustedContacts.length ? selected.trustedContacts.join(", ") : "None selected"} · {selected.notificationChannels.length ? selected.notificationChannels.join(", ") : "No channels selected"} (demo)</span></div>
                </div>
                <div className="case-workspace">
                  <div className="work-left">
                    <section className="console-card card">
                      <div className="console-card-heading"><div><span className="eyebrow">RESPONSE</span><h3>Case actions</h3></div></div>
                      <div className="action-buttons">
                        <button className="button button-primary" disabled={selected.status !== "received"} onClick={() => acknowledge(selected)}>Acknowledge alert</button>
                        <button className="button" onClick={() => setToast("Demo call only. No call was placed.")}>Call user <span>↗</span></button>
                      </div>
                      <label className="field-label" htmlFor="responder-select">Assign verified responder</label>
                      <select id="responder-select" className="field-select" value={selected.responderId ?? ""} onChange={(event) => assignResponder(selected, event.target.value)}>
                        <option value="">Select a verified responder</option>
                        {availableResponders.map((responder) => <option value={responder.id} key={responder.id}>{responder.name} · {responder.role}</option>)}
                      </select>
                      {selectedResponder && <div className="assigned-preview"><span className="avatar avatar-responder">{selectedResponder.name.split(" ").map((part) => part[0]).join("")}</span><span><strong>{selectedResponder.name}</strong><small><span className="status-dot green" /> Verified in demo directory · {selectedResponder.station}</small></span><span className="verified-mini"><Icon name="check" size={12} /> Verified</span></div>}
                      {selectedResponder?.kind === "police" && !selected.policeConfirmed && <div className="official-confirm-box"><strong>Police status is not yet confirmed.</strong><p>Only mark this after a verified official integration or authority confirms delivery. This control simulates that confirmation.</p><button className="button button-warning" onClick={() => confirmPolice(selected)}>Record simulated official confirmation</button></div>}
                      <label className="field-label" htmlFor="responder-status">Responder action status</label>
                      <select id="responder-status" className="field-select" value={selected.responderAction} onChange={(event) => setResponderAction(selected, event.target.value)} disabled={!selected.responderId || (selectedResponder?.kind === "police" && !selected.policeConfirmed)}>
                        {["Alert received", "Reviewing case", "Calling user", "Dispatched", "En route", "Arrived", "Case in progress", "Case resolved"].map((status) => <option key={status}>{status}</option>)}
                      </select>
                      {selectedResponder?.kind === "police" && selected.policeConfirmed && !selected.officialActionConfirmed && <div className="official-confirm-box"><strong>This police status is not shown to the user yet.</strong><p>Confirm the status only after an official source verifies it. This control simulates that confirmation.</p><button className="button button-warning" onClick={() => confirmPoliceStatus(selected)}>Record verified status (simulated)</button></div>}
                      <div className="escalate-note"><span>!</span><p>Escalation to police or emergency services must use verified approved channels. This prototype has no official integration.</p></div>
                    </section>
                    <section className="console-card card chat-card">
                      <div className="console-card-heading"><div><span className="eyebrow">SECURE CHANNEL · DEMO</span><h3>Case messages</h3></div><span className="secure-tag">⌑ Encrypted in production</span></div>
                      <div className="chat-messages">
                        <div className="system-message">This is a local demo chat. Messages are not transmitted to a real Control Team.</div>
                        {selected.chat.length === 0 ? <div className="chat-placeholder"><span className="chat-icon"><Icon name="chat" size={21} /></span><strong>No messages yet</strong><small>Start a safe in-app conversation with the user.</small></div> : selected.chat.map((message) => <div className="chat-message" key={message.id}><span className="chat-avatar">AM</span><span><b>{message.from}</b><small>{timeLabel(message.at)}</small><p>{message.text}</p></span></div>)}
                      </div>
                      <form className="chat-compose" onSubmit={(event) => { event.preventDefault(); addChat(selected); }}><input value={chatText} onChange={(event) => setChatText(event.target.value)} placeholder="Write a reassuring message…" aria-label="Case message" /><button className="send-button" type="submit" disabled={!chatText.trim()}>Send <span>↗</span></button></form>
                    </section>
                  </div>
                  <div className="work-right">
                    <section className="console-card card">
                      <div className="console-card-heading"><div><span className="eyebrow">CASE HISTORY</span><h3>Live case timeline</h3></div><span className="timeline-count">{selected.actions.length}</span></div>
                      <div className="timeline">{[...selected.actions].reverse().map((entry, index) => <div className="timeline-item" key={entry.id}><span className={`timeline-dot ${index === 0 ? "current" : ""}`} /><span><b>{entry.label}</b><small>{entry.actor} · {timeLabel(entry.at)}</small></span></div>)}</div>
                      {selected.policeConfirmed && <div className="verified-confirmation"><Icon name="check" size={15} /> Police assignment confirmed · simulated only</div>}
                    </section>
                    <section className="console-card card audit-card">
                      <div className="console-card-heading"><div><span className="eyebrow">ACCOUNTABILITY</span><h3>Audit log</h3></div><span className="audit-lock">⌑</span></div>
                      <p>Every demo case action is timestamped and attributed.</p>
                      <div className="audit-summary"><span><strong>{selected.actions.length}</strong><small>recorded actions</small></span><span><strong>SQLite</strong><small>local demo database</small></span></div>
                    </section>
                  </div>
                </div>
              </section>
            )}
          </div>
        )
      ) : (
        <section className="directory-panel card">
          <div className="directory-header"><div><span className="eyebrow">APPROVED PROFILES</span><h2>Responder directory</h2><p>Only verified demo profiles can be assigned to a case. Authority verification is not connected.</p></div><span className="role-pill"><span /> Authorized admin · demo</span></div>
          <form className="add-responder-form" onSubmit={(event) => { event.preventDefault(); addResponder(); }}><input value={newResponderName} onChange={(event) => setNewResponderName(event.target.value)} placeholder="New responder name" aria-label="New responder name" /><button className="button button-primary" disabled={!newResponderName.trim()}>Add profile for review</button></form>
          <div className="directory-table-wrap"><table className="directory-table"><thead><tr><th>Responder</th><th>Role & official ID</th><th>Station / region</th><th>Availability</th><th>Verification</th><th>Admin approval</th></tr></thead><tbody>{responders.map((responder) => <tr key={responder.id}><td><span className="directory-person"><span className="avatar avatar-responder">{responder.name.split(" ").map((part) => part[0]).join("")}</span><strong>{responder.name}</strong></span></td><td>{responder.role}<small>{responder.officialId}</small></td><td>{responder.station}<small>{responder.region} region</small></td><td><span className="availability"><i className={responder.availability === "Available" || responder.availability === "On duty" ? "available" : ""} />{responder.availability}</span></td><td>{responder.verified ? <span className="verified-badge"><Icon name="check" size={12} /> Verified · demo</span> : <span className="pending-badge">Pending review</span>}</td><td>{responder.verified ? <span className="approved-label">Approved</span> : <button className="button button-small" onClick={() => verifyResponder(responder)}>Verify profile</button>}</td></tr>)}</tbody></table></div>
          <div className="directory-approval-note"><span>!</span><span><strong>Profile approval is simulated.</strong> In production, only authorized administrators should create or edit responder records, with police profiles sourced exclusively from approved authority integrations.</span></div>
        </section>
      )}
      <footer className="page-footer"><span>RESCUE Control Room · Demo actions are stored in the local SQLite database.</span><span>Verified official integrations are not connected in this prototype.</span></footer>
    </>
  );
}

export default App;
