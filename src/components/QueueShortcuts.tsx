import { useState } from "react";
import { useLanguage } from "../language";
import type { RescueCase } from "../types";

export function QueueShortcuts({ queue, selectedId, onOpen }: {
  queue: RescueCase[];
  selectedId: string;
  onOpen: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const { tr } = useLanguage();
  const [openOnly, setOpenOnly] = useState(false);
  const openCases = queue.filter((item) => item.status !== "resolved");
  const items = openOnly ? openCases : queue;
  // Use the same order as the full queue. A small queue has overlapping ends.
  const positions = items.length > 4
    ? [0, 1, items.length - 2, items.length - 1]
    : items.map((_, index) => index);

  return (
    <section className="queue-shortcuts" aria-labelledby="shortcuts-title">
      <div className="shortcut-heading">
        <h2 id="shortcuts-title" tabIndex={-1}>{tr("Case shortcuts", "కేసుల సత్వర ఎంపిక")}</h2>
        {items.length >= 4 && <span>{tr("First two and last two in queue order", "జాబితాలో మొదటి రెండు, చివరి రెండు కేసులు")}</span>}
        {openCases.length < queue.length && (
          <label>
            <input type="checkbox" checked={openOnly} onChange={(event) => setOpenOnly(event.target.checked)} />
            {tr("Open cases only", "తెరిచి ఉన్న కేసులు మాత్రమే")}
          </label>
        )}
      </div>
      {items.length === 0 ? (
        <p>{tr("No open cases. Clear the filter to review resolved cases.", "తెరిచి ఉన్న కేసులు లేవు. ముగిసిన కేసుల కోసం ఫిల్టర్ తీసివేయండి.")}</p>
      ) : (
        <div className="shortcut-list">
          {positions.map((index) => {
            const item = items[index];
            const resolved = item.status === "resolved";
            return (
              <button key={item.id} type="button" className="case-shortcut"
                aria-pressed={item.id === selectedId}
                onClick={(event) => onOpen(item.id, event.currentTarget)}>
                <span className="shortcut-position">#{index + 1}</span>
                <span className="shortcut-name">{item.profileName}</span>
                {!resolved && item.isUnread && <span className="shortcut-unread"><span className="sr-only">{tr("Unread", "చదవలేదు")}</span></span>}
                <span className="shortcut-id">{item.id}</span>
                <span className="shortcut-footer">
                  {resolved
                    ? <span className="severity-badge resolved">{tr("Resolved", "ముగిసింది")}</span>
                    : <span className={`severity-badge ${item.danger.toLowerCase()}`}>{item.danger}</span>}
                  <span>{resolved ? tr("View only", "చూడండి") : tr("Open case", "కేసు తెరవండి")} <span aria-hidden="true">→</span></span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
