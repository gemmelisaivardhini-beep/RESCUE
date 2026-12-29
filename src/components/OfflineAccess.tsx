import { useSyncExternalStore, type ReactNode } from "react";
import { controlRoomEntry } from "../api";
import { LanguageSelector, useLanguage } from "../language";
import { Icon } from "./Icons";

export function OfflineLink() {
  const { tr } = useLanguage();
  return (
    <a className="button button-small" href={controlRoomEntry ? "/operator-guide.html" : "/offline.html"}>
      <Icon name="book" size={15} />
      {controlRoomEntry ? tr("Offline operator guide", "ఆఫ్‌లైన్ ఆపరేటర్ మార్గదర్శకం") : tr("Offline help", "ఆఫ్‌లైన్ సహాయం")}
    </a>
  );
}

function subscribe(change: () => void) {
  window.addEventListener("offline", change);
  window.addEventListener("online", change);
  return () => {
    window.removeEventListener("offline", change);
    window.removeEventListener("online", change);
  };
}

// Stop live controls and subscriptions on disconnect. Recheck the session
// and fetch fresh data before showing the workspace again.
export function ConnectionGate({ children }: { children: ReactNode }) {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine);
  const { tr } = useLanguage();
  if (online) return children;
  return (
    <main className="disconnected">
      <section className="auth-card">
        <div className="topbar-right"><LanguageSelector /></div>
        <div className="eyebrow">RESCUE</div>
        <h1>{tr("You’re offline", "మీరు ఆఫ్‌లైన్‌లో ఉన్నారు")}</h1>
        <p role="alert">{tr("Sign-in and live updates are unavailable. Alerts, messages and check-ins can’t be sent or queued. Check any pending action when you reconnect.", "సైన్ ఇన్, తాజా సమాచారం అందుబాటులో లేవు. అలర్ట్‌లు, సందేశాలు, చెక్‌ఇన్‌లు పంపడం లేదా తర్వాత పంపడానికి సేవ్ చేయడం సాధ్యం కాదు. మళ్లీ కనెక్ట్ అయినప్పుడు వాటి స్థితిని తనిఖీ చేయండి.")}</p>
        <OfflineLink />
        <p>{tr("In India, emergency calls require phone service.", "భారతదేశంలో అత్యవసర కాల్‌లకు ఫోన్ సేవ అవసరం.")}</p>
        <a className="button button-rose" href="tel:112">{tr("Call 112", "112కి కాల్ చేయండి")}</a>
      </section>
    </main>
  );
}
