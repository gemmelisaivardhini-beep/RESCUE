import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rescueApi } from "./api";
import { LanguageSelector, useLanguage } from "./language";
import { Icon, ShieldIcon, type IconName } from "./components/Icons";
import { ControlRoomPage } from "./pages/ControlRoomPage";
import { ControlRoomLogin } from "./pages/ControlRoomLogin";
import { DashboardPage } from "./pages/DashboardPage";
import { HistoryPage } from "./pages/HistoryPage";
import { LandingAuth } from "./pages/LandingAuth";
import { ResourcesPage } from "./pages/ResourcesPage";
import { SafeWalkPage } from "./pages/SafeWalkPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TrustedCirclePage } from "./pages/TrustedCirclePage";
import type {
  AuthUser,
  CheckIn,
  DangerLevel,
  RescueCase,
  Responder,
  TrustedContact,
  UserProfile,
} from "./types";
import { readDeviceTelemetry, type DeviceTelemetry } from "./utils/telemetry";

type View =
  | "dashboard"
  | "safewalk"
  | "contacts"
  | "resources"
  | "history"
  | "settings"
  | "control";

type AuthState =
  | { status: "checking" }
  | { status: "unauthenticated" }
  | { status: "authenticated"; user: AuthUser };

function toCaseDanger(level?: string): DangerLevel {
  if (level === "critical" || level === "Critical") return "Critical";
  if (level === "low" || level === "Low") return "Low";
  if (level === "elevated" || level === "Elevated") return "Elevated";
  return "High";
}

