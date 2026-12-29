import { useState } from "react";
import { rescueApi } from "../api";
import { Icon, ShieldIcon } from "../components/Icons";
import { OfflineLink } from "../components/OfflineAccess";
import { StationSelect } from "../components/StationSelect";
import { LanguageSelector, useLanguage } from "../language";
import type { AuthUser } from "../types";

export function ControlRoomLogin({ initialNotice, onAuthenticated }: {
  initialNotice: string;
  onAuthenticated: (user: AuthUser) => void;
}) {
  const { tr } = useLanguage();
  const [station, setStation] = useState("Paderu");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialNotice);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = await rescueApi.login(email.trim(), password, "operator", station);
      setPassword("");
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Could not sign in.", "సైన్ ఇన్ చేయలేకపోయాము."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="landing-shell control-login-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="RESCUE home">
          <span className="brand-mark"><ShieldIcon size={22} /></span>
          <span className="brand-text"><span className="brand-name">RESCUE<span className="brand-period">.</span></span><span className="brand-sub">{tr("Control Room", "కంట్రోల్ రూమ్")}</span></span>
        </a>
        <div className="topbar-right">
          <LanguageSelector />
          <OfflineLink />
          <a className="button button-small" href="/"><Icon name="home" size={15} />{tr("Member sign in", "సభ్యుల సైన్ ఇన్")}</a>
        </div>
      </header>

      <main className="control-login-main">
        <section className="control-login-intro" aria-labelledby="control-login-intro">
          <span className="control-login-icon"><Icon name="control" size={26} /></span>
          <div className="eyebrow">{tr("AUTHORIZED TEAM ACCESS", "అధీకృత బృంద ప్రవేశం")}</div>
          <h1 id="control-login-intro">{tr("Control Room access", "కంట్రోల్ రూమ్ ప్రవేశం")}<span>.</span></h1>
          <p>{tr("Sign in to review local alerts, coordinate support, and follow case updates.", "స్థానిక హెచ్చరికలను చూడటానికి, సహాయాన్ని సమన్వయం చేయడానికి మరియు కేసు వివరాలను అనుసరించడానికి సైన్ ఇన్ చేయండి.")}</p>
          <div className="control-login-points">
            <span><Icon name="alert" size={17} />{tr("Review incoming cases", "వచ్చిన కేసులను చూడండి")}</span>
            <span><Icon name="users" size={17} />{tr("Assign support members", "సహాయకులను నియమించండి")}</span>
            <span><Icon name="chat" size={17} />{tr("Follow case updates", "కేసు వివరాలను అనుసరించండి")}</span>
          </div>
        </section>

        <section className="auth-card control-login-card" aria-labelledby="control-login-heading">
          <div className="eyebrow">{tr("OPERATOR SIGN IN", "ఆపరేటర్ సైన్ ఇన్")}</div>
          <h2 id="control-login-heading">{tr("Control Room login", "కంట్రోల్ రూమ్ లాగిన్")}</h2>
          <p className="auth-description">{tr("Choose your operating station and sign in with your Paderu operator account. All stations share the ASR district queue.", "మీ స్టేషన్‌ను ఎంచుకుని పాడేరు ఆపరేటర్ ఖాతాతో సైన్ ఇన్ చేయండి. అన్ని స్టేషన్లకు అల్లూరి జిల్లా కేసుల జాబితా ఒకటే.")}</p>
          {error && <div className="auth-error" role="alert">{error}</div>}
          <form className="auth-form" onSubmit={signIn}>
            <StationSelect id="control-station" label={tr("Operating police station · ASR district", "పోలీస్ స్టేషన్ · అల్లూరి జిల్లా")}
              value={station} onChange={setStation} disabled={loading} />
            <div className="field-group"><label htmlFor="control-email">{tr("Operator email", "ఆపరేటర్ ఇమెయిల్")}</label><input id="control-email" className="field-input" type="email" autoComplete="section-rescue-operator username" required maxLength={254} placeholder="operator@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></div>
            <div className="field-group"><label htmlFor="control-password">{tr("Password", "పాస్‌వర్డ్")}</label><input id="control-password" className="field-input" type="password" autoComplete="section-rescue-operator current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></div>
            <button type="submit" className="button button-primary full-button" disabled={loading}>{loading ? tr("Signing in…", "సైన్ ఇన్ అవుతోంది…") : tr("Sign in to Control Room", "కంట్రోల్ రూమ్‌లో సైన్ ఇన్ చేయండి")}</button>
          </form>
          <p className="control-login-help">{tr("RESCUE demo only. Selecting a station does not contact the police or grant access.", "ఇది RESCUE డెమో మాత్రమే. స్టేషన్‌ను ఎంచుకోవడం వల్ల పోలీసులకు సమాచారం వెళ్లదు, ప్రవేశం లభించదు.")}</p>
        </section>
      </main>
    </div>
  );
}
