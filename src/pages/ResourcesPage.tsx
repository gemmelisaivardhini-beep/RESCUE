import { useEffect, useMemo, useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import type { ResourcesPayload } from "../types";

const CHECKLIST_STORAGE_KEY = "rescue_safety_checklist_v1";

function sanitizeTel(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, "");
  return cleaned || phone;
}

export function ResourcesPage({
  preloaded,
  onBack,
}: {
  preloaded?: ResourcesPayload | null;
  onBack?: () => void;
}) {
  const [data, setData] = useState<ResourcesPayload | null>(preloaded ?? null);
  const [loading, setLoading] = useState(!preloaded);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (preloaded) {
      setData(preloaded);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    rescueApi
      .resources()
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setError("");
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [preloaded]);

  function toggleChecklistItem(key: string) {
    setCheckedItems((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }

  const filteredHelplines = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.helplines.filter((item) => {
      const matchesCat = category === "all" || item.category === category;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.languages.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [data, search, category]);

  const checklistProgress = useMemo(() => {
    if (!data) return { done: 0, total: 0 };
    let total = 0;
    let done = 0;
    for (const group of data.safetyChecklist) {
      for (const item of group.items) {
        total += 1;
        if (checkedItems[`${group.id}:${item}`]) done += 1;
      }
    }
    return { done, total };
  }, [data, checkedItems]);

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">24/7 SUPPORT &amp; SAFETY PLANNING</div>
          <h1>
            Resources &amp; Helplines<span>.</span>
          </h1>
          <p>Free, confidential support services and an interactive personal safety checklist.</p>
        </div>
        {onBack && (
          <button type="button" className="button" onClick={onBack}>
            Back to RESCUE Sign In
          </button>
        )}
      </div>

      {loading && <div className="card panel">Loading 24/7 support directory…</div>}
      {error && (
        <div className="auth-error" role="alert">
          Could not load resources: {error}
        </div>
      )}

      {data && (
        <>
          <div className="filter-bar">
            <div className="search-box">
              <Icon name="search" size={16} />
              <label htmlFor="resource-search" className="sr-only">
                Search helplines and support services
              </label>
              <input
                id="resource-search"
                className="field-input"
                type="search"
                placeholder="Search by service, language, or topic…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="duration-chips" role="tablist" aria-label="Filter helplines by category">
              <button
                type="button"
                className={`duration-chip ${category === "all" ? "active" : ""}`}
                onClick={() => setCategory("all")}
              >
                All ({data.helplines.length})
              </button>
              {data.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`duration-chip ${category === cat.id ? "active" : ""}`}
                  onClick={() => setCategory(cat.id)}
                >
                  {cat.title}
                </button>
              ))}
            </div>
          </div>

          {filteredHelplines.length === 0 ? (
            <div className="card panel" style={{ marginBottom: 22 }}>
              <strong>No helplines matched your filter.</strong>
              <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
                Try clearing your search or selecting "All".
              </p>
            </div>
          ) : (
            <div className="resources-grid" style={{ marginBottom: 26 }}>
              {filteredHelplines.map((item) => (
                <article className="card resource-card" key={item.id}>
                  <div className="section-heading">
                    <span className="eyebrow">
                      {data.categories.find((c) => c.id === item.category)?.title ?? item.category}
                    </span>
                    <span className="status-pill">
                      <span className="status-dot green" />
                      {item.availability}
                    </span>
                  </div>
                  <h3>{item.name}</h3>
                  <p>{item.description}</p>
                  <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                    <strong>Languages:</strong> {item.languages}
                    {item.textLine && (
                      <div>
                        <strong>Text / SMS:</strong> {item.textLine}
                      </div>
                    )}
                  </div>
                  <div className="contact-actions" style={{ marginTop: 4 }}>
                    <a
                      className="button button-rose button-small"
                      href={`tel:${sanitizeTel(item.phone)}`}
                    >
                      <Icon name="phone" size={15} />
                      Call {item.phone}
                    </a>
                    {item.website && (
                      <a
                        className="button button-small"
                        href={item.website}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Website
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}

          <section className="card panel" aria-labelledby="safety-plan-heading">
            <div className="section-heading">
              <div>
                <div className="eyebrow">PERSONAL PREPAREDNESS</div>
                <h2 id="safety-plan-heading">Interactive Safety Planning Checklist</h2>
              </div>
              <span className="case-id-pill">
                {checklistProgress.done} / {checklistProgress.total} completed
              </span>
            </div>
            <div className="two-col-grid">
              {data.safetyChecklist.map((group) => (
                <div key={group.id} style={{ display: "grid", gap: 8 }}>
                  <h3 style={{ margin: "4px 0", fontSize: 16, color: "var(--plum-950)" }}>
                    {group.title}
                  </h3>
                  {group.items.map((item) => {
                    const key = `${group.id}:${item}`;
                    const checked = Boolean(checkedItems[key]);
                    return (
                      <label className="checklist-row" key={key}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleChecklistItem(key)}
                        />
                        <span
                          style={{
                            fontSize: 14,
                            color: checked ? "var(--slate-500)" : "var(--slate-900)",
                            textDecoration: checked ? "line-through" : "none",
                          }}
                        >
                          {item}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