export default function App() {
  const { tr } = useLanguage();
  const controlRoomEntry = window.location.pathname.replace(/\/$/, "") === "/control-room";
  const [authState, setAuthState] = useState<AuthState>({ status: "checking" });
  const [authNotice, setAuthNotice] = useState("");
  const [googleEnabled, setGoogleEnabled] = useState(false);

  const [view, setView] = useState<View>("dashboard");
  const [toast, setToast] = useState("");
  const [liveStatus, setLiveStatus] = useState<"connecting" | "live" | "reconnecting">("connecting");
  const [clockNow, setClockNow] = useState(() => Date.now());

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [cases, setCases] = useState<RescueCase[]>([]);
  const [responders, setResponders] = useState<Responder[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState("");

  const [silent, setSilent] = useState(true);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [alertNotes, setAlertNotes] = useState("");
  const [tapCount, setTapCount] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [telemetry, setTelemetry] = useState<DeviceTelemetry>({
    locationLabel: "Checking location status…",
    latitude: null,
    longitude: null,
    batteryPercent: null,
    geoStatus: "unavailable",
  });
  const [refreshingTelemetry, setRefreshingTelemetry] = useState(false);

  const tapTimes = useRef<number[]>([]);
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  // Session bootstrap
  useEffect(() => {
    let cancelled = false;
    const authError = new URLSearchParams(window.location.search).get("authError");
    const authErrorMessages: Record<string, string> = {
      google_cancelled: "Google sign-in was cancelled.",
      google_unavailable: "Google sign-in is not configured on this server.",
      google_account_unprovisioned: "This Google account is not registered for RESCUE.",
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
        if (session.authenticated) {
          const user: AuthUser = session.user ?? {
            id: "session",
            email: session.email ?? "",
            name: session.email?.split("@")[0] ?? "Member",
            role: "member",
          };
          setAuthState({ status: "authenticated", user });
          setView(user.role === "operator" ? "control" : "dashboard");
        } else {
          setAuthState({ status: "unauthenticated" });
        }
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setAuthState({ status: "unauthenticated" });
        setAuthNotice((curr) => curr || `Unable to reach RESCUE server: ${error.message}`);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshTelemetry = useCallback(async (allowLocation = false) => {
    setRefreshingTelemetry(true);
    try {
      const next = await readDeviceTelemetry(allowLocation);
      setTelemetry(next);
      return next;
    } finally {
      setRefreshingTelemetry(false);
    }
  }, []);

  const loadWorkspaceData = useCallback(async (user: AuthUser) => {
    const [loadedProfile, loadedContacts, loadedCheckIns, loadedCases, loadedResponders] =
      await Promise.all([
        rescueApi.getProfile(),
        rescueApi.getContacts(),
        rescueApi.getCheckIns(),
        rescueApi.cases(),
        rescueApi.responders(),
      ]);
    setProfile(loadedProfile);
    setSilent(loadedProfile.silentAlert);
    setContacts(loadedContacts);
    setSelectedContactIds(loadedContacts.map((contact) => contact.id));
    setCheckIns(loadedCheckIns);
    setCases(loadedCases);
    setResponders(loadedResponders);
    setSelectedCaseId((prev) => prev || loadedCases[0]?.id || "");
    if (user.role === "operator") {
      setView((prev) => (prev === "dashboard" ? "control" : prev));
    }
    void refreshTelemetry(loadedProfile.consents.shareLocation);
  }, [refreshTelemetry]);

  useEffect(() => {
    if (authState.status !== "authenticated") return;
    let cancelled = false;
    loadWorkspaceData(authState.user).catch((error: Error) => {
      if (cancelled) return;
      if (error.message.toLowerCase().includes("sign in")) {
        setAuthState({ status: "unauthenticated" });
        setAuthNotice("Your session has expired. Please sign in again.");
      } else {
        setToast(`Could not load workspace: ${error.message}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authState, loadWorkspaceData]);

  const activeMemberCase = useMemo(
    () => cases.find((item) => item.userId === (authState.status === "authenticated" ? authState.user.id : "") && item.status !== "resolved") ?? undefined,
    [cases, authState],
  );

  useEffect(() => {
    if (
      !activeMemberCase?.locationConsent ||
      !profile?.consents.shareLocation ||
      !("geolocation" in navigator)
    ) return;

    let lastUpdateAt = 0;
    let failureReported = false;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const now = Date.now();
        if (now - lastUpdateAt < 15_000) return;
        lastUpdateAt = now;
        const latitude = Number(position.coords.latitude.toFixed(5));
        const longitude = Number(position.coords.longitude.toFixed(5));
        const location = `GPS ${latitude}, ${longitude} (±${Math.round(position.coords.accuracy)}m)`;
        void rescueApi
          .updateTelemetry(activeMemberCase.id, { location, latitude, longitude })
          .then((updated) => {
            setCases((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          })
          .catch((error: Error) => {
            if (!failureReported) {
              failureReported = true;
              setToast(`Live location update failed: ${error.message}`);
            }
          });
      },
      (error) => {
        if (!failureReported) {
          failureReported = true;
          setToast(`Live location unavailable: ${error.message}`);
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeMemberCase?.id, activeMemberCase?.locationConsent, profile?.consents.shareLocation]);

  // Server events invalidate local data; polling catches missed events and reconnections.
  useEffect(() => {
    if (authState.status !== "authenticated") return;
    let active = true;
    let syncing = false;
    let pending = false;
    const refresh = async () => {
      if (syncing) { pending = true; return; }
      syncing = true;
      do {
        pending = false;
        try {
          const [latestCases, latestResponders, latestCheckIns] = await Promise.all([
            rescueApi.cases(), rescueApi.responders(), rescueApi.getCheckIns(),
          ]);
          if (active) {
            setCases(latestCases);
            setResponders(latestResponders);
            setCheckIns(latestCheckIns);
            setSelectedCaseId((prev) => prev || latestCases[0]?.id || "");
          }
        } catch {
          // Keep the last known state and retry shortly.
        }
      } while (pending && active);
      syncing = false;
    };
    const events = new EventSource("/api/events");
    events.onopen = () => { if (active) { setLiveStatus("live"); void refresh(); } };
    events.onerror = () => { if (active) setLiveStatus("reconnecting"); };
    events.addEventListener("workspace", () => void refresh());
    const timer = window.setInterval(() => void refresh(), 15_000);

    return () => {
      active = false;
      events.close();
      window.clearInterval(timer);
    };
  }, [authState]);

  // Three-second cancelable RESCUE Alert countdown.
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      setTapCount(0);
      tapTimes.current = [];

      const channelsObj = profile?.notifyChannels ?? { push: true, sms: true, whatsapp: false };
      const notificationChannels = Object.entries(channelsObj)
        .filter(([, enabled]) => enabled)
        .map(([key]) => key);

      const combinedNotes = [
        selectedTags.length > 0 ? `Tags: ${selectedTags.join(", ")}` : "",
        alertNotes.trim(),
      ]
        .filter(Boolean)
        .join(" · ");

      void rescueApi
        .createCase({
          danger: toCaseDanger(profile?.defaultDangerLevel),
          silent,
          trustedContactIds: selectedContactIds,
          notificationChannels,
          locationConsent: profile?.consents.shareLocation ?? false,
          recordingConsent: profile?.consents.captureAudio ?? false,
          evidenceConsent: profile?.consents.capturePhoto ?? false,
          notes: combinedNotes || undefined,
          location: telemetry.locationLabel,
          latitude: telemetry.latitude,
          longitude: telemetry.longitude,
          batteryPercent: telemetry.batteryPercent,
        })
        .then((created) => {
          setCases((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
          setSelectedCaseId(created.id);
          setSelectedTags([]);
          setAlertNotes("");
          setToast("RESCUE Alert created in this local demo. External notifications are not configured.");
        })
        .catch((error: Error) => {
          setToast(`Could not send alert: ${error.message}`);
        });
      return;
    }

    const timer = window.setTimeout(() => {
      setCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, profile, selectedContactIds, contacts, silent, selectedTags, alertNotes, telemetry]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function handleShieldTap() {
    if (countdown !== null || activeMemberCase) return;
    const required = profile?.tapPattern === "5_taps" ? 5 : 3;
    const windowMs = required === 5 ? 5000 : 3000;
    const now = Date.now();
    const recent = tapTimes.current.filter((t) => now - t <= windowMs);
    if (recent.length > 0 && now - recent[recent.length - 1] < 180) {
      return;
    }
    recent.push(now);
    tapTimes.current = recent;
    setTapCount(recent.length);
    if ("vibrate" in navigator) navigator.vibrate(18);
    if (recent.length >= required) {
      tapTimes.current = [];
      setCountdown(3);
    } else {
      window.setTimeout(() => {
        const remaining = tapTimes.current.filter((t) => Date.now() - t <= windowMs);
        tapTimes.current = remaining;
        setTapCount(remaining.length);
      }, windowMs + 30);
    }
  }

  const cancelCountdown = useCallback(() => {
    setCountdown(null);
    setTapCount(0);
    tapTimes.current = [];
    setToast("RESCUE Alert cancelled.");
  }, []);

  async function handleToggleSilent() {
    const nextSilent = !silent;
    if (!profile) return;
    try {
      const updated = await rescueApi.updateProfile({ silentAlert: nextSilent });
      setProfile(updated);
      setSilent(updated.silentAlert);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not update Silent Alert.");
    }
  }

  async function handleRefreshCaseLocation(item: RescueCase) {
    const latest = await refreshTelemetry(profile?.consents.shareLocation ?? false);
    try {
      const updated = await rescueApi.updateTelemetry(item.id, {
        location: latest.locationLabel,
        latitude: latest.latitude,
        longitude: latest.longitude,
        batteryPercent: latest.batteryPercent,
      });
      setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setToast("Live location and battery updated.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not update location.");
    }
  }

  async function handleSendMemberMessage(item: RescueCase, text: string) {
    try {
      const updated = await rescueApi.sendMessage(item.id, text);
      setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not send message.");
    }
  }

  async function handleCloseMemberCase(item: RescueCase) {
    try {
      const updated = await rescueApi.closeCase(item.id);
      setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setToast("Alert ended safely. Live location sharing paused.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Could not close case.");
    }
  }

  async function handleSignOut() {
    try {
      await rescueApi.logout();
    } finally {
      setAuthState({ status: "unauthenticated" });
      setProfile(null);
      setContacts([]);
      setSelectedContactIds([]);
      setCheckIns([]);
      setCases([]);
      setSelectedCaseId("");
      setView("dashboard");
    }
  }

  if (authState.status === "checking") {
    return (
      <div className="landing-shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark">
              <ShieldIcon size={22} />
            </span>
            <span className="brand-text">
              <span className="brand-name">
                RESCUE<span className="brand-period">.</span>
              </span>
              <span className="brand-sub">Women&apos;s Safety &amp; Support</span>
            </span>
          </div>
          <LanguageSelector />
        </header>
        <main className="landing-main" style={{ display: "grid", placeItems: "center" }}>
          <p style={{ color: "var(--slate-600)", fontSize: 15 }}>Restoring your session…</p>
        </main>
      </div>
    );
  }

  if (authState.status === "unauthenticated") {
    if (controlRoomEntry) {
      return <ControlRoomLogin initialNotice={authNotice} onAuthenticated={(user) => { setAuthNotice(""); setAuthState({ status: "authenticated", user }); setView("control"); }} />;
    }
    return (
      <LandingAuth
        googleEnabled={googleEnabled}
        initialNotice={authNotice}
        onAuthenticated={(user) => {
          setAuthNotice("");
          setAuthState({ status: "authenticated", user });
          setView(user.role === "operator" ? "control" : "dashboard");
        }}
      />
    );
  }

  if (controlRoomEntry && authState.user.role !== "operator") {
    return <div className="landing-shell"><header className="topbar"><a className="brand" href="/"><span className="brand-mark"><ShieldIcon size={22} /></span><span className="brand-name">RESCUE<span className="brand-period">.</span></span></a><LanguageSelector /></header><main className="landing-main"><section className="auth-card control-access-card"><div className="eyebrow">{tr("CONTROL ROOM ACCESS", "కంట్రోల్ రూమ్ ప్రవేశం")}</div><h1>{tr("Operator account required", "ఆపరేటర్ ఖాతా అవసరం")}</h1><p>{tr("The current account is a member account. Only authorized operators can view and manage Control Room cases.", "ప్రస్తుత ఖాతా సభ్యుని ఖాతా. అధీకృత ఆపరేటర్లు మాత్రమే కంట్రోల్ రూమ్ కేసులను చూడగలరు మరియు నిర్వహించగలరు.")}</p><div className="control-access-actions"><button type="button" className="button button-primary" onClick={() => void handleSignOut()}>{tr("Sign out and switch account", "సైన్ అవుట్ చేసి ఖాతా మార్చండి")}</button><a className="button" href="/">{tr("Return to My Safety", "నా భద్రతకు తిరిగి వెళ్లండి")}</a></div></section></main></div>;
  }

  const user = authState.user;
  const activeCheckInCount = checkIns.filter((c) => c.status === "active").length;
  const openCasesCount = cases.filter((c) => c.status !== "resolved").length;
  const activeResponder = activeMemberCase?.assignedResponder ?? responders.find((r) => r.id === activeMemberCase?.responderId);
  const visibleResponder = activeResponder?.kind === "control" ? activeResponder : undefined;
  const dueJourney = checkIns.find((item) => item.userId === user.id && item.status === "active" && item.nextCheckAt && Date.parse(item.nextCheckAt) <= clockNow);

  const navItems: { id: View; label: string; icon: IconName; badge?: number }[] = [
    { id: "dashboard", label: tr("My Safety", "నా భద్రత"), icon: "home" },
    {
      id: "safewalk",
      label: tr("Safe Journey", "సురక్షిత ప్రయాణం"),
      icon: "walk",
      badge: activeCheckInCount > 0 ? activeCheckInCount : undefined,
    },
    { id: "contacts", label: tr("Trusted Contacts", "విశ్వసనీయ పరిచయాలు"), icon: "users" },
    { id: "resources", label: tr("Helplines", "సహాయ నంబర్లు"), icon: "book" },
    ...(user.role === "operator" ? [{ id: "history" as const, label: tr("History", "చరిత్ర"), icon: "history" as const }] : []),
    { id: "settings", label: tr("Settings", "సెట్టింగ్‌లు"), icon: "settings" },
    ...(user.role === "operator"
      ? [
          {
            id: "control" as const,
            label: tr("Control Room", "కంట్రోల్ రూమ్"),
            icon: "control" as const,
            badge: openCasesCount > 0 ? openCasesCount : undefined,
          },
        ]
      : []),
  ];

  const effectiveView: View =
    (view === "control" || view === "history") && user.role !== "operator" ? "dashboard" : view;

  return (
    <div className="app-shell">
      <header className="topbar">
        <button
          type="button"
          className="brand"
          onClick={() => setView("dashboard")}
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
          {user.role === "member" && <a className="button button-small" href="/control-room"><Icon name="control" size={15} />{tr("Control Room sign in", "కంట్రోల్ రూమ్ సైన్ ఇన్")}</a>}
          <span className="status-pill" role="status" title="Connection to the local RESCUE server">
            <span className={`status-dot ${liveStatus === "live" ? "green" : "amber"}`} />
            {liveStatus === "live" ? "Live" : liveStatus === "connecting" ? "Connecting" : "Reconnecting"}
          </span>
          <button
            type="button"
            className="profile-pill"
            onClick={() => setView("settings")}
            aria-label="Open profile and settings"
          >
            <span className="avatar avatar-user">
              {(user.name || user.email)[0]?.toUpperCase() ?? "U"}
            </span>
            <span className="profile-email">{user.name || user.email}</span>
          </button>

          <button
            type="button"
            className="button button-quiet button-small"
            onClick={handleSignOut}
          >
            {tr("Sign out", "సైన్ అవుట్")}
          </button>
        </div>
      </header>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`mobile-nav-btn ${effectiveView === item.id ? "active" : ""}`}
            onClick={() => setView(item.id)}
          >
            <Icon name={item.icon} size={15} />
            <span>{item.label}</span>
            {item.badge !== undefined && <span>({item.badge})</span>}
          </button>
        ))}
      </nav>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-label">YOUR SAFETY SPACE</div>
          <nav className="nav-list" aria-label="Main navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${effectiveView === item.id ? "active" : ""}`}
                onClick={() => setView(item.id)}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
                {item.badge !== undefined && <span className="nav-count">{item.badge}</span>}
              </button>
            ))}
          </nav>

          <div className="sidebar-bottom">
            <div className="help-card">
              <strong>{tr("Need help?", "సహాయం కావాలా?")}</strong>
              <p>{tr("Find emergency and support numbers.", "అత్యవసర మరియు సహాయ నంబర్లను చూడండి.")}</p>
              <button
                type="button"
                className="button button-small"
                onClick={() => setView("resources")}
              >
                {tr("View helplines", "సహాయ నంబర్లు")}
              </button>
            </div>
            <div className="sidebar-foot">RESCUE · Women&apos;s Safety &amp; Support</div>
          </div>
        </aside>

        <main className="main-content">
          {dueJourney && effectiveView !== "safewalk" && <div className="journey-reminder" role="status"><span>{tr("Journey check-in is due. Enter your passcode now.", "ప్రయాణ చెక్ ఇన్ సమయం వచ్చింది. ఇప్పుడే మీ పాస్‌కోడ్ నమోదు చేయండి.")}</span><button className="button button-small" onClick={() => setView("safewalk")}>{tr("Check in", "చెక్ ఇన్")}</button></div>}
          {effectiveView === "dashboard" && (
            <DashboardPage
              user={user}
              profile={profile}
              contacts={contacts}
              selectedContactIds={selectedContactIds}
              onToggleContact={(contactId) =>
                setSelectedContactIds((prev) =>
                  prev.includes(contactId)
                    ? prev.filter((id) => id !== contactId)
                    : [...prev, contactId],
                )
              }
              activeCase={activeMemberCase}
              activeResponder={visibleResponder}
              telemetry={telemetry}
              refreshingTelemetry={refreshingTelemetry}
              onRefreshTelemetry={() =>
                void refreshTelemetry(profile?.consents.shareLocation ?? true)
              }
              silent={silent}
              onToggleSilent={() => void handleToggleSilent()}
              selectedTags={selectedTags}
              onToggleTag={(tag) =>
                setSelectedTags((prev) =>
                  prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                )
              }
              alertNotes={alertNotes}
              onChangeAlertNotes={setAlertNotes}
              tapCount={tapCount}
              countdown={countdown}
              onShieldTap={handleShieldTap}
              onCancelCountdown={cancelCountdown}
              onRefreshCaseLocation={handleRefreshCaseLocation}
              onSendMessage={handleSendMemberMessage}
              onCloseCase={handleCloseMemberCase}
              onNavigate={(next) => setView(next)}
            />
          )}

          {effectiveView === "safewalk" && (
            <SafeWalkPage
              checkIns={checkIns.filter((item) => item.userId === user.id && item.status === "active")}
              telemetry={telemetry}
              onRefreshCheckIns={async () => {
                const latest = await rescueApi.getCheckIns();
                setCheckIns(latest);
              }}
              onEscalatedCase={(createdCase) => {
                setCases((prev) => [createdCase, ...prev.filter((item) => item.id !== createdCase.id)]);
                setSelectedCaseId(createdCase.id);
                setView("dashboard");
              }}
              onToast={setToast}
            />
          )}

          {effectiveView === "contacts" && (
            <TrustedCirclePage
              contacts={contacts}
              onRefreshContacts={async () => {
                const latest = await rescueApi.getContacts();
                setContacts(latest);
                setSelectedContactIds(latest.map((contact) => contact.id));
              }}
              onToast={setToast}
            />
          )}

          {effectiveView === "resources" && <ResourcesPage />}

          {effectiveView === "history" && user.role === "operator" && (
            <HistoryPage cases={cases} checkIns={checkIns} />
          )}

          {effectiveView === "settings" && (
            <SettingsPage
              profile={profile}
              onProfileSaved={(updated) => {
                setProfile(updated);
                setSilent(updated.silentAlert);
                setAuthState((prev) =>
                  prev.status === "authenticated"
                    ? { status: "authenticated", user: { ...prev.user, name: updated.name } }
                    : prev,
                );
              }}
              onToast={setToast}
            />
          )}

          {effectiveView === "control" && user.role === "operator" && (
            <ControlRoomPage
              user={user}
              cases={cases}
              checkIns={checkIns}
              responders={responders}
              selectedId={selectedCaseId}
              onSelectCase={setSelectedCaseId}
              onCaseUpdated={(updated) =>
                setCases((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
              }
              onRespondersUpdated={setResponders}
              onToast={setToast}
            />
          )}

          <footer className="page-footer">
            <span>RESCUE · Women&apos;s Safety &amp; Support</span>
            <span>
              {tr("This demo creates local cases only. Trusted contacts and emergency services are not notified. In immediate danger, call local emergency services directly.", "ఈ డెమో స్థానిక కేసులను మాత్రమే సృష్టిస్తుంది. పరిచయాలకు లేదా అత్యవసర సేవలకు సమాచారం పంపబడదు. తక్షణ ప్రమాదంలో స్థానిక అత్యవసర సేవలకు నేరుగా కాల్ చేయండి.")}
            </span>
          </footer>
        </main>
      </div>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
