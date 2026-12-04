import { useEffect } from "react";
import { Icon } from "./Icons";

export function DiscreetCover({ onReturn }: { onReturn: () => void }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Daily Weather & Botanical Notes";
    return () => {
      document.title = previousTitle;
    };
  }, []);

  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="discreet-page" role="region" aria-label="Daily Weather and Botanical Notes">
      <header className="discreet-header">
        <div className="discreet-header-inner">
          <div
            className="discreet-brand"
            onDoubleClick={onReturn}
            title="Weather & Garden Journal"
          >
            <span className="discreet-logo">
              <Icon name="leaf" size={20} />
            </span>
            <div>
              <h1>Daily Weather &amp; Botanical Notes</h1>
              <p>{today} · Temperate Almanac</p>
            </div>
          </div>
          <button
            type="button"
            className="discreet-return-subtle"
            onClick={onReturn}
            aria-label="Return to previous view"
          >
            View preferences
          </button>
        </div>
      </header>

      <main className="discreet-main">
        <section className="discreet-weather-card">
          <div className="discreet-weather-top">
            <div>
              <span className="discreet-kicker">LOCAL OUTLOOK</span>
              <h2>Partly Cloudy &amp; Mild</h2>
              <p>Gentle afternoon breeze from the southwest. Ideal light for porch herbs and indoor foliage.</p>
            </div>
            <div className="discreet-temp-box">
              <Icon name="sun" size={28} />
              <strong>21°C</strong>
              <span>Feels like 20°C</span>
            </div>
          </div>
          <div className="discreet-forecast-row">
            {[
              { day: "Today", cond: "Partly Cloudy", hi: "22°", lo: "14°" },
              { day: "Tomorrow", cond: "Light Breeze", hi: "23°", lo: "15°" },
              { day: "Day 3", cond: "Clear Sky", hi: "24°", lo: "15°" },
              { day: "Day 4", cond: "Morning Mist", hi: "20°", lo: "13°" },
              { day: "Day 5", cond: "Warm Sun", hi: "25°", lo: "16°" },
            ].map((item) => (
              <div className="discreet-forecast-cell" key={item.day}>
                <strong>{item.day}</strong>
                <span>{item.cond}</span>
                <em>{item.hi} / {item.lo}</em>
              </div>
            ))}
          </div>
        </section>

        <section className="discreet-notes-grid">
          <article className="discreet-note-card">
            <span className="discreet-kicker">PERENNIAL HERBS</span>
            <h3>English Lavender (Lavandula angustifolia)</h3>
            <p>
              Thrives in well-draining terracotta pots with at least six hours of direct morning sun.
              Allow the top two inches of soil to dry completely between waterings.
            </p>
          </article>

          <article className="discreet-note-card">
            <span className="discreet-kicker">INDOOR FOLIAGE</span>
            <h3>Monstera Deliciosa</h3>
            <p>
              Bright indirect light encourages fenestrated leaves. Wipe dust from leaves monthly with
              a damp cotton cloth and rotate a quarter turn each week.
            </p>
          </article>

          <article className="discreet-note-card">
            <span className="discreet-kicker">KITCHEN SILL</span>
            <h3>Rosemary &amp; Lemon Thyme</h3>
            <p>
              Light misting is rarely needed; focus on steady air circulation and pruning woody stems
              just above new leaf nodes after flowering.
            </p>
          </article>

          <article className="discreet-note-card">
            <span className="discreet-kicker">SEASONAL CHECKLIST</span>
            <h3>Afternoon Garden Log</h3>
            <ul>
              <li>Check moisture depth in south-facing planters</li>
              <li>Deadhead spent chamomile blooms for second flush</li>
              <li>Refresh rainwater basin before evening cool-down</li>
            </ul>
          </article>
        </section>
      </main>

      <footer className="discreet-footer">
        <span>Daily Weather &amp; Botanical Notes · Almanac Archive</span>
        <button type="button" className="discreet-link-btn" onDoubleClick={onReturn} onClick={onReturn}>
          Restore workspace
        </button>
      </footer>
    </div>
  );
}
