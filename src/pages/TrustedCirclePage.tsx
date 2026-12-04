import { useState } from "react";
import { rescueApi } from "../api";
import { Icon } from "../components/Icons";
import type { TrustedContact } from "../types";

export function TrustedCirclePage({
  contacts,
  onRefreshContacts,
  onToast,
}: {
  contacts: TrustedContact[];
  onRefreshContacts: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [relationship, setRelationship] = useState("");
  const [email, setEmail] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);
  const [saving, setSaving] = useState(false);

  function startEdit(contact: TrustedContact) {
    setEditingId(contact.id);
    setName(contact.name);
    setPhone(contact.phone);
    setRelationship(contact.relationship);
    setEmail(contact.email);
    setIsPrimary(contact.isPrimary);
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setPhone("");
    setRelationship("");
    setEmail("");
    setIsPrimary(false);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !phone.trim() || !relationship.trim()) {
      onToast("Name, phone number, and relationship are required.");
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await rescueApi.updateContact(editingId, {
          name: name.trim(),
          phone: phone.trim(),
          relationship: relationship.trim(),
          email: email.trim(),
          isPrimary,
        });
        onToast(`Updated ${name.trim()} in your Trusted Circle.`);
      } else {
        await rescueApi.createContact({
          name: name.trim(),
          phone: phone.trim(),
          relationship: relationship.trim(),
          email: email.trim() || undefined,
          isPrimary,
        });
        onToast(`Added ${name.trim()} to your Trusted Circle.`);
      }
      resetForm();
      await onRefreshContacts();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not save contact.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(contact: TrustedContact) {
    try {
      await rescueApi.deleteContact(contact.id);
      if (editingId === contact.id) resetForm();
      await onRefreshContacts();
      onToast(`Removed ${contact.name}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not remove contact.");
    }
  }

  async function handleSetPrimary(contact: TrustedContact) {
    try {
      await rescueApi.updateContact(contact.id, { isPrimary: !contact.isPrimary });
      await onRefreshContacts();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not update primary contact.");
    }
  }

  return (
    <div>
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR SUPPORT NETWORK</div>
          <h1>
            Trusted Circle<span>.</span>
          </h1>
          <p>
            Manage the people you select as trusted contacts and keep them one tap away by phone.
          </p>
        </div>
      </div>

      <div className="two-col-grid">
        <section style={{ display: "grid", gap: 14 }}>
          {contacts.length === 0 ? (
            <div className="card panel">
              <strong>No trusted contacts added yet.</strong>
              <p style={{ margin: 0, color: "var(--slate-600)", fontSize: 14 }}>
                Add someone you trust to include in a RESCUE Alert case. Contact notifications are
                not delivered by this local demo.
              </p>
            </div>
          ) : (
            <div className="contacts-grid">
              {contacts.map((contact) => (
                <article className="card contact-card" key={contact.id}>
                  <div className="contact-card-head">
                    <span className="avatar avatar-contact">
                      {contact.name
                        .split(" ")
                        .map((part) => part[0])
                        .join("")
                        .slice(0, 2)
                        .toUpperCase()}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                        <strong style={{ color: "var(--plum-950)", fontSize: 15 }}>
                          {contact.name}
                        </strong>
                        {contact.isPrimary && <span className="primary-badge">Primary</span>}
                      </div>
                      <div style={{ fontSize: 13, color: "var(--slate-600)" }}>
                        {contact.relationship} · {contact.phone}
                      </div>
                      {contact.email && (
                        <div style={{ fontSize: 12, color: "var(--slate-500)" }}>
                          {contact.email}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="contact-actions">
                    <a
                      className="button button-rose button-small"
                      href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}
                    >
                      <Icon name="phone" size={14} />
                      Call
                    </a>
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => handleSetPrimary(contact)}
                    >
                      {contact.isPrimary ? "Unset Primary" : "Make Primary"}
                    </button>
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => startEdit(contact)}
                      aria-label={`Edit ${contact.name}`}
                    >
                      <Icon name="edit" size={14} />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="button button-danger-outline button-small"
                      onClick={() => handleDelete(contact)}
                      aria-label={`Delete ${contact.name}`}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="card panel">
          <form onSubmit={handleSubmit} style={{ display: "grid", gap: 13 }}>
            <div>
              <div className="eyebrow">{editingId ? "EDIT CONTACT" : "ADD CONTACT"}</div>
              <h2 style={{ margin: "4px 0 0", fontSize: 20 }}>
                {editingId ? "Update trusted contact" : "Add to Trusted Circle"}
              </h2>
            </div>

            <div className="field-group">
              <label htmlFor="tc-name">Full name</label>
              <input
                id="tc-name"
                className="field-input"
                type="text"
                required
                maxLength={80}
                placeholder="e.g. Maya Chen"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="tc-phone">Phone number</label>
              <input
                id="tc-phone"
                className="field-input"
                type="tel"
                required
                maxLength={32}
                placeholder="e.g. +1 555 014 8820"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="tc-rel">Relationship</label>
              <input
                id="tc-rel"
                className="field-input"
                type="text"
                required
                maxLength={40}
                placeholder="e.g. Sister, Roommate, Friend"
                value={relationship}
                onChange={(event) => setRelationship(event.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="tc-email">Email (optional)</label>
              <input
                id="tc-email"
                className="field-input"
                type="email"
                maxLength={120}
                placeholder="maya@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            <label className="checklist-row">
              <input
                type="checkbox"
                checked={isPrimary}
                onChange={(event) => setIsPrimary(event.target.checked)}
              />
              <span>
                <strong style={{ display: "block", fontSize: 14 }}>Set as primary contact</strong>
                <span style={{ fontSize: 13, color: "var(--slate-600)" }}>
                  Highlighted first on your dashboard and prioritized for alerts.
                </span>
              </span>
            </label>

            <div style={{ display: "flex", gap: 10 }}>
              <button type="submit" className="button button-primary" style={{ flex: 1 }} disabled={saving}>
                <Icon name={editingId ? "check" : "plus"} size={16} />
                {saving ? "Saving…" : editingId ? "Save Changes" : "Add Contact"}
              </button>
              {editingId && (
                <button type="button" className="button" onClick={resetForm}>
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
